import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import { asAdmin, asRole, closePool, getPool, seedUser } from './db'

const COST = 75 // ENG-1142: US cents of usage

async function seedRegistration(options: { balance?: number; cloneId?: string } = {}) {
  return asAdmin(async (db) => {
    const publisherId = await seedUser(db)
    const cloneId = options.cloneId ?? crypto.randomUUID()
    await db.query(
      `INSERT INTO credits (publisher_id, balance) VALUES ($1, $2)`,
      [publisherId, options.balance ?? 300],
    )
    await db.query(
      `INSERT INTO cloned_voices
         (id, publisher_id, name, preferred_name, status, credits_charged, error_message)
       VALUES ($1, $2, 'Maya', 'a47_ledger', 'registering', 0, 'voice_clone_creation_started')`,
      [cloneId, publisherId],
    )
    return { publisherId, cloneId }
  })
}

async function reserve(publisherId: string, cloneId: string) {
  // Persist the setup for assertions that intentionally cross connections. The
  // dedicated privilege test above proves that only service_role can execute it.
  return asAdmin((db) =>
    db.query<{ billing_id: string; outcome: string; balance: number }>(
      `SELECT * FROM reserve_voice_clone_credits($1, $2)`,
      [cloneId, publisherId],
    ),
  )
}

type RefundRow = { refund_clone_credits: number }

/**
 * Two refunds of one clone on two connections, each in its own open transaction, with `winner`
 * taking the clone row lock first. Proves the loser is parked on that row lock (and nothing else)
 * until the winner commits, then sees the clone already refunded. A lock-order deadlock would
 * surface as SQLSTATE 40P01 here, not a hang.
 */
