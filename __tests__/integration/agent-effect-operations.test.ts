/**
 * `transition_agent_effect_operation`'s post-contact guard, against the real function.
 *
 * This is the layer that broke in production (ENG-193). `beginSubmission()` stamps
 * `submission_started_at` and leaves the operation `claimed`; the guard then refused
 * `claimed -> succeeded`, and since no handler takes the `submitted` path, every fenced operation
 * did its paid work, was rejected when it tried to record that success, and was filed
 * `indeterminate`. `generate_full_pipeline` never advanced past `prepare` — the one step with no
 * fence.
 *
 * Every handler suite mocks the settle API away, so none of them could see it. Only a real database
 * can: the guard is nine lines of plpgsql and a mock that accepts the transition proves the opposite
 * of what production does.
 */
import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import { closePool, getPool, pgErrorCode, seedUser, seedWorkspace } from './db'

const OPERATION_KEY = 'generate-angles'

type ClaimedOperation = {
  effectId: string
  parentToken: string
  operationToken: string
}

/** Fixtures roll back — the guard is behavioural, and a leaked effect would skew the next run. */
async function arranged<T>(fn: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await getPool().connect()
  try {
    await db.query('BEGIN')
    return await fn(db)
  } finally {
    await db.query('ROLLBACK').catch(() => {})
    db.release()
  }
}

async function claimedOperation(
  db: PoolClient,
  options: { contacted: boolean },
): Promise<ClaimedOperation> {
  const actor = await seedUser(db, { isStaff: true })
  const workspace = await seedWorkspace(db, actor)
  const { rows: conversation } = await db.query<{ id: string }>(
    `INSERT INTO agent_conversations (workspace_id, started_by) VALUES ($1, $2) RETURNING id`,
    [workspace, actor],
  )
  const { rows: turn } = await db.query<{ task_id: string }>(
    `SELECT * FROM public.create_agent_turn($1, $2, $3, $4, $5)`,
    [workspace, conversation[0].id, actor, crypto.randomUUID(), 'Draft the morning brief'],
  )
  const parentToken = crypto.randomUUID()
  const operationToken = crypto.randomUUID()
  const { rows: effect } = await db.query<{ id: string }>(
    `INSERT INTO agent_runtime.effects (
       task_id, tool_call_id, workspace_id, actor_user_id, tool_name, tool_version,
       canonical_args_hash, state, claim_owner, claim_token, provider_idempotency_key
     ) VALUES ($1, 'call-1', $2, $3, 'generate_full_pipeline', 1, 'hash', 'claimed', 'executor', $4, $5)
     RETURNING id`,
    [turn[0].task_id, workspace, actor, parentToken, `provider-${crypto.randomUUID()}`],
  )
  await db.query(
    `INSERT INTO agent_runtime.effect_operations (
       effect_id, operation_key, state, claim_token, submission_started_at
     ) VALUES ($1, $2, 'claimed', $3, $4)`,
    [
      effect[0].id,
      OPERATION_KEY,
      operationToken,
      options.contacted ? new Date().toISOString() : null,
    ],
  )
  return { effectId: effect[0].id, parentToken, operationToken }
}

async function settle(
  db: PoolClient,
  claim: ClaimedOperation,
  newState: string,
  options: { externalId?: string; safeResult?: Record<string, unknown> } = {},
): Promise<{ state: string; external_id: string | null }> {
  const { rows } = await db.query<{ op: { state: string; external_id: string | null } }>(
    `SELECT public.transition_agent_effect_operation(
       $1, $2, 'claimed', $3, $4, $5, NULL, NULL, $6, $7
     ) AS op`,
    [
      claim.effectId,
      OPERATION_KEY,
      newState,
      options.externalId ?? null,
      options.safeResult ? JSON.stringify(options.safeResult) : null,
      claim.parentToken,
      claim.operationToken,
    ],
  )
  return rows[0].op
}

afterAll(closePool)

describe('effect operation post-contact outcomes', () => {
  it('records the success a post-contact operation observed', async () => {
    await arranged(async (db) => {
      const claim = await claimedOperation(db, { contacted: true })

      const operation = await settle(db, claim, 'succeeded', {
        safeResult: { runId: '30000000-0000-4000-8000-000000000003' },
      })

      expect(operation.state).toBe('succeeded')
    })
  })

  it('refuses to call a post-contact failure a clean failure', async () => {
    await arranged(async (db) => {
      const claim = await claimedOperation(db, { contacted: true })

      // The outcome of a paid call that broke after contact is unknown, so it must reconcile
      // rather than settle as a retryable failure that could be re-driven and charged twice.
      await expect(settle(db, claim, 'failed')).rejects.toMatchObject({ code: '23514' })
    })
  })

  it('refuses to reopen a post-contact operation', async () => {
    await arranged(async (db) => {
      const claim = await claimedOperation(db, { contacted: true })

      await expect(settle(db, claim, 'pending')).rejects.toMatchObject({ code: '23514' })
    })
  })

  it('accepts the indeterminate outcome a post-contact failure must take', async () => {
    await arranged(async (db) => {
      const claim = await claimedOperation(db, { contacted: true })

      const operation = await settle(db, claim, 'indeterminate')

      expect(operation.state).toBe('indeterminate')
    })
  })

  it('hands a post-contact operation to reconciliation once it has a provider id', async () => {
    await arranged(async (db) => {
      const claim = await claimedOperation(db, { contacted: true })

      const operation = await settle(db, claim, 'submitted', { externalId: 'provider-job-1' })

      expect(operation).toMatchObject({ state: 'submitted', external_id: 'provider-job-1' })
    })
  })

  it('still settles an operation that never contacted a provider either way', async () => {
    await arranged(async (db) => {
      const succeeding = await claimedOperation(db, { contacted: false })
      expect((await settle(db, succeeding, 'succeeded')).state).toBe('succeeded')

      const failing = await claimedOperation(db, { contacted: false })
      expect((await settle(db, failing, 'failed')).state).toBe('failed')
    })
  })

  it('refuses a submitted operation that never began submission', async () => {
    await arranged(async (db) => {
      const claim = await claimedOperation(db, { contacted: false })

      const error = await settle(db, claim, 'submitted', { externalId: 'provider-job-1' })
        .then(() => null, (thrown: unknown) => thrown)

      expect(pgErrorCode(error)).toBe('22023')
    })
  })
})
