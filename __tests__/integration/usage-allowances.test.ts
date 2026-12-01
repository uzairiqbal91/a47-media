/**
 * ENG-1142 (a): weekly usage allowance + extra usage, in US cents.
 *
 * usage_take / usage_give_back are the only functions that move usage; every credit RPC is
 * rewritten onto them. These tests pin their semantics against the real schema.
 *
 * Free has two weeks (ENG-2254, 20261122_03): a new account's FIRST window is 300 cents, and from
 * its first reset every week is the normal 100. Tests about how usage moves between buckets seed
 * `week: 'normal'` (the first week ended through the real reset, see `endFirstFreeWeek`); tests
 * about the allowance itself cover both weeks explicitly.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { asAdmin, asRole, closePool, endFirstFreeWeek, seedUser } from './db'

afterAll(closePool)

async function seedPublisher(opts: {
  extra?: number
  confirmed?: boolean
  isStaff?: boolean
  unlimitedUsage?: boolean
  plan?: 'none' | 'free' | 'creator' | 'editor' | 'producer' | 'publisher'
  /** 'normal': a confirmed free account whose $3 first week has already ended ($1 week, 0 used). */
  week?: 'normal'
} = {}): Promise<string> {
  return asAdmin(async (db) => {
    const id = await seedUser(db, { isStaff: opts.isStaff, unlimitedUsage: opts.unlimitedUsage })
    if (opts.confirmed) await db.query('UPDATE auth.users SET email_confirmed_at = now() WHERE id = $1', [id])
    await db.query('INSERT INTO credits (publisher_id, balance) VALUES ($1, $2)', [id, opts.extra ?? 0])
    if (opts.plan) {
      await db.query(
        `INSERT INTO usage_allowances (publisher_id, plan, weekly_limit_cents)
         VALUES ($1, $2, usage_plan_limit_cents($2))`,
        [id, opts.plan],
      )
    }
    if (opts.week === 'normal') await endFirstFreeWeek(db, id)
    return id
  })
}

/** Backdate an account's start so its first window is over (an "existing" account). */
async function ageAccount(publisherId: string): Promise<void> {
  await asAdmin((db) => db.query(
    `UPDATE usage_allowances
        SET anchor_at = now() - interval '8 days', period_start = now() - interval '8 days'
      WHERE publisher_id = $1`,
    [publisherId],
  ))
}

async function state(publisherId: string) {
  return asAdmin(async (db) => {
    const credits = await db.query<{ balance: number }>('SELECT balance FROM credits WHERE publisher_id = $1', [publisherId])
    const allowance = await db.query<{ plan: string; weekly_limit_cents: number; used_cents: number }>(
      'SELECT plan, weekly_limit_cents, used_cents FROM usage_allowances WHERE publisher_id = $1',
      [publisherId],
    )
    return { extra: credits.rows[0]?.balance, ...allowance.rows[0] }
  })
}

async function call<T = number>(sql: string, params: unknown[]): Promise<T> {
  return asAdmin(async (db) => {
    const { rows } = await db.query(sql, params)
    return Object.values(rows[0] as Record<string, unknown>)[0] as T
  })
}