async function refundWhileOtherConnectionWaits(
  fixture: { publisherId: string; cloneId: string },
  winner: 'first' | 'second',
): Promise<[number, number]> {
  const first = await getPool().connect()
  const second = await getPool().connect()
  const [holder, waiter] = winner === 'first' ? [first, second] : [second, first]
  const refund = (client: PoolClient) =>
    client.query<RefundRow>(`SELECT refund_clone_credits($1, 5, 'refund', $2)`, [fixture.publisherId, fixture.cloneId])
  try {
    for (const client of [first, second]) {
      await client.query('BEGIN')
      await client.query('SET LOCAL ROLE service_role')
    }
    const holderPid = (await holder.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid
    const waiterPid = (await waiter.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid

    const held = await refund(holder)
    const waiting = refund(waiter)
    waiting.catch(() => {}) // awaited below; never an unhandled rejection while we poll
    expect(await blockingPids(waiterPid)).toEqual([holderPid])

    await holder.query('COMMIT')
    const waited = await waiting
    await waiter.query('COMMIT')
    return [held.rows[0].refund_clone_credits, waited.rows[0].refund_clone_credits]
  } finally {
    await first.query('ROLLBACK').catch(() => {})
    await second.query('ROLLBACK').catch(() => {})
    first.release()
    second.release()
  }
}

/** Waits (up to 10 s) until `pid` is blocked on a lock, and returns the pids blocking it. */
async function blockingPids(pid: number): Promise<number[]> {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const blockers = await asAdmin(async (db) =>
      (await db.query<{ pids: number[] }>('SELECT pg_blocking_pids($1) AS pids', [pid])).rows[0].pids,
    )
    if (blockers.length > 0) return blockers
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`connection ${pid} never waited on the clone row lock`)
}

afterAll(closePool)

describe('voice clone domain billing ledger', () => {
  it('keeps the ledger and every mutating RPC service-only with fixed search paths', async () => {
    const grants = await asAdmin((db) => db.query<{
      proname: string
      anon: boolean
      authenticated: boolean
      service_role: boolean
      config: string[] | null
    }>(
      `SELECT p.proname,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role,
              p.proconfig AS config
         FROM pg_proc AS p
         JOIN pg_namespace AS n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN (
            'reserve_voice_clone_credits',
            'commit_voice_clone_charge',
            'release_voice_clone_reservation',
            'mark_voice_clone_provider_unknown',
            'claim_stale_qwen_audio_voice_deployments',
            'claim_qwen_audio_voice_rejection',
            'claim_stale_qwen_audio_voice_rejections',
            'complete_qwen_audio_voice_rejection',
            'claim_voice_clone_reconciliation_alerts',
            'claim_voice_clone_reconciliations',
            'complete_voice_clone_reconciliation_alert',
            'complete_voice_clone_recovery',
            'resolve_voice_clone_reconciliation',
            'refund_clone_credits'
          )
        ORDER BY p.proname`,
    ))

    expect(grants.rows).toHaveLength(14)
    for (const row of grants.rows) {
      expect(row).toMatchObject({ anon: false, authenticated: false, service_role: true })
      expect(row.config).toContain('search_path=pg_catalog, public')
    }

    const tableGrants = await asAdmin((db) => db.query<{
      anon: boolean
      authenticated: boolean
      service_role: boolean
    }>(
      `SELECT has_table_privilege('anon', 'public.voice_clone_billing', 'SELECT') AS anon,
              has_table_privilege('authenticated', 'public.voice_clone_billing', 'SELECT') AS authenticated,
              has_table_privilege('service_role', 'public.voice_clone_billing', 'SELECT') AS service_role`,
    ))
    expect(tableGrants.rows[0]).toEqual({ anon: false, authenticated: false, service_role: true })
  })

  it('reserves before provider work using an immutable domain id even when clone UUID collides with a generic deduction', async () => {
    const fixture = await seedRegistration()
    await asAdmin((db) => db.query(
      `INSERT INTO credit_transactions
         (publisher_id, type, amount, description, dedupe_id, balance_after)
       VALUES ($1, 'deduction', -1, 'Unrelated generation', $2, 20)`,
      [fixture.publisherId, fixture.cloneId],
    ))

    const first = await reserve(fixture.publisherId, fixture.cloneId)
    const replay = await reserve(fixture.publisherId, fixture.cloneId)
    expect(first.rows[0]).toMatchObject({ outcome: 'reserved', balance: 225 })
    expect(replay.rows[0]).toEqual(first.rows[0])
    expect(first.rows[0].billing_id).not.toBe(fixture.cloneId)

    const state = await asAdmin(async (db) => {
      const billing = await db.query(
        `SELECT id, clone_id, publisher_id, amount, status, reservation_transaction_id
           FROM voice_clone_billing WHERE clone_id = $1`,
        [fixture.cloneId],
      )
      const transactions = await db.query(
        `SELECT type, amount, description, dedupe_id
           FROM credit_transactions
          WHERE publisher_id = $1
          ORDER BY created_at, id`,
        [fixture.publisherId],
      )
      const credits = await db.query('SELECT balance FROM credits WHERE publisher_id = $1', [fixture.publisherId])
      return { billing: billing.rows, transactions: transactions.rows, credits: credits.rows[0] }
    })
    expect(state.billing).toEqual([expect.objectContaining({
      id: first.rows[0].billing_id,
      clone_id: fixture.cloneId,
      publisher_id: fixture.publisherId,
      amount: COST,
      status: 'reserved',
    })])
    expect(state.transactions).toEqual([
      expect.objectContaining({ type: 'deduction', amount: -1, dedupe_id: fixture.cloneId }),
      expect.objectContaining({
        type: 'reservation', amount: -COST, dedupe_id: first.rows[0].billing_id,
        description: 'Temporary voice clone credit reservation',
      }),
    ])
    expect(state.credits).toEqual({ balance: 225 })
  })

  it('rolls back the balance hold, ledger identity, event, and clone link when reservation crashes', async () => {
    const fixture = await seedRegistration()
    const client = await getPool().connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL ROLE service_role')
      const held = await client.query<{ billing_id: string }>(
        `SELECT * FROM reserve_voice_clone_credits($1, $2)`,
        [fixture.cloneId, fixture.publisherId],
      )
      expect(held.rows).toHaveLength(1)
      await client.query('ROLLBACK')
    } finally {
      await client.query('ROLLBACK').catch(() => {})
      client.release()
    }

    const state = await asAdmin(async (db) => ({
      balance: (await db.query(
        'SELECT balance FROM credits WHERE publisher_id = $1',
        [fixture.publisherId],
      )).rows[0].balance,
      clone: (await db.query(
        'SELECT voice_clone_billing_id, credits_charged FROM cloned_voices WHERE id = $1',
        [fixture.cloneId],
      )).rows[0],
      billingCount: Number((await db.query(
        'SELECT count(*) FROM voice_clone_billing WHERE clone_id = $1',
        [fixture.cloneId],
      )).rows[0].count),
      transactionCount: Number((await db.query(
        `SELECT count(*)
           FROM credit_transactions
          WHERE publisher_id = $1 AND type = 'reservation'`,
        [fixture.publisherId],
      )).rows[0].count),
    }))
    expect(state).toEqual({
      balance: 300,
      clone: { voice_clone_billing_id: null, credits_charged: 0 },
      billingCount: 0,
      transactionCount: 0,
    })
  })

  it('prevents mutation of billing identity and append-only audit events', async () => {
    const fixture = await seedRegistration()
    const held = await reserve(fixture.publisherId, fixture.cloneId)
    const billingId = held.rows[0].billing_id

    const identityMutation = await asAdmin((db) =>
      db.query(
        `UPDATE voice_clone_billing SET clone_id = $1 WHERE id = $2`,
        [crypto.randomUUID(), billingId],
      ).then(() => null, (error) => error),
    )
    expect((identityMutation as Error).message).toContain('Voice clone billing identity is immutable')

    const eventId = await asAdmin(async (db) => (await db.query<{ id: string }>(
      `SELECT id FROM voice_clone_billing_events WHERE billing_id = $1`,
      [billingId],
    )).rows[0].id)
    const eventMutation = await asAdmin((db) =>
      db.query(
        `UPDATE voice_clone_billing_events SET details = '{"tampered":true}' WHERE id = $1`,
        [eventId],
      ).then(() => null, (error) => error),
    )
    const eventDeletion = await asAdmin((db) =>
      db.query(
        `DELETE FROM voice_clone_billing_events WHERE id = $1`,
        [eventId],
      ).then(() => null, (error) => error),
    )
    expect((eventMutation as Error).message).toContain('Voice clone billing events are immutable')
    expect((eventDeletion as Error).message).toContain('Voice clone billing events are immutable')

    const state = await asAdmin(async (db) => ({
      billing: (await db.query(
        'SELECT clone_id, publisher_id FROM voice_clone_billing WHERE id = $1',
        [billingId],
      )).rows[0],
      event: (await db.query(
        'SELECT details FROM voice_clone_billing_events WHERE id = $1',
        [eventId],
      )).rows[0],
    }))
    expect(state).toEqual({
      billing: { clone_id: fixture.cloneId, publisher_id: fixture.publisherId },
      event: { details: {} },
    })
  })

  it('rejects insufficient credit and bounds active reservations per user without charging', async () => {
    const empty = await seedRegistration({ balance: 0 })
    const insufficient = await asRole('service_role', empty.publisherId, (db) =>
      db.query(`SELECT * FROM reserve_voice_clone_credits($1, $2)`, [empty.cloneId, empty.publisherId])
        .then(() => null, (error) => error),
    )
    expect((insufficient as Error).message).toContain('Insufficient credits')

    const fixture = await seedRegistration({ balance: 450 })
    const ids = [fixture.cloneId, crypto.randomUUID(), crypto.randomUUID()]
    await asAdmin(async (db) => {
      for (const [index, id] of ids.slice(1).entries()) {
        await db.query(
          `INSERT INTO cloned_voices
             (id, publisher_id, name, preferred_name, status, credits_charged, error_message)
           VALUES ($1, $2, $3, $4, 'registering', 0, 'voice_clone_creation_started')`,
          [id, fixture.publisherId, `Maya ${index}`, `a47_ledger_${index}`],
        )
      }
    })
    await reserve(fixture.publisherId, ids[0])
    await reserve(fixture.publisherId, ids[1])
    const limited = await asRole('service_role', fixture.publisherId, (db) =>
      db.query(`SELECT * FROM reserve_voice_clone_credits($1, $2)`, [ids[2], fixture.publisherId])
        .then(() => null, (error) => error),
    )
    expect((limited as Error).message).toContain('Too many active voice clone reservations')
    const balance = await asAdmin((db) => db.query('SELECT balance FROM credits WHERE publisher_id = $1', [fixture.publisherId]))
    expect(balance.rows[0]).toEqual({ balance: 300 })
  })

  it('commits provider acceptance, final charge, clone marker, and audit event atomically', async () => {
    const fixture = await seedRegistration()
    const held = await reserve(fixture.publisherId, fixture.cloneId)
    await asAdmin((db) => db.query(
      `UPDATE cloned_voices
          SET dashscope_voice_id = 'provider-voice', error_message = 'provider_registration_succeeded'
        WHERE id = $1`,
      [fixture.cloneId],
    ))

    const committed = await asAdmin((db) =>
      db.query<{ outcome: string; balance: number }>(
        `SELECT * FROM commit_voice_clone_charge($1, $2)`,
        [fixture.cloneId, fixture.publisherId],
      ),
    )
    const replay = await asRole('service_role', fixture.publisherId, (db) =>
      db.query<{ outcome: string; balance: number }>(
        `SELECT * FROM commit_voice_clone_charge($1, $2)`,
        [fixture.cloneId, fixture.publisherId],
      ),
    )
    expect(committed.rows[0]).toEqual({ outcome: 'charged', balance: 225 })
    expect(replay.rows[0]).toEqual({ outcome: 'charged', balance: 225 })

    const state = await asAdmin(async (db) => {
      const clone = await db.query('SELECT status, credits_charged, error_message FROM cloned_voices WHERE id = $1', [fixture.cloneId])
      const billing = await db.query('SELECT status FROM voice_clone_billing WHERE id = $1', [held.rows[0].billing_id])
      const tx = await db.query('SELECT type, description FROM credit_transactions WHERE dedupe_id = $1', [held.rows[0].billing_id])
      const events = await db.query('SELECT event_type FROM voice_clone_billing_events WHERE billing_id = $1 ORDER BY created_at, id', [held.rows[0].billing_id])
      return { clone: clone.rows[0], billing: billing.rows[0], tx: tx.rows, events: events.rows }
    })
    expect(state).toEqual({
      clone: { status: 'ready', credits_charged: COST, error_message: null },
      billing: { status: 'charged' },
      tx: [{ type: 'deduction', description: 'Voice clone creation' }],
      events: [{ event_type: 'reserved' }, { event_type: 'charged' }],
    })
  })

  it('holds a Qwen-Audio reservation through DEPLOYING and charges exactly once after durable OK', async () => {
    const fixture = await seedRegistration()
    const held = await reserve(fixture.publisherId, fixture.cloneId)
    await asAdmin((db) => db.query(
      `UPDATE cloned_voices
          SET provider_adapter = 'qwen_audio',
              provider_status = 'deploying',
              preferred_name = 'a47prefix1',
              dashscope_voice_id = 'qwen-provider-voice',
              dashscope_model = 'qwen-audio-3.0-tts-flash',
              error_message = 'provider_registration_succeeded',
              updated_at = now() - interval '30 minutes'
        WHERE id = $1`,
      [fixture.cloneId],
    ))

    const premature = await asRole('service_role', fixture.publisherId, (db) =>
      db.query(`SELECT * FROM commit_voice_clone_charge($1, $2)`, [fixture.cloneId, fixture.publisherId])
        .then(() => null, (error) => error),
    )
    expect((premature as Error).message).toMatch(/acceptance|recorded/i)

    const claimed = await asRole('service_role', fixture.publisherId, (db) => db.query<{
      id: string
      provider_status: string
    }>(
      `SELECT id, provider_status
         FROM claim_stale_qwen_audio_voice_deployments(now() - interval '15 minutes', 25)
        WHERE id = $1`,
      [fixture.cloneId],
    ))
    expect(claimed.rows).toEqual([{ id: fixture.cloneId, provider_status: 'deploying' }])

    const pending = await asAdmin(async (db) => ({
      clone: (await db.query(
        'SELECT status, provider_status, credits_charged FROM cloned_voices WHERE id = $1',
        [fixture.cloneId],
      )).rows[0],
      billing: (await db.query('SELECT status FROM voice_clone_billing WHERE id = $1', [held.rows[0].billing_id])).rows[0],
      transaction: (await db.query(
        'SELECT type FROM credit_transactions WHERE dedupe_id = $1',
        [held.rows[0].billing_id],
      )).rows[0],
    }))
    expect(pending).toEqual({
      clone: { status: 'registering', provider_status: 'deploying', credits_charged: 0 },
      billing: { status: 'reserved' },
      transaction: { type: 'reservation' },
    })

    await asAdmin((db) => db.query(
      `UPDATE cloned_voices SET provider_status = 'ok' WHERE id = $1`,
      [fixture.cloneId],
    ))
    const committed = await asAdmin((db) => db.query(
      `SELECT * FROM commit_voice_clone_charge($1, $2)`,
      [fixture.cloneId, fixture.publisherId],
    ))
    const replay = await asAdmin((db) => db.query(
      `SELECT * FROM commit_voice_clone_charge($1, $2)`,
      [fixture.cloneId, fixture.publisherId],
    ))
    expect(replay.rows[0]).toEqual(committed.rows[0])

    const settled = await asAdmin(async (db) => ({
      clone: (await db.query(
        'SELECT status, provider_status, credits_charged FROM cloned_voices WHERE id = $1',
        [fixture.cloneId],
      )).rows[0],
      chargedEvents: Number((await db.query(
        `SELECT count(*) FROM voice_clone_billing_events WHERE billing_id = $1 AND event_type = 'charged'`,
        [held.rows[0].billing_id],
      )).rows[0].count),
    }))
    expect(settled).toEqual({
      clone: { status: 'ready', provider_status: 'ok', credits_charged: COST },
      chargedEvents: 1,
    })
  })

  it('exclusively leases rejected Qwen-Audio cleanup and preserves failed cleanup for a stale retry', async () => {
    const fixture = await seedRegistration()
    const held = await reserve(fixture.publisherId, fixture.cloneId)
    await asAdmin((db) => db.query(
      `UPDATE cloned_voices
          SET provider_adapter = 'qwen_audio', provider_status = 'rejected',
              preferred_name = 'a47prefix1', dashscope_voice_id = 'qwen-provider-voice',
              ref_audio_path = $2, ref_audio_bucket = 'voice-clone-samples',
              error_message = 'provider_registration_succeeded',
              updated_at = now() - interval '30 minutes'
        WHERE id = $1`,
      [fixture.cloneId, `${fixture.publisherId}/clones/${fixture.cloneId}/original.mp3`],
    ))

    const claims = await Promise.all([0, 1].map(() => asAdmin((db) => db.query<{ claim_token: string }>(
      `SELECT claim_token FROM claim_qwen_audio_voice_rejection($1, $2, now() - interval '5 minutes')`,
      [fixture.cloneId, fixture.publisherId],
    ))))
    const won = claims.flatMap((result) => result.rows)
    expect(won).toHaveLength(1)

    const deferred = await asAdmin((db) => db.query(
      `SELECT * FROM complete_qwen_audio_voice_rejection($1, $2, $3, false)`,
      [fixture.cloneId, fixture.publisherId, won[0].claim_token],
    ))
    expect(deferred.rows[0]).toMatchObject({ outcome: 'cleanup_retry', balance: 225 })

    const activeLease = await asAdmin((db) => db.query(
      `SELECT * FROM claim_qwen_audio_voice_rejection($1, $2, now() - interval '5 minutes')`,
      [fixture.cloneId, fixture.publisherId],
    ))
    expect(activeLease.rows).toHaveLength(0)

    await asAdmin((db) => db.query(
      `UPDATE voice_clone_billing SET recovery_claimed_at = now() - interval '10 minutes' WHERE id = $1`,
      [held.rows[0].billing_id],
    ))
    const reclaimed = await asAdmin((db) => db.query<{ claim_token: string }>(
      `SELECT claim_token
         FROM claim_stale_qwen_audio_voice_rejections(
           now() - interval '15 minutes', now() - interval '5 minutes', 25
         )
        WHERE id = $1`,
      [fixture.cloneId],
    ))
    expect(reclaimed.rows).toHaveLength(1)

    const completed = await asAdmin((db) => db.query(
      `SELECT * FROM complete_qwen_audio_voice_rejection($1, $2, $3, true)`,
      [fixture.cloneId, fixture.publisherId, reclaimed.rows[0].claim_token],
    ))
    const replay = await asAdmin((db) => db.query(
      `SELECT * FROM complete_qwen_audio_voice_rejection($1, $2, $3, true)`,
      [fixture.cloneId, fixture.publisherId, reclaimed.rows[0].claim_token],
    ))
    expect(replay.rows[0]).toEqual(completed.rows[0])
    const state = await asAdmin(async (db) => ({
      clone: (await db.query(
        `SELECT status, provider_status, credits_charged, dashscope_voice_id, ref_audio_path
           FROM cloned_voices WHERE id = $1`,
        [fixture.cloneId],
      )).rows[0],
      billing: (await db.query(
        `SELECT status, recovery_claim_token, recovery_claimed_at FROM voice_clone_billing WHERE id = $1`,
        [held.rows[0].billing_id],
      )).rows[0],
      balance: (await db.query('SELECT balance FROM credits WHERE publisher_id = $1', [fixture.publisherId])).rows[0],
      releasedEvents: Number((await db.query(
        `SELECT count(*) FROM voice_clone_billing_events WHERE billing_id = $1 AND event_type = 'released'`,
        [held.rows[0].billing_id],
      )).rows[0].count),
    }))
    expect(state).toEqual({
      clone: {
        status: 'failed', provider_status: 'rejected', credits_charged: 0,
        dashscope_voice_id: null, ref_audio_path: null,
      },
      billing: {
        status: 'released',
        recovery_claim_token: reclaimed.rows[0].claim_token,
        recovery_claimed_at: null,
      },
      balance: { balance: 300 },
      releasedEvents: 1,
    })
  })

  it('claims a rejected Qwen-Audio crash window that has no cleanup token yet', async () => {
    const fixture = await seedRegistration()
    await reserve(fixture.publisherId, fixture.cloneId)
    await asAdmin((db) => db.query(
      `UPDATE cloned_voices
          SET provider_adapter = 'qwen_audio', provider_status = 'rejected',
              preferred_name = 'a47prefix1', dashscope_voice_id = 'qwen-provider-voice',
              error_message = 'provider_registration_succeeded',
              updated_at = now() - interval '30 minutes'
        WHERE id = $1`,
      [fixture.cloneId],
    ))

    const claimed = await asAdmin((db) => db.query<{ id: string; claim_token: string }>(
      `SELECT id, claim_token
         FROM claim_stale_qwen_audio_voice_rejections(
           now() - interval '15 minutes', now() - interval '5 minutes', 25
         )
        WHERE id = $1`,
      [fixture.cloneId],
    ))

    expect(claimed.rows).toHaveLength(1)
    expect(claimed.rows[0].claim_token).toBeTruthy()
  })

  it('rolls back every commit marker if a crash aborts the transaction', async () => {
    const fixture = await seedRegistration()
    const held = await reserve(fixture.publisherId, fixture.cloneId)
    await asAdmin((db) => db.query(
      `UPDATE cloned_voices
          SET dashscope_voice_id = 'provider-voice', error_message = 'provider_registration_succeeded'
        WHERE id = $1`,
      [fixture.cloneId],
    ))
    const client = await getPool().connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL ROLE service_role')
      await client.query(`SELECT * FROM commit_voice_clone_charge($1, $2)`, [fixture.cloneId, fixture.publisherId])
      await client.query('ROLLBACK')
    } finally {
      await client.query('ROLLBACK').catch(() => {})
      client.release()
    }
    const state = await asAdmin(async (db) => ({
      clone: (await db.query('SELECT status, credits_charged, error_message FROM cloned_voices WHERE id = $1', [fixture.cloneId])).rows[0],
      billing: (await db.query('SELECT status FROM voice_clone_billing WHERE id = $1', [held.rows[0].billing_id])).rows[0],
      tx: (await db.query('SELECT type FROM credit_transactions WHERE dedupe_id = $1', [held.rows[0].billing_id])).rows[0],
    }))
    expect(state).toEqual({
      clone: { status: 'registering', credits_charged: 0, error_message: 'provider_registration_succeeded' },
      billing: { status: 'reserved' },
      tx: { type: 'reservation' },
    })
  })

  it('releases a definite rejection once but holds unknown provider outcomes for durable reconciliation', async () => {
    const rejected = await seedRegistration()
    const rejectedBilling = await reserve(rejected.publisherId, rejected.cloneId)
    const release = await asAdmin((db) =>
      db.query<{ outcome: string; balance: number }>(
        `SELECT * FROM release_voice_clone_reservation($1, $2, 'validation', 'provider_rejected_sample')`,
        [rejected.cloneId, rejected.publisherId],
      ),
    )
    const replay = await asRole('service_role', rejected.publisherId, (db) =>
      db.query<{ outcome: string; balance: number }>(
        `SELECT * FROM release_voice_clone_reservation($1, $2, 'validation', 'provider_rejected_sample')`,
        [rejected.cloneId, rejected.publisherId],
      ),
    )
    expect(release.rows[0]).toEqual({ outcome: 'released', balance: 300 })
    expect(replay.rows[0]).toEqual({ outcome: 'released', balance: 300 })

    const unknown = await seedRegistration()
    const unknownBilling = await reserve(unknown.publisherId, unknown.cloneId)
    const marked = await asAdmin((db) =>
      db.query<{ outcome: string }>(`SELECT * FROM mark_voice_clone_provider_unknown($1, $2, 'timeout')`, [unknown.cloneId, unknown.publisherId]),
    )
    expect(marked.rows[0]).toEqual({ outcome: 'reconciliation_required' })

    const state = await asAdmin(async (db) => ({
      rejected: (await db.query('SELECT status FROM voice_clone_billing WHERE id = $1', [rejectedBilling.rows[0].billing_id])).rows[0],
      unknown: (await db.query('SELECT status, reconciliation_delivery_state FROM voice_clone_billing WHERE id = $1', [unknownBilling.rows[0].billing_id])).rows[0],
      unknownClone: (await db.query('SELECT status, error_message FROM cloned_voices WHERE id = $1', [unknown.cloneId])).rows[0],
      unknownBalance: (await db.query('SELECT balance FROM credits WHERE publisher_id = $1', [unknown.publisherId])).rows[0],
    }))
    expect(state).toEqual({
      rejected: { status: 'released' },
      unknown: { status: 'reconciliation_required', reconciliation_delivery_state: 'pending' },
      unknownClone: { status: 'failed', error_message: 'provider_registration_started' },
      unknownBalance: { balance: 225 },
    })
  })

  it('leases unknown-outcome alerts independently of failed clone status and retries a failed delivery', async () => {
    await asAdmin((db) => db.query(
      `UPDATE voice_clone_billing
          SET reconciliation_delivery_state = 'delivered'
        WHERE status = 'reconciliation_required'`,
    ))
    const fixture = await seedRegistration()
    await reserve(fixture.publisherId, fixture.cloneId)
    await asAdmin((db) =>
      db.query(`SELECT * FROM mark_voice_clone_provider_unknown($1, $2, 'timeout')`, [fixture.cloneId, fixture.publisherId]),
    )

    const result = await asRole('service_role', fixture.publisherId, async (db) => {
      const first = await db.query<{ billing_id: string; claim_token: string }>(
        `SELECT * FROM claim_voice_clone_reconciliation_alerts(now() - interval '1 second', 25)`,
      )
      const target = first.rows.find((row) => row.billing_id)
      expect(target).toBeTruthy()
      const whileLeased = await db.query(`SELECT * FROM claim_voice_clone_reconciliation_alerts(now() - interval '1 second', 25)`)
      await db.query(
        `SELECT complete_voice_clone_reconciliation_alert($1, $2, false)`,
        [target!.billing_id, target!.claim_token],
      )
      const retry = await db.query<{ billing_id: string; claim_token: string }>(
        `SELECT * FROM claim_voice_clone_reconciliation_alerts(now() + interval '1 second', 25)`,
      )
      return { first: first.rowCount, whileLeased: whileLeased.rowCount, retry: retry.rows }
    })
    expect(result.first).toBe(1)
    expect(result.whileLeased).toBe(0)
    expect(result.retry).toHaveLength(1)
  })

  it.each(['first', 'second'] as const)('refunds a charged failed clone once under two real concurrent connections (%s connection locks first) and rejects wrong owner/status', async (winner) => {
    const fixture = await seedRegistration()
    const stranger = await asAdmin((db) => seedUser(db))
    await reserve(fixture.publisherId, fixture.cloneId)
    await asAdmin(async (db) => {
      await db.query(
        `UPDATE cloned_voices
            SET dashscope_voice_id = 'provider-voice', error_message = 'provider_registration_succeeded'
          WHERE id = $1`,
        [fixture.cloneId],
      )
      await db.query(`SELECT * FROM commit_voice_clone_charge($1, $2)`, [fixture.cloneId, fixture.publisherId])
    })

    const wrongStatus = await asRole('service_role', fixture.publisherId, (db) =>
      db.query<{ refund_clone_credits: number }>(`SELECT refund_clone_credits($1, 5, 'refund', $2)`, [fixture.publisherId, fixture.cloneId]),
    )
    const wrongOwner = await asRole('service_role', stranger, (db) =>
      db.query<{ refund_clone_credits: number }>(`SELECT refund_clone_credits($1, 5, 'refund', $2)`, [stranger, fixture.cloneId]),
    )
    expect(wrongStatus.rows[0].refund_clone_credits).toBe(-1)
    expect(wrongOwner.rows[0].refund_clone_credits).toBe(-1)
    await asAdmin((db) => db.query(`UPDATE cloned_voices SET status = 'failed', error_code = 'provider' WHERE id = $1`, [fixture.cloneId]))

    // ENG-2504: the old version sent both refunds and awaited the FIRST connection's answer
    // before committing either. When the second connection reached the clone row lock first, the
    // first refund waited on it and the second only committed after the first answered: a wait
    // cycle in the test itself, invisible to Postgres (the lock holder sits idle in transaction),
    // so the test hung for 30 s instead of failing. Both orders now run on every pass.
    const [held, waited] = await refundWhileOtherConnectionWaits(fixture, winner)
    expect([held, waited]).toEqual([300, -1])

    const state = await asAdmin(async (db) => ({
      balance: (await db.query('SELECT balance FROM credits WHERE publisher_id = $1', [fixture.publisherId])).rows[0].balance,
      refunds: Number((await db.query(
        `SELECT count(*) FROM credit_transactions WHERE publisher_id = $1 AND type = 'refund'`,
        [fixture.publisherId],
      )).rows[0].count),
      billing: (await db.query('SELECT status FROM voice_clone_billing WHERE clone_id = $1', [fixture.cloneId])).rows[0].status,
    }))
    expect(state).toEqual({ balance: 300, refunds: 1, billing: 'refunded' })
  })

  it('derives stale recovery actions from the authoritative ledger, never credits_charged', async () => {
    const releaseFixture = await seedRegistration()
    const commitFixture = await seedRegistration()
    const unknownFixture = await seedRegistration()
    await reserve(releaseFixture.publisherId, releaseFixture.cloneId)
    await reserve(commitFixture.publisherId, commitFixture.cloneId)
    await reserve(unknownFixture.publisherId, unknownFixture.cloneId)
    await asAdmin(async (db) => {
      await db.query(
        `UPDATE cloned_voices
            SET updated_at = now() - interval '30 minutes'
          WHERE id IN ($1, $2, $3)`,
        [releaseFixture.cloneId, commitFixture.cloneId, unknownFixture.cloneId],
      )
      await db.query(
        `UPDATE cloned_voices
            SET dashscope_voice_id = 'provider-accepted', error_message = 'provider_registration_succeeded'
          WHERE id = $1`,
        [commitFixture.cloneId],
      )
      await db.query(`SELECT * FROM mark_voice_clone_provider_unknown($1, $2, 'timeout')`, [unknownFixture.cloneId, unknownFixture.publisherId])
      // These denormalized values are deliberately wrong. The claim must ignore them.
      await db.query(`UPDATE cloned_voices SET credits_charged = 0 WHERE id IN ($1, $2)`, [releaseFixture.cloneId, commitFixture.cloneId])
    })
    const claimed = await asRole('service_role', releaseFixture.publisherId, (db) => db.query<{ id: string; recovery_action: string }>(
      `SELECT id, recovery_action
         FROM claim_stale_voice_clone_reaps(now() - interval '15 minutes', now() - interval '5 minutes', 100)
        WHERE id IN ($1, $2, $3)
        ORDER BY recovery_action`,
      [releaseFixture.cloneId, commitFixture.cloneId, unknownFixture.cloneId],
    ))
    expect(claimed.rows).toEqual([
      { id: commitFixture.cloneId, recovery_action: 'commit' },
      { id: releaseFixture.cloneId, recovery_action: 'release' },
    ])
  })

  it('fences a claimed provider acceptance through commit and never reinterprets it as release', async () => {
    const fixture = await seedRegistration()
    await reserve(fixture.publisherId, fixture.cloneId)
    await asAdmin((db) => db.query(
      `UPDATE cloned_voices
          SET dashscope_voice_id = 'provider-accepted',
              error_message = 'provider_registration_succeeded',
              updated_at = now() - interval '30 minutes'
        WHERE id = $1`,
      [fixture.cloneId],
    ))

    const claim = await asAdmin((db) => db.query<{
      recovery_action: string
      claim_token: string
    }>(
      `SELECT recovery_action, claim_token
         FROM claim_stale_voice_clone_reaps(now() - interval '15 minutes', now() - interval '5 minutes', 25)
        WHERE id = $1`,
      [fixture.cloneId],
    ))
    expect(claim.rows[0].recovery_action).toBe('commit')

    const completed = await asAdmin((db) => db.query(
      `SELECT * FROM complete_voice_clone_recovery($1, $2, 'commit', $3, false)`,
      [fixture.cloneId, fixture.publisherId, claim.rows[0].claim_token],
    ))
    expect(completed.rows[0]).toMatchObject({ outcome: 'charged', balance: 225 })

    await asAdmin((db) => db.query(
      `UPDATE voice_clone_billing SET recovery_claimed_at = now() - interval '30 minutes' WHERE clone_id = $1`,
      [fixture.cloneId],
    ))
    const afterExpiry = await asAdmin((db) => db.query(
      `SELECT recovery_action FROM claim_stale_voice_clone_reaps(now(), now() - interval '5 minutes', 25) WHERE id = $1`,
      [fixture.cloneId],
    ))
    expect(afterExpiry.rows).toEqual([])
  })

  it('resolves unknown provider outcomes with a fenced, idempotent success or absence decision', async () => {
    const success = await seedRegistration()
    await reserve(success.publisherId, success.cloneId)
    await asAdmin((db) => db.query(
      `SELECT * FROM mark_voice_clone_provider_unknown($1, $2, 'timeout')`,
      [success.cloneId, success.publisherId],
    ))
    const successClaim = await asAdmin((db) => db.query<{
      claim_token: string
    }>(
      `SELECT claim_token FROM claim_voice_clone_reconciliations(now() - interval '1 second', 25)
        WHERE clone_id = $1`,
      [success.cloneId],
    ))
    const wrongToken = await asRole('service_role', success.publisherId, (db) => db.query(
      `SELECT * FROM resolve_voice_clone_reconciliation($1, $2, 'success', $3, 'provider-confirmed', 'clone-model', false)`,
      [success.cloneId, success.publisherId, crypto.randomUUID()],
    ).then(() => null, (error) => error))
    expect((wrongToken as Error).message).toMatch(/claim|token|lease/i)

    const confirmed = await asAdmin((db) => db.query(
      `SELECT * FROM resolve_voice_clone_reconciliation($1, $2, 'success', $3, 'provider-confirmed', 'clone-model', false)`,
      [success.cloneId, success.publisherId, successClaim.rows[0].claim_token],
    ))
    const replay = await asAdmin((db) => db.query(
      `SELECT * FROM resolve_voice_clone_reconciliation($1, $2, 'success', $3, 'provider-confirmed', 'clone-model', false)`,
      [success.cloneId, success.publisherId, successClaim.rows[0].claim_token],
    ))
    expect(confirmed.rows[0]).toMatchObject({ outcome: 'charged', balance: 225 })
    expect(replay.rows[0]).toEqual(confirmed.rows[0])

    const absent = await seedRegistration()
    await reserve(absent.publisherId, absent.cloneId)
    await asAdmin((db) => db.query(
      `SELECT * FROM mark_voice_clone_provider_unknown($1, $2, 'timeout')`,
      [absent.cloneId, absent.publisherId],
    ))
    const absenceClaim = await asAdmin((db) => db.query<{ claim_token: string }>(
      `SELECT claim_token FROM claim_voice_clone_reconciliations(now() - interval '1 second', 25)
        WHERE clone_id = $1`,
      [absent.cloneId],
    ))
    const released = await asAdmin((db) => db.query(
      `SELECT * FROM resolve_voice_clone_reconciliation($1, $2, 'absence', $3, NULL, NULL, true)`,
      [absent.cloneId, absent.publisherId, absenceClaim.rows[0].claim_token],
    ))
    expect(released.rows[0]).toMatchObject({ outcome: 'released', balance: 300 })

    const state = await asAdmin(async (db) => ({
      success: (await db.query(`SELECT status FROM voice_clone_billing WHERE clone_id = $1`, [success.cloneId])).rows[0],
      absent: (await db.query(`SELECT status FROM voice_clone_billing WHERE clone_id = $1`, [absent.cloneId])).rows[0],
      events: (await db.query(
        `SELECT event_type FROM voice_clone_billing_events
          WHERE billing_id IN (SELECT id FROM voice_clone_billing WHERE clone_id IN ($1, $2))
            AND event_type LIKE 'reconciliation_resolved_%'
          ORDER BY event_type`,
        [success.cloneId, absent.cloneId],
      )).rows,
    }))
    expect(state).toEqual({
      success: { status: 'charged' },
      absent: { status: 'released' },
      events: [
        { event_type: 'reconciliation_resolved_absence' },
        { event_type: 'reconciliation_resolved_success' },
      ],
    })
  })

  it('preserves anonymized billing events when an account is deleted', async () => {
    const fixture = await seedRegistration()
    const held = await reserve(fixture.publisherId, fixture.cloneId)

    await asAdmin((db) => db.query(`DELETE FROM auth.users WHERE id = $1`, [fixture.publisherId]))

    const audit = await asAdmin(async (db) => ({
      billing: (await db.query(
        `SELECT publisher_id, reservation_transaction_id FROM voice_clone_billing WHERE id = $1`,
        [held.rows[0].billing_id],
      )).rows[0],
      events: (await db.query(
        `SELECT event_type FROM voice_clone_billing_events WHERE billing_id = $1`,
        [held.rows[0].billing_id],
      )).rows,
    }))
    expect(audit).toEqual({
      billing: { publisher_id: null, reservation_transaction_id: null },
      events: [{ event_type: 'reserved' }],
    })
  })

  it('blocks an authenticated user from deleting a clone with unresolved billing', async () => {
    const fixture = await seedRegistration()
    await reserve(fixture.publisherId, fixture.cloneId)

    const deletion = await asRole('authenticated', fixture.publisherId, (db) => db.query(
      `DELETE FROM cloned_voices WHERE id = $1`,
      [fixture.cloneId],
    ).then(() => null, (error) => error))

    expect((deletion as Error).message).toMatch(/billing.*unresolved/i)
    const row = await asAdmin((db) => db.query(`SELECT id FROM cloned_voices WHERE id = $1`, [fixture.cloneId]))
    expect(row.rows).toHaveLength(1)
  })
})
