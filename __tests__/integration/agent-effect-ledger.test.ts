import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import { asAdmin, closePool, getPool, seedUser, seedWorkspace } from './db'

async function serviceConnection<T>(fn: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await getPool().connect()
  try {
    await db.query('SET ROLE service_role')
    return await fn(db)
  } finally {
    await db.query('RESET ROLE').catch(() => {})
    db.release()
  }
}

async function seedRunningTask(): Promise<string> {
  return asAdmin(async (db) => {
    const actor = await seedUser(db, { isStaff: true })
    const workspace = await seedWorkspace(db, actor)
    const { rows: conversation } = await db.query<{ id: string }>(
      `INSERT INTO agent_conversations (workspace_id, started_by) VALUES ($1, $2) RETURNING id`,
      [workspace, actor],
    )
    const { rows: task } = await db.query<{ id: string }>(
      `INSERT INTO agent_tasks
        (workspace_id, triggered_by, trigger_type, conversation_id, status, task_type,
         runtime, runtime_version)
       VALUES ($1, $2, 'chat', $3, 'running', 'agent_turn', 'workflow-agent-v1', 1)
       RETURNING id`,
      [workspace, actor, conversation[0].id],
    )
    return task[0].id
  })
}

async function claim(
  taskId: string,
  input: { owner: string; hash?: string; version?: number; key?: string },
) {
  return serviceConnection(async (db) => {
    const { rows } = await db.query<{ value: Record<string, unknown> }>(
      `SELECT public.claim_agent_effect($1, 'call-1', 'research_topic', $2, $3, $4, $5) AS value`,
      [
        taskId,
        input.version ?? 1,
        input.hash ?? 'a'.repeat(64),
        input.key ?? `provider-${taskId}`,
        input.owner,
      ],
    )
    return rows[0].value
  })
}

afterAll(closePool)