describe('usage allowance rows', () => {
  it('refuses a positive free-usage charge before verification', async () => {
    const id = await seedPublisher()
    expect(await call('SELECT usage_take($1, 1)', [id])).toBe(-2)
    expect(await state(id)).toMatchObject({ extra: 0, plan: 'none', used_cents: 0 })
  })

  it('does not spend a stale free allowance when verification is absent', async () => {
    const id = await seedPublisher({ plan: 'free' })
    expect(await call('SELECT usage_take($1, 1)', [id])).toBe(-2)
    expect(await state(id)).toMatchObject({ extra: 0, used_cents: 0 })
  })

  it('preserves purchased usage while withholding an unverified free allowance', async () => {
    const id = await seedPublisher({ plan: 'free', extra: 10 })
    expect(await call('SELECT usage_take($1, 5)', [id])).toBe(5)
    expect(await state(id)).toMatchObject({ extra: 5, used_cents: 0 })
  })

  it('verification in the first week unlocks the $3 first week once without resetting spent usage', async () => {
    const id = await seedPublisher()
    expect(await call('SELECT usage_take($1, 1)', [id])).toBe(-2)
    await asAdmin((db) => db.query('UPDATE auth.users SET email_confirmed_at = now() WHERE id = $1', [id]))
    expect(await call('SELECT usage_take($1, 25)', [id])).toBe(275)
    await call('SELECT (ensure_usage_allowance($1)).plan', [id])
    expect(await state(id)).toMatchObject({ plan: 'free', weekly_limit_cents: 300, used_cents: 25 })
  })

  it('verification after the first week unlocks only the normal $1 week', async () => {
    const id = await seedPublisher()
    expect(await call('SELECT usage_take($1, 1)', [id])).toBe(-2)
    await ageAccount(id)
    await asAdmin((db) => db.query('UPDATE auth.users SET email_confirmed_at = now() WHERE id = $1', [id]))
    expect(await call('SELECT usage_take($1, 25)', [id])).toBe(75)
    expect(await state(id)).toMatchObject({ plan: 'free', weekly_limit_cents: 100, used_cents: 25 })
  })

  it('keeps paid-plan eligibility unchanged for an unverified subscriber', async () => {
    const id = await seedPublisher({ plan: 'editor' })
    expect(await call('SELECT usage_take($1, 1)', [id])).toBe(1024)
    expect(await state(id)).toMatchObject({ plan: 'editor', used_cents: 1 })
  })

  it('does not overspend the normal free week under simultaneous charges', async () => {
    const id = await seedPublisher({ confirmed: true, week: 'normal' })
    const results = await Promise.all([call('SELECT usage_take($1, 60)', [id]), call('SELECT usage_take($1, 60)', [id])])
    expect(results.sort((a, b) => a - b)).toEqual([-2, 40])
    expect(await state(id)).toMatchObject({ used_cents: 60, extra: 0 })
  })

  it('does not overspend the $3 first week under simultaneous charges', async () => {
    const id = await seedPublisher({ confirmed: true })
    await call('SELECT (ensure_usage_allowance($1)).plan', [id])
    const results = await Promise.all([call('SELECT usage_take($1, 160)', [id]), call('SELECT usage_take($1, 160)', [id])])
    expect(results.sort((a, b) => a - b)).toEqual([-2, 140])
    expect(await state(id)).toMatchObject({ used_cents: 160, extra: 0 })
  })

  it('gives a new confirmed email the $3 first week and an unconfirmed one nothing', async () => {
    const confirmed = await seedPublisher({ confirmed: true })
    const unconfirmed = await seedPublisher()
    await call('SELECT (ensure_usage_allowance($1)).plan', [confirmed])
    await call('SELECT (ensure_usage_allowance($1)).plan', [unconfirmed])
    expect(await state(confirmed)).toMatchObject({ plan: 'free', weekly_limit_cents: 300, used_cents: 0 })
    expect(await state(unconfirmed)).toMatchObject({ plan: 'none', weekly_limit_cents: 0, used_cents: 0 })
  })

  it('ends the $3 first week at the first reset: the next week is the normal $1, with no rollover', async () => {
    const id = await seedPublisher({ confirmed: true })
    expect(await call('SELECT usage_take($1, 250)', [id])).toBe(50)
    await asAdmin((db) => db.query(
      `UPDATE usage_allowances
          SET anchor_at = now() - interval '7 days 1 hour', period_start = now() - interval '7 days 1 hour'
        WHERE publisher_id = $1`,
      [id],
    ))
    // ENG-2496: the read-only peek already reports the week it rolls to, before anything rolls it.
    expect(await call('SELECT usage_remaining($1)', [id])).toBe(100)
    expect(await call('SELECT usage_take($1, 10)', [id])).toBe(90)
    expect(await state(id)).toMatchObject({ plan: 'free', weekly_limit_cents: 100, used_cents: 10 })
    // A later week never goes back to the first-week amount.
    await asAdmin((db) => db.query(
      `UPDATE usage_allowances SET period_start = period_start - interval '7 days' WHERE publisher_id = $1`, [id],
    ))
    expect(await call('SELECT usage_take($1, 10)', [id])).toBe(90)
    expect(await state(id)).toMatchObject({ weekly_limit_cents: 100, used_cents: 10 })
  })

  it('usage_remaining on an ended week reports the limit it rolls to, plus extra, and writes nothing (ENG-2496)', async () => {
    const free = await seedPublisher({ confirmed: true, extra: 40 })
    expect(await call('SELECT usage_take($1, 120)', [free])).toBe(220)
    const paid = await seedPublisher({ confirmed: true, plan: 'creator' })
    expect(await call('SELECT usage_take($1, 300)', [paid])).toBe(75)
    for (const id of [free, paid]) {
      await asAdmin((db) => db.query(
        `UPDATE usage_allowances
            SET anchor_at = anchor_at - interval '8 days', period_start = period_start - interval '8 days'
          WHERE publisher_id = $1`, [id],
      ))
    }
    expect(await call('SELECT usage_remaining($1)', [free])).toBe(140)
    expect(await state(free)).toMatchObject({ plan: 'free', weekly_limit_cents: 300, used_cents: 120, extra: 40 })
    expect(await call('SELECT usage_remaining($1)', [paid])).toBe(375)
    expect(await state(paid)).toMatchObject({ plan: 'creator', weekly_limit_cents: 375, used_cents: 300 })
  })

  it('lifts none to free once the email is confirmed and never touches a paid plan', async () => {
    const later = await seedPublisher()
    await call('SELECT (ensure_usage_allowance($1)).plan', [later])
    await asAdmin((db) => db.query('UPDATE auth.users SET email_confirmed_at = now() WHERE id = $1', [later]))
    expect(await call('SELECT (ensure_usage_allowance($1)).plan', [later])).toBe('free')

    const paid = await seedPublisher({ confirmed: true, plan: 'editor' })
    expect(await call('SELECT (ensure_usage_allowance($1)).plan', [paid])).toBe('editor')
    expect(await state(paid)).toMatchObject({ plan: 'editor', weekly_limit_cents: 1025 })
  })

  it('creates the credits row with 0 extra usage when it is missing', async () => {
    const id = await asAdmin((db) => seedUser(db))
    await call('SELECT (ensure_usage_allowance($1)).plan', [id])
    expect(await state(id)).toMatchObject({ extra: 0, plan: 'none' })
  })
})

describe('usage_take / usage_give_back', () => {
  it('takes this week first, then extra usage, and reports what is left', async () => {
    const id = await seedPublisher({ confirmed: true, week: 'normal', extra: 50 })
    expect(await call('SELECT usage_take($1, 60)', [id])).toBe(90)
    expect(await state(id)).toMatchObject({ used_cents: 60, extra: 50 })
    expect(await call('SELECT usage_take($1, 60)', [id])).toBe(30)
    expect(await state(id)).toMatchObject({ used_cents: 100, extra: 30 })
  })

  it('returns -2 and changes nothing when there is not enough', async () => {
    const id = await seedPublisher({ confirmed: true, week: 'normal', extra: 5 })
    expect(await call('SELECT usage_take($1, 106)', [id])).toBe(-2)
    expect(await state(id)).toMatchObject({ used_cents: 0, extra: 5 })
    expect(await call('SELECT usage_take($1, 105)', [id])).toBe(0)
  })

  it('gives a refund back to the bucket it came from (extra part first, then the week)', async () => {
    const id = await seedPublisher({ confirmed: true, week: 'normal', extra: 50 })
    await call("SELECT usage_take($1, 120, 'dd:split-1')", [id])
    expect(await state(id)).toMatchObject({ used_cents: 100, extra: 30 })
    // 20 came from extra, 100 from the week: a 30-cent refund is 20 to extra + 10 to the week.
    expect(await call("SELECT usage_give_back($1, 30, 'dd:split-1')", [id])).toBe(60)
    expect(await state(id)).toMatchObject({ used_cents: 90, extra: 50 })
  })

  it('never gives back more than the ref recorded', async () => {
    const id = await seedPublisher({ confirmed: true, week: 'normal' })
    await call("SELECT usage_take($1, 40, 'dd:cap-1')", [id])
    expect(await call("SELECT usage_give_back($1, 100, 'dd:cap-1')", [id])).toBe(100)
    expect(await state(id)).toMatchObject({ used_cents: 0, extra: 0 })
    expect(await call("SELECT usage_give_back($1, 40, 'dd:cap-1')", [id])).toBe(100)
    expect(await state(id)).toMatchObject({ used_cents: 0, extra: 0 })
  })

  it('a charge with no record (made before the switch) is refunded to extra usage', async () => {
    const id = await seedPublisher({ confirmed: true, week: 'normal' })
    expect(await call("SELECT usage_give_back($1, 15, 'dd:legacy-charge')", [id])).toBe(115)
    expect(await state(id)).toMatchObject({ extra: 15 })
  })

  it('rolls the window by whole weeks from the anchor and zeroes used cents (no rollover)', async () => {
    const id = await seedPublisher({ confirmed: true, week: 'normal' })
    await call('SELECT usage_take($1, 80)', [id])
    await asAdmin((db) => db.query(
      `UPDATE usage_allowances
          SET anchor_at = now() - interval '15 days', period_start = now() - interval '15 days'
        WHERE publisher_id = $1`,
      [id],
    ))
    expect(await call('SELECT usage_remaining($1)', [id])).toBe(100)
    expect(await call('SELECT usage_take($1, 10)', [id])).toBe(90)
    const window = await asAdmin((db) => db.query<{ days: number; used: number }>(
      `SELECT round(extract(epoch FROM (now() - period_start)) / 86400)::int AS days, used_cents AS used
         FROM usage_allowances WHERE publisher_id = $1`,
      [id],
    ))
    expect(window.rows[0]).toEqual({ days: 1, used: 10 })
  })

  it('a weekly part refunded after its week ended expires — it never becomes extra usage', async () => {
    const id = await seedPublisher({ confirmed: true, week: 'normal', extra: 10 })
    await call("SELECT usage_take($1, 105, 'mr:queued-before-reset')", [id])
    await asAdmin((db) => db.query(
      `UPDATE usage_allowances SET anchor_at = now() - interval '8 days', period_start = now() - interval '8 days'
        WHERE publisher_id = $1`,
      [id],
    ))
    // 5 came from extra (back to extra); the 100 weekly cents belonged to last week (expired).
    expect(await call("SELECT usage_give_back($1, 105, 'mr:queued-before-reset')", [id])).toBe(110)
    expect(await state(id)).toMatchObject({ used_cents: 0, extra: 10 })
    const charge = await asAdmin((db) => db.query<{ expired_weekly: number; returned_extra: number }>(
      `SELECT expired_weekly, returned_extra FROM usage_charges WHERE publisher_id = $1`, [id],
    ))
    expect(charge.rows).toEqual([{ expired_weekly: 100, returned_extra: 5 }])
  })

  it('a refund to extra never fails at the 10,000,000-cent ceiling', async () => {
    const id = await seedPublisher({ extra: 9_999_990 })
    expect(await call("SELECT usage_give_back($1, 50, 'dd:none')", [id])).toBe(10_000_000)
    await asAdmin((db) => db.query('UPDATE credits SET balance = 0 WHERE publisher_id = $1', [id]))
  })

  it('never blocks or decrements staff', async () => {
    const id = await seedPublisher({ isStaff: true, extra: 0 })
    expect(await call('SELECT usage_take($1, 5000)', [id])).toBeGreaterThanOrEqual(0)
    expect(await call('SELECT usage_give_back($1, 70)', [id])).toBeGreaterThanOrEqual(0)
    expect(await state(id)).toMatchObject({ used_cents: 0, extra: 0 })
  })

  it('is service-role only', async () => {
    const id = await seedPublisher({ confirmed: true })
    for (const role of ['anon', 'authenticated'] as const) {
      const error = await asRole(role, id, (db) =>
        db.query('SELECT usage_take($1, 1)', [id]).then(() => null, (e: Error) => e),
      )
      expect(error?.message, role).toMatch(/permission denied/)
    }
  })

  it('lets a user read only their own allowance row and never write it', async () => {
    const owner = await seedPublisher({ confirmed: true })
    const other = await seedPublisher({ confirmed: true })
    await call('SELECT (ensure_usage_allowance($1)).plan', [owner])
    await call('SELECT (ensure_usage_allowance($1)).plan', [other])
    const seen = await asRole('authenticated', owner, (db) =>
      db.query<{ publisher_id: string }>('SELECT publisher_id FROM usage_allowances'),
    )
    expect(seen.rows.map(row => row.publisher_id)).toEqual([owner])
    const write = await asRole('authenticated', owner, (db) =>
      db.query('UPDATE usage_allowances SET used_cents = 0 WHERE publisher_id = $1', [owner]).then(() => null, (e: Error) => e),
    )
    expect(write?.message).toMatch(/permission denied/)
  })
})