describe('production effect ledger RPCs', () => {
  it('lets exactly one concurrent claimant acquire the lease, even with the same owner', async () => {
    const taskId = await seedRunningTask()

    const outcomes = await Promise.all([
      claim(taskId, { owner: 'shared-worker' }),
      claim(taskId, { owner: 'shared-worker' }),
    ])

    expect(outcomes.map((row) => row.claim_outcome).sort()).toEqual([
      'claimed',
      'observe_claimed',
    ])
    expect(new Set(outcomes.map((row) => row.id))).toHaveLength(1)
    expect(outcomes.every((row) => row.private_args === undefined)).toBe(true)
    const acquired = outcomes.find((row) => row.claim_outcome === 'claimed')
    const observed = outcomes.find((row) => row.claim_outcome === 'observe_claimed')
    expect(acquired?.claim_token).toMatch(/^[0-9a-f-]{36}$/)
    expect(observed?.claim_token).toBeUndefined()
  })

  it('rotates the parent claim token on reclaim and fences the stale claimant', async () => {
    const taskId = await seedRunningTask()
    const first = await claim(taskId, { owner: 'same-worker' })
    await asAdmin((db) => db.query(
      `UPDATE agent_runtime.effects SET lease_expires_at = now() - interval '1 second'
        WHERE id = $1`,
      [first.id],
    ))
    const reclaimed = await claim(taskId, { owner: 'same-worker' })
    expect(reclaimed.claim_token).not.toBe(first.claim_token)

    await expect(serviceConnection((db) => db.query(
      `SELECT public.transition_agent_effect(
         $1, 'claimed', 'submitted', 'same-worker', 'job-stale', NULL, NULL, NULL,
         NULL, NULL, NULL, $2
       )`,
      [first.id, first.claim_token],
    ))).rejects.toMatchObject({ code: '42501' })

    const winner = await serviceConnection(async (db) => {
      const { rows } = await db.query<{ value: Record<string, unknown> }>(
        `SELECT public.transition_agent_effect(
           $1, 'claimed', 'submitted', 'same-worker', 'job-current', NULL, NULL, NULL,
           NULL, NULL, NULL, $2
         ) AS value`,
        [first.id, reclaimed.claim_token],
      )
      return rows[0].value
    })
    expect(winner).toMatchObject({ state: 'submitted', provider_external_id: 'job-current' })
    expect(winner.claim_token).toBeUndefined()
  })

  it('returns one stable persisted error identity for deterministic-argument mismatches', async () => {
    const taskId = await seedRunningTask()
    const first = await claim(taskId, { owner: 'worker-a' })
    const mismatch = await claim(taskId, {
      owner: 'worker-b',
      hash: 'b'.repeat(64),
      version: 2,
      key: `changed-${taskId}`,
    })
    const replay = await claim(taskId, {
      owner: 'worker-c',
      hash: 'b'.repeat(64),
      version: 2,
      key: `changed-${taskId}`,
    })

    expect(mismatch).toMatchObject({
      kind: 'determinism_violation',
      effect_id: first.id,
    })
    expect(mismatch.error_id).toMatch(/^[0-9a-f-]{36}$/)
    expect(replay).toEqual(mismatch)

    await asAdmin(async (db) => {
      const { rows } = await db.query<{ error_id: string }>(
        `SELECT error_id FROM agent_runtime.effects WHERE id = $1`,
        [first.id],
      )
      expect(rows[0].error_id).toBe(mismatch.error_id)
    })
  })

  it('atomically observes an active operation and reclaims it only after lease expiry', async () => {
    const taskId = await seedRunningTask()
    const effect = await claim(taskId, { owner: 'worker-a' })

    const first = await serviceConnection(async (db) => {
      const { rows } = await db.query<{ value: Record<string, unknown> }>(
        `SELECT public.claim_agent_effect_operation($1, 'provider-submit', 120) AS value`,
        [effect.id],
      )
      return rows[0].value
    })
    const activeReplay = await serviceConnection(async (db) => {
      const { rows } = await db.query<{ value: Record<string, unknown> }>(
        `SELECT public.claim_agent_effect_operation($1, 'provider-submit', 120) AS value`,
        [effect.id],
      )
      return rows[0].value
    })

    expect(first.claim_outcome).toBe('claimed')
    expect(activeReplay.claim_outcome).toBe('observe_claimed')

    await asAdmin((db) => db.query(
      `UPDATE agent_runtime.effect_operations SET lease_expires_at = now() - interval '1 second'
        WHERE id = $1`,
      [first.id],
    ))
    const reclaimed = await serviceConnection(async (db) => {
      const { rows } = await db.query<{ value: Record<string, unknown> }>(
        `SELECT public.claim_agent_effect_operation($1, 'provider-submit', 120) AS value`,
        [effect.id],
      )
      return rows[0].value
    })
    expect(reclaimed).toMatchObject({
      id: first.id,
      claim_outcome: 'claimed',
      claim_attempts: 2,
    })
    expect(reclaimed.claim_token).not.toBe(first.claim_token)
    expect(activeReplay.claim_token).toBeUndefined()

    await expect(serviceConnection((db) => db.query(
      `SELECT public.transition_agent_effect_operation(
         $1, 'provider-submit', 'claimed', 'submitted', 'job-stale', NULL, NULL, NULL,
         $2
       )`,
      [effect.id, first.claim_token],
    ))).rejects.toMatchObject({ code: '42501' })

    const winner = await serviceConnection(async (db) => {
      const { rows } = await db.query<{ value: Record<string, unknown> }>(
        `SELECT public.transition_agent_effect_operation(
           $1, 'provider-submit', 'claimed', 'submitted', 'job-current', NULL, NULL, NULL,
           $2
         ) AS value`,
        [effect.id, reclaimed.claim_token],
      )
      return rows[0].value
    })
    expect(winner).toMatchObject({ state: 'submitted', external_id: 'job-current' })
    expect(winner.claim_token).toBeUndefined()
  })

  it('does not reclaim an expired child checkpoint after its parent is terminal', async () => {
    const taskId = await seedRunningTask()
    const effect = await claim(taskId, { owner: 'worker-a' })
    const operation = await serviceConnection(async (db) => {
      const { rows } = await db.query<{ value: Record<string, unknown> }>(
        `SELECT public.claim_agent_effect_operation($1, 'provider-submit', 120) AS value`,
        [effect.id],
      )
      return rows[0].value
    })
    await asAdmin((db) => db.query(
      `UPDATE agent_runtime.effect_operations SET lease_expires_at = now() - interval '1 second'
        WHERE id = $1`,
      [operation.id],
    ))
    await serviceConnection((db) => db.query(
      `SELECT public.transition_agent_effect(
         $1, 'claimed', 'failed', 'worker-a', NULL, NULL, '{"code":"PRE_SUBMIT"}'::jsonb,
         NULL, NULL, NULL, NULL, $2
       )`,
      [effect.id, effect.claim_token],
    ))

    const observed = await serviceConnection(async (db) => {
      const { rows } = await db.query<{ value: Record<string, unknown> }>(
        `SELECT public.claim_agent_effect_operation($1, 'provider-submit', 120) AS value`,
        [effect.id],
      )
      return rows[0].value
    })
    expect(observed).toMatchObject({
      id: operation.id,
      claim_outcome: 'terminal_failure',
      claim_attempts: 1,
    })
    expect(observed.claim_token).toBeUndefined()
  })

  it('escalates ambiguous provider acceptance directly from claimed and never resubmits it', async () => {
    const taskId = await seedRunningTask()
    const effect = await claim(taskId, { owner: 'worker-a' })

    const indeterminate = await serviceConnection(async (db) => {
      const { rows } = await db.query<{ value: Record<string, unknown> }>(
        `SELECT public.transition_agent_effect(
           $1, 'claimed', 'indeterminate', 'worker-a', NULL, NULL,
           '{"code":"PROVIDER_ACCEPTANCE_UNKNOWN"}'::jsonb, $2,
           NULL, NULL, NULL, $3
         ) AS value`,
        [effect.id, crypto.randomUUID(), effect.claim_token],
      )
      return rows[0].value
    })
    expect(indeterminate.state).toBe('indeterminate')

    await expect(serviceConnection((db) => db.query(
      `SELECT public.transition_agent_effect($1, 'indeterminate', 'submitted')`,
      [effect.id],
    ))).rejects.toMatchObject({ code: '23514' })
  })

  it('records late success after a cancellation request without erasing the provider id', async () => {
    const taskId = await seedRunningTask()
    const effect = await claim(taskId, { owner: 'worker-a' })

    const succeeded = await serviceConnection(async (db) => {
      await db.query(
        `SELECT public.transition_agent_effect(
           $1, 'claimed', 'submitted', 'worker-a', 'job-1', NULL, NULL, NULL,
           NULL, NULL, NULL, $2
         )`,
        [effect.id, effect.claim_token],
      )
      await db.query(
        `SELECT public.transition_agent_effect($1, 'submitted', 'cancel_requested')`,
        [effect.id],
      )
      const { rows } = await db.query<{ value: Record<string, unknown> }>(
        `SELECT public.transition_agent_effect(
           $1, 'cancel_requested', 'succeeded', NULL, NULL, '{"done":true}'::jsonb
         ) AS value`,
        [effect.id],
      )
      return rows[0].value
    })

    expect(succeeded).toMatchObject({
      state: 'succeeded',
      provider_external_id: 'job-1',
      safe_result: { done: true },
    })
  })
})