describe('credit RPCs on top of usage', () => {
  it('deduct_credits keeps its dedupe (-1) and raises Insufficient credits', async () => {
    const id = await seedPublisher({ confirmed: true, week: 'normal' })
    const dedupe = crypto.randomUUID()
    expect(await call('SELECT deduct_credits($1, 30, $2, NULL, $3)', [id, 'test', dedupe])).toBe(70)
    expect(await call('SELECT deduct_credits($1, 30, $2, NULL, $3)', [id, 'test', dedupe])).toBe(-1)
    const error = await asAdmin((db) =>
      db.query('SELECT deduct_credits($1, 71, $2)', [id, 'test']).then(() => null, (e: Error) => e),
    )
    expect(error?.message).toContain('Insufficient credits')
    const rows = await asAdmin((db) => db.query<{ amount: number; balance_after: number }>(
      `SELECT amount, balance_after FROM credit_transactions WHERE publisher_id = $1 ORDER BY created_at`,
      [id],
    ))
    expect(rows.rows).toEqual([{ amount: -30, balance_after: 70 }])
  })

  it('writes staff charges to the ledger without moving their usage', async () => {
    const id = await seedPublisher({ isStaff: true })
    await call('SELECT deduct_credits($1, 900, $2)', [id, 'staff video'])
    const rows = await asAdmin((db) => db.query<{ amount: number }>(
      'SELECT amount FROM credit_transactions WHERE publisher_id = $1',
      [id],
    ))
    expect(rows.rows).toEqual([{ amount: -900 }])
    expect(await state(id)).toMatchObject({ used_cents: 0, extra: 0 })
  })

  it('refund_usage_difference settles a recorded hold once and never more than it', async () => {
    const id = await seedPublisher({ confirmed: true, week: 'normal' })
    const hold = crypto.randomUUID()
    await call('SELECT deduct_credits($1, 40, $2, NULL, $3)', [id, 'flare hold', hold])
    expect(await call('SELECT refund_usage_difference($1, $2, 26, $3)', [id, hold, 'settle'])).toBe(86)
    expect(await call('SELECT refund_usage_difference($1, $2, 26, $3)', [id, hold, 'settle'])).toBe(-1)
    expect(await state(id)).toMatchObject({ used_cents: 14, extra: 0 })
    // Only 14 cents of that hold are left: a second settle key cannot take 20.
    const over = await asAdmin((db) =>
      db.query('SELECT refund_usage_difference($1, $2, 20, $3, NULL, $4)', [id, 'other-key', 'settle', `dd:${hold}`])
        .then(() => null, (e: Error) => e),
    )
    expect(over?.message).toContain('exceeds the unreturned hold')
  })

  it('refund_usage_difference refuses a settle with no recorded hold (no free money)', async () => {
    const id = await seedPublisher({ confirmed: true })
    const error = await asAdmin((db) =>
      db.query('SELECT refund_usage_difference($1, $2, 5, $3)', [id, 'no-such-hold', 'settle']).then(() => null, (e: Error) => e),
    )
    expect(error?.message).toContain('No recorded hold')
    expect(await state(id)).toMatchObject({ extra: 0 })
  })

  it('refund_credits returns a charge to its bucket through the shared ref', async () => {
    const id = await seedPublisher({ confirmed: true, week: 'normal', extra: 100 })
    const mediaRequest = crypto.randomUUID()
    await asAdmin((db) => db.query(
      `INSERT INTO media_generation_requests (id, publisher_id, kind, prompt, settings) VALUES ($1, $2, 'video', 'x', '{}')`,
      [mediaRequest, id],
    ))
    await call('SELECT deduct_credits($1, 150, $2, NULL, NULL, $3)', [id, 'video', mediaRequest])
    expect(await state(id)).toMatchObject({ used_cents: 100, extra: 50 })
    await call('SELECT refund_credits($1, 150, $2, NULL, NULL, $3)', [id, 'video failed', mediaRequest])
    expect(await state(id)).toMatchObject({ used_cents: 0, extra: 100 })
  })

  it('add_credits credits a payment once even under two concurrent webhooks', async () => {
    const id = await seedPublisher({ confirmed: true, week: 'normal' })
    const payment = `pi_race_${id}`
    const results = await Promise.all([0, 1].map(() => asAdmin((db) =>
      db.query<{ add_credits: number }>('SELECT add_credits($1, 300, $2, $3)', [id, 'pack', payment]),
    )))
    expect(results.map(r => r.rows[0].add_credits).sort((a, b) => a - b)).toEqual([-1, 400])
    expect(await state(id)).toMatchObject({ extra: 300 })
  })

  it('add_credits adds extra usage, keeps this week used, and stays idempotent', async () => {
    const id = await seedPublisher({ confirmed: true, week: 'normal' })
    await call('SELECT usage_take($1, 100)', [id])
    expect(await call('SELECT add_credits($1, 2000, $2, $3)', [id, 'pack', `pi_${id}`])).toBe(2000)
    expect(await call('SELECT add_credits($1, 2000, $2, $3)', [id, 'pack', `pi_${id}`])).toBe(-1)
    expect(await state(id)).toMatchObject({ used_cents: 100, extra: 2000 })
  })

  it('accepts the 10,000,000-cent ceiling and refuses above it', async () => {
    const id = await seedPublisher({ extra: 10_000_000 })
    const error = await asAdmin((db) =>
      db.query('UPDATE credits SET balance = 10000001 WHERE publisher_id = $1', [id]).then(() => null, (e: Error) => e),
    )
    expect(error?.message).toContain('credits_balance_ceiling')
    // Leave nothing at the ceiling: the conversion test below multiplies every balance.
    await asAdmin((db) => db.query('UPDATE credits SET balance = 0 WHERE publisher_id = $1', [id]))
  })

  it('music charges 10 cents a clip and refunds it once on failure', async () => {
    const id = await seedPublisher({ confirmed: true })
    const generation = crypto.randomUUID()
    const created = await asAdmin((db) => db.query<{ credits_charged: number }>(
      `SELECT credits_charged FROM create_music_generation($1, $2, 'background', 'clip', 'calm piano', NULL, NULL)`,
      [generation, id],
    ))
    expect(created.rows[0].credits_charged).toBe(10)
    expect(await state(id)).toMatchObject({ used_cents: 10 })
    await asAdmin((db) => db.query(`UPDATE music_generations SET status = 'failed' WHERE id = $1`, [generation]))
    expect(await call('SELECT refund_music_credits($1, $2)', [generation, id])).toBe(true)
    expect(await call('SELECT refund_music_credits($1, $2)', [generation, id])).toBe(false)
    expect(await state(id)).toMatchObject({ used_cents: 0 })
  })

  it('sound scenes charge 1 cent a second and refuse the old 1-per-30-seconds price', async () => {
    const id = await seedPublisher({ confirmed: true })
    const params = (generation: string, credits: number) => [
      generation, id, crypto.randomUUID(), 'text', 'rain', '[]', 30, '[]', '{}', 'seed-audio-1.0', generation, credits,
    ]
    const old = await asAdmin((db) => db.query(
      'SELECT id FROM create_audio_scene_generation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
      params(crypto.randomUUID(), 1),
    ).then(() => null, (e: Error) => e))
    expect(old?.message).toContain('Invalid Sound Scene duration or credit cost')
    const fresh = crypto.randomUUID()
    const created = await asAdmin((db) => db.query<{ credits_charged: number }>(
      'SELECT credits_charged FROM create_audio_scene_generation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
      params(fresh, 30),
    ))
    expect(created.rows[0].credits_charged).toBe(30)
    expect(await state(id)).toMatchObject({ used_cents: 30 })
  })
})

describe('old-credit conversion (usage_convert_old_credits, run by migration 20261007_03)', () => {
  it('refuses without the promotion switch, then converts balances and in-flight holds once', async () => {
    const user = await seedPublisher({ extra: 20 })
    const staff = await seedPublisher({ extra: 50, isStaff: true })
    const outcome = await asAdmin(async (db) => {
      await db.query('BEGIN')
      try {
        await db.query(`DELETE FROM usage_conversions WHERE id = 'eng-1142-credits-x15'`)
        const refused = await db.query('SELECT usage_convert_old_credits()').then(() => null, (e: Error) => e)
        await db.query('ROLLBACK')
        await db.query('BEGIN')
        await db.query(`DELETE FROM usage_conversions WHERE id = 'eng-1142-credits-x15'`)
        await db.query(`SET LOCAL a47.weekly_limits_switch = 'on'`)
        const first = await db.query<{ usage_convert_old_credits: string }>('SELECT usage_convert_old_credits()')
        const second = await db.query<{ usage_convert_old_credits: string }>('SELECT usage_convert_old_credits()')
        const balances = await db.query<{ publisher_id: string; balance: number }>(
          'SELECT publisher_id, balance FROM credits WHERE publisher_id = ANY($1)', [[user, staff]],
        )
        return { refused, first: first.rows[0].usage_convert_old_credits, second: second.rows[0].usage_convert_old_credits, balances: balances.rows }
      } finally {
        await db.query('ROLLBACK')
      }
    })
    expect(outcome.refused?.message).toContain('do not apply before the ENG-1142 promotion')
    expect(outcome.first).toMatch(/^converted/)
    expect(outcome.second).toBe('already converted')
    const byId = Object.fromEntries(outcome.balances.map(row => [row.publisher_id, row.balance]))
    expect(byId[user]).toBe(300)
    expect(byId[staff]).toBe(50)
  })
})

describe('unlimited usage is its own switch, not staff (20261014_01/_02)', () => {
  it('blocks and charges a staff member without unlimited usage like anyone else', async () => {
    const id = await seedPublisher({ isStaff: true, unlimitedUsage: false, confirmed: true, week: 'normal', extra: 50 })
    expect(await call('SELECT usage_take($1, 120)', [id])).toBe(30)
    expect(await state(id)).toMatchObject({ plan: 'free', used_cents: 100, extra: 30 })
    expect(await call('SELECT usage_take($1, 31)', [id])).toBe(-2)
    expect(await call('SELECT (usage_summary($1)).is_staff', [id])).toBe(false)
  })

  it('never blocks or charges someone with unlimited usage', async () => {
    const id = await seedPublisher({ isStaff: true, unlimitedUsage: true, extra: 0 })
    expect(await call('SELECT usage_take($1, 5000)', [id])).toBeGreaterThanOrEqual(0)
    expect(await state(id)).toMatchObject({ used_cents: 0, extra: 0 })
    expect(await call('SELECT (usage_summary($1)).is_staff', [id])).toBe(true)
  })

  it('a user cannot give themselves unlimited usage', async () => {
    const id = await seedPublisher({ confirmed: true })
    const error = await asRole('authenticated', id, (db) =>
      db.query('UPDATE publishers SET unlimited_usage = true WHERE id = $1', [id]).then(() => null, (e: Error) => e),
    )
    expect(error?.message).toMatch(/unlimited_usage is not user-mutable|permission denied/)
    expect(await call('SELECT unlimited_usage FROM publishers WHERE id = $1', [id])).toBe(false)
    const read = await asRole('authenticated', id, (db) =>
      db.query('SELECT has_unlimited_usage($1)', [id]).then(() => null, (e: Error) => e),
    )
    expect(read?.message).toMatch(/permission denied/)
  })

  it('converts the old balance of staff without unlimited usage once: ×15 less $1,000, never below 0', async () => {
    const losing = await seedPublisher({ isStaff: true, unlimitedUsage: false, confirmed: true, extra: 9_822 })
    const small = await seedPublisher({ isStaff: true, unlimitedUsage: false, confirmed: true, extra: 3_000 })
    const keeping = await seedPublisher({ isStaff: true, unlimitedUsage: true, extra: 7_225 })
    const customer = await seedPublisher({ confirmed: true, extra: 400 })
    const outcome = await asAdmin(async (db) => {
      await db.query('BEGIN')
      try {
        await db.query(`DELETE FROM usage_conversions WHERE id = 'staff-unlimited-off-x15-less-1000'`)
        const refused = await db.query('SELECT usage_convert_staff_without_unlimited()').then(() => null, (e: Error) => e)
        await db.query('ROLLBACK')
        await db.query('BEGIN')
        await db.query(`DELETE FROM usage_conversions WHERE id = 'staff-unlimited-off-x15-less-1000'`)
        await db.query(`SET LOCAL a47.staff_unlimited_switch = 'on'`)
        const first = await db.query<{ r: string }>('SELECT usage_convert_staff_without_unlimited() AS r')
        const second = await db.query<{ r: string }>('SELECT usage_convert_staff_without_unlimited() AS r')
        const balances = await db.query<{ publisher_id: string; balance: number }>(
          'SELECT publisher_id, balance FROM credits WHERE publisher_id = ANY($1)', [[losing, small, keeping, customer]],
        )
        const audit = await db.query<{ amount: number; description: string }>(
          `SELECT amount, description FROM credit_transactions WHERE publisher_id = $1 AND type = 'bonus'`, [losing],
        )
        return { refused, first: first.rows[0].r, second: second.rows[0].r, balances: balances.rows, audit: audit.rows }
      } finally {
        await db.query('ROLLBACK')
      }
    })
    expect(outcome.refused?.message).toContain('Staff unlimited switch')
    expect(outcome.first).toMatch(/^converted/)
    expect(outcome.second).toBe('already converted')
    const byId = Object.fromEntries(outcome.balances.map(row => [row.publisher_id, row.balance]))
    expect(byId[losing]).toBe(47_330)
    expect(byId[small]).toBe(0)
    expect(byId[keeping]).toBe(7_225)
    expect(byId[customer]).toBe(400)
    expect(outcome.audit).toEqual([{ amount: 37_508, description: expect.stringContaining('$473.30 of extra usage') }])
  })

  it('ends unlimited usage for everyone once: ×15 less $1,000, at least $100 (20261024_02)', async () => {
    const big = await seedPublisher({ isStaff: true, unlimitedUsage: true, confirmed: true, extra: 10_023 })
    const small = await seedPublisher({ isStaff: true, unlimitedUsage: true, confirmed: true, extra: 6_846 })
    const paid = await seedPublisher({ isStaff: true, unlimitedUsage: true, confirmed: true, extra: 7_225, plan: 'creator' })
    const staff = await seedPublisher({ isStaff: true, unlimitedUsage: false, confirmed: true, extra: 27_485 })
    const outcome = await asAdmin(async (db) => {
      await db.query('BEGIN')
      try {
        await db.query(`DELETE FROM usage_conversions WHERE id = 'unlimited-off-everyone-x15-less-1000-min-100'`)
        const first = await db.query<{ r: string }>('SELECT usage_end_unlimited_for_everyone() AS r')
        const second = await db.query<{ r: string }>('SELECT usage_end_unlimited_for_everyone() AS r')
        const rows = await db.query<{ id: string; unlimited_usage: boolean; is_staff: boolean; balance: number; plan: string }>(
          `SELECT p.id, p.unlimited_usage, p.is_staff, c.balance, a.plan
             FROM publishers p JOIN credits c ON c.publisher_id = p.id
             -- LEFT: the plain staff account never had unlimited usage, so it gets no allowance row
             -- here, and an inner join dropped it from the check (ENG-1864, first run of this test).
             LEFT JOIN usage_allowances a ON a.publisher_id = p.id
            WHERE p.id = ANY($1)`,
          [[big, small, paid, staff]],
        )
        const audit = await db.query<{ amount: number; description: string }>(
          `SELECT amount, description FROM credit_transactions WHERE publisher_id = $1 AND type = 'bonus'`, [small],
        )
        const unlimitedLeft = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM publishers WHERE unlimited_usage')
        return { first: first.rows[0].r, second: second.rows[0].r, rows: rows.rows, audit: audit.rows, left: unlimitedLeft.rows[0].n }
      } finally {
        await db.query('ROLLBACK')
      }
    })
    expect(outcome.first).toMatch(/^converted/)
    expect(outcome.second).toBe('already converted')
    expect(outcome.left).toBe(0)
    const byId = Object.fromEntries(outcome.rows.map(row => [row.id, row]))
    expect(byId[big]).toMatchObject({ unlimited_usage: false, is_staff: true, balance: 50_345, plan: 'free' })
    expect(byId[small]).toMatchObject({ unlimited_usage: false, is_staff: true, balance: 10_000, plan: 'free' })
    expect(byId[paid]).toMatchObject({ unlimited_usage: false, balance: 10_000, plan: 'creator' })
    expect(byId[staff]).toMatchObject({ balance: 27_485 })
    expect(outcome.audit).toEqual([{ amount: 3_154, description: expect.stringContaining('$100.00 of extra usage') }])
  })
})

describe('free plan needs a trusted identity (ENG-1362, 20261016_01/_02, 20261020_01)', () => {
  // Emails must be unique per run: one free allowance per inbox counts every earlier account.
  const run = Date.now().toString(36)

  type SignupOpts = { provider?: string; providers?: string[]; createdAt?: string; confirmed?: boolean; plan?: 'free' }

  // `legacyAlias`: an alias account that already existed when ENG-1448's mailbox guard
  // (20261019135319) went in, so it skips the guard that now refuses new ones.
  async function seedSignup(email: string, opts: SignupOpts & { legacyAlias?: boolean } = {}) {
    return asAdmin(async (db) => {
      let id: string
      if (opts.legacyAlias) {
        await db.query('BEGIN')
        await db.query(`SET LOCAL session_replication_role = 'replica'`)
        id = (await db.query<{ id: string }>('INSERT INTO auth.users (email) VALUES ($1) RETURNING id', [email])).rows[0].id
        await db.query('COMMIT')
        await db.query(`INSERT INTO publishers (id, name) VALUES ($1, 'Test User')`, [id])
      } else {
        id = await seedUser(db, { email })
      }
      if (opts.plan) {
        await db.query(
          `INSERT INTO usage_allowances (publisher_id, plan, weekly_limit_cents) VALUES ($1, $2, usage_plan_limit_cents($2))`,
          [id, opts.plan],
        )
      }
      await db.query(
        `UPDATE auth.users
            SET email_confirmed_at = CASE WHEN $2 THEN now() END,
                raw_app_meta_data = jsonb_strip_nulls(jsonb_build_object('provider', $3::text, 'providers', $4::jsonb)),
                created_at = coalesce($5::timestamptz, created_at)
          WHERE id = $1`,
        [id, opts.confirmed ?? true, opts.provider ?? null, opts.providers ? JSON.stringify(opts.providers) : null, opts.createdAt ?? null],
      )
      return id
    })
  }

  const plan = (id: string) => call<string>('SELECT (ensure_usage_allowance($1)).plan', [id])

  it('gives nothing to a confirmed email on a throwaway domain, even when it tries to spend', async () => {
    const burner = await seedSignup(`arnold${run}@iconcubic.com`)
    expect(await plan(burner)).toBe('none')
    expect(await state(burner)).toMatchObject({ plan: 'none', weekly_limit_cents: 0 })
    expect(await call('SELECT usage_take($1, 1)', [burner])).toBe(-2)
  })

  it('gives the free plan to a confirmed email on an allowlisted domain', async () => {
    expect(await plan(await seedSignup(`new${run}@gmail.com`))).toBe('free')
    expect(await plan(await seedSignup(`new${run}@a47.ae`))).toBe('free')
  })

  it('gives the free plan to a Google sign-in on any domain', async () => {
    expect(await plan(await seedSignup(`founder${run}@unknown-startup.io`, { provider: 'google' }))).toBe('free')
    expect(await plan(await seedSignup(`cto${run}@unknown-startup.io`, { provider: 'email', providers: ['email', 'google'] }))).toBe('free')
  })

  it('still needs a confirmed email, even on an allowlisted domain', async () => {
    expect(await plan(await seedSignup(`unconfirmed${run}@gmail.com`, { confirmed: false }))).toBe('none')
  })

  it('gives one free allowance per inbox: alias accounts made before the mailbox guard count as the first account', async () => {
    const first = await seedSignup(`janedoe${run}@gmail.com`)
    const copies = await Promise.all([
      seedSignup(`janedoe${run}+farm@gmail.com`, { legacyAlias: true }),
      seedSignup(`jane.doe${run}@gmail.com`, { legacyAlias: true }),
      seedSignup(`JaneDoe${run}@googlemail.com`, { legacyAlias: true }),
      seedSignup(`jane.doe${run}+2@gmail.com`, { provider: 'google', legacyAlias: true }),
    ])
    expect(await plan(first)).toBe('free')
    for (const copy of copies) expect(await plan(copy)).toBe('none')
  })

  it('a new +tag or Gmail-dot copy cannot be created at all (ENG-1448 mailbox guard)', async () => {
    await seedSignup(`guarded${run}@gmail.com`)
    await expect(seedSignup(`guarded${run}+2@gmail.com`)).rejects.toThrow(/without a \+ suffix/)
    await expect(seedSignup(`g.uarded${run}@gmail.com`)).rejects.toThrow(/Unable to create an account/)
  })

  it('a +tag account made before the mailbox guard keeps free usage when nobody used its inbox first', async () => {
    expect(await plan(await seedSignup(`solo${run}+news@a47.ae`, { legacyAlias: true }))).toBe('free')
  })

  it('keeps every account created before 10 Oct 2026, whatever its domain or alias', async () => {
    const old = await seedSignup(`legacy${run}@unknown-co.xyz`, { createdAt: '2026-03-28T10:00:00Z' })
    const oldAlias = await seedSignup(`legacy${run}+2@unknown-co.xyz`, { createdAt: '2026-03-28T10:05:00Z', legacyAlias: true })
    expect(await plan(old)).toBe('free')
    expect(await plan(oldAlias)).toBe('free')
  })

  it('takes a stale free plan away from an account the gate rejects (ENG-1448 downgrade + ENG-1362 gate)', async () => {
    const burner = await seedSignup(`stale${run}@iconcubic.com`, { plan: 'free' })
    expect(await plan(burner)).toBe('none')
    expect(await state(burner)).toMatchObject({ plan: 'none', weekly_limit_cents: 0 })
    expect(await call('SELECT usage_take($1, 1)', [burner])).toBe(-2)
  })

  it('still takes a stale free plan away from an unconfirmed email on an allowlisted domain', async () => {
    const unconfirmed = await seedSignup(`stale${run}@gmail.com`, { confirmed: false, plan: 'free' })
    expect(await plan(unconfirmed)).toBe('none')
  })

  it('unlocks an account as soon as its domain is allowlisted: $3 in its first week, $1 after', async () => {
    const domain = `newclient${run}.com`
    const fresh = await seedSignup(`editor@${domain}`)
    const older = await seedSignup(`writer@${domain}`)
    expect(await plan(fresh)).toBe('none')
    expect(await plan(older)).toBe('none')
    await ageAccount(older)
    await asAdmin((db) => db.query(`INSERT INTO email_domain_allowlist (domain, note) VALUES ($1, 'test')`, [domain]))
    try {
      expect(await plan(fresh)).toBe('free')
      expect(await state(fresh)).toMatchObject({ plan: 'free', weekly_limit_cents: 300 })
      expect(await plan(older)).toBe('free')
      expect(await state(older)).toMatchObject({ plan: 'free', weekly_limit_cents: 100 })
    } finally {
      await asAdmin((db) => db.query('DELETE FROM email_domain_allowlist WHERE domain = $1', [domain]))
    }
  })

  it('a zeroed (banned) throwaway account stays at $0 across the weekly roll', async () => {
    const banned = await seedSignup(`kate${run}@calirona.com`)
    await plan(banned)
    await asAdmin((db) => db.query(
      `UPDATE usage_allowances SET anchor_at = now() - interval '15 days', period_start = now() - interval '15 days'
        WHERE publisher_id = $1`,
      [banned],
    ))
    expect(await call('SELECT usage_remaining($1)', [banned])).toBe(0)
    expect(await state(banned)).toMatchObject({ plan: 'none', weekly_limit_cents: 0 })
  })

  const block = (id: string) => call<string | null>('SELECT free_usage_block FROM usage_summary($1)', [id])

  it('ENG-1417: usage_summary says why the gate gives nothing (scenarios 3, 4 and 5)', async () => {
    expect(await block(await seedSignup(`agency${run}@smallagency.my`))).toBe('email_domain')
    expect(await block(await seedSignup(`pending${run}@smallagency.my`, { confirmed: false }))).toBe('email_domain')
    await seedSignup(`inbox${run}@gmail.com`)
    expect(await block(await seedSignup(`in.box${run}@gmail.com`, { legacyAlias: true }))).toBe('inbox_taken')
  })

  it('ENG-1417: no reason for free usage, an unverified trusted email, staff or a grandfathered account (1, 2, 7, 8)', async () => {
    expect(await block(await seedSignup(`ok${run}@gmail.com`))).toBeNull()
    expect(await block(await seedSignup(`later${run}@gmail.com`, { confirmed: false }))).toBeNull()
    expect(await block(await seedSignup(`old${run}@smallagency.my`, { createdAt: '2026-03-28T10:00:00Z' }))).toBeNull()
    const unlimited = await seedSignup(`boss${run}@smallagency.my`)
    await asAdmin((db) => db.query('UPDATE publishers SET unlimited_usage = true WHERE id = $1', [unlimited]))
    expect(await block(unlimited)).toBeNull()
  })

  it('ENG-1417: a paused or ended paid plan keeps "no active plan", whatever the domain (scenario 6)', async () => {
    for (const planState of ['paused', 'ended'] as const) {
      const id = await seedSignup(`${planState}${run}@smallagency.my`)
      await asAdmin((db) => db.query(
        `INSERT INTO billing_subscriptions (publisher_id, plan, plan_state) VALUES ($1, 'creator', $2)`,
        [id, planState],
      ))
      expect(await block(id), planState).toBeNull()
    }
    // A checkout that never paid ('none') is not a paused plan: the gate's reason still shows.
    const unpaid = await seedSignup(`unpaid${run}@smallagency.my`)
    await asAdmin((db) => db.query(`INSERT INTO billing_subscriptions (publisher_id, plan_state) VALUES ($1, 'none')`, [unpaid]))
    expect(await block(unpaid)).toBe('email_domain')
  })

  it('ENG-1417: is_free_plan_eligible and the reason never disagree', async () => {
    const ids = await Promise.all([
      seedSignup(`agree${run}@gmail.com`),
      seedSignup(`agree${run}@smallagency.my`),
      seedSignup(`agree-g${run}@smallagency.my`, { provider: 'google' }),
      seedSignup(`agree-u${run}@gmail.com`, { confirmed: false }),
      seedSignup(`agree-old${run}@smallagency.my`, { createdAt: '2026-03-28T10:00:00Z' }),
    ])
    for (const id of ids) {
      const { eligible, confirmed, reason } = await asAdmin(async (db) => (await db.query<{
        eligible: boolean; confirmed: boolean; reason: string | null
      }>(
        `SELECT is_free_plan_eligible(u.id) AS eligible, u.email_confirmed_at IS NOT NULL AS confirmed,
                free_plan_block_reason(u.id) AS reason
           FROM auth.users AS u WHERE u.id = $1`,
        [id],
      )).rows[0])
      expect(eligible).toBe(confirmed && reason === null)
    }
  })

  const reason = (id: string) => call<string | null>('SELECT free_plan_block_reason($1)', [id])

  it('ENG-1781: the inbox check follows email changes and deleted accounts (free_plan_inboxes)', async () => {
    const first = await seedSignup(`moved${run}@gmail.com`)
    const copy = await seedSignup(`m.oved${run}@gmail.com`, { legacyAlias: true })
    expect(await reason(copy)).toBe('inbox_taken')
    await asAdmin((db) => db.query('UPDATE auth.users SET email = $2 WHERE id = $1', [first, `elsewhere${run}@gmail.com`]))
    expect(await reason(copy)).toBeNull()

    const gone = await seedSignup(`gone${run}@gmail.com`)
    const after = await seedSignup(`g.one${run}@gmail.com`, { legacyAlias: true })
    expect(await reason(after)).toBe('inbox_taken')
    await asAdmin((db) => db.query('DELETE FROM auth.users WHERE id = $1', [gone]))
    expect(await reason(after)).toBeNull()
  })

  it('ENG-1781: usage_summary reads a current free or paid week without locking or writing', async () => {
    const free = await seedSignup(`fastread${run}@gmail.com`)
    await plan(free)
    const xid = await asAdmin(async (db) => {
      await db.query('BEGIN')
      try {
        const { rows } = await db.query<{ plan: string }>('SELECT plan FROM usage_summary($1)', [free])
        expect(rows[0].plan).toBe('free')
        // Any row lock (FOR UPDATE) or write would have assigned a transaction id.
        return (await db.query('SELECT pg_current_xact_id_if_assigned() AS xid')).rows[0].xid
      } finally {
        await db.query('ROLLBACK')
      }
    })
    expect(xid).toBeNull()
  })

  it('ENG-1781: usage_summary still lifts none to free once the email is confirmed', async () => {
    const pending = await seedSignup(`promote${run}@gmail.com`, { confirmed: false })
    expect(await call<string>('SELECT plan FROM usage_summary($1)', [pending])).toBe('none')
    await asAdmin((db) => db.query('UPDATE auth.users SET email_confirmed_at = now() WHERE id = $1', [pending]))
    expect(await call<string>('SELECT plan FROM usage_summary($1)', [pending])).toBe('free')
  })

  it('ENG-1781: free_plan_inboxes is readable by no API role', async () => {
    const id = await seedSignup(`lookup${run}@gmail.com`)
    for (const role of ['anon', 'authenticated', 'service_role'] as const) {
      await expect(asRole(role, id, (db) => db.query('SELECT * FROM public.free_plan_inboxes')), role)
        .rejects.toMatchObject({ code: '42501' })
    }
  })

  it('keeps the eligibility check and the allowlist out of reach of browsers and users', async () => {
    const id = await seedSignup(`curious${run}@gmail.com`)
    for (const role of ['anon', 'authenticated'] as const) {
      const fn = await asRole(role, id, (db) =>
        db.query('SELECT is_free_plan_eligible($1)', [id]).then(() => null, (e: Error) => e),
      )
      expect(fn?.message, role).toMatch(/permission denied/)
      const reason = await asRole(role, id, (db) =>
        db.query('SELECT free_plan_block_reason($1)', [id]).then(() => null, (e: Error) => e),
      )
      expect(reason?.message, role).toMatch(/permission denied/)
      const list = await asRole(role, id, (db) =>
        db.query('SELECT domain FROM email_domain_allowlist').then((r) => r.rows, (e: Error) => e),
      )
      // RLS is on with no policies (or no grant at all): either way a user sees no domains.
      expect(Array.isArray(list) ? list : [], role).toEqual([])
    }
  })
})
