import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import { asAdmin, closePool, getPool, seedUser, seedWorkspace } from './db'

const EFFECT_STATES = [
  'pending', 'claimed', 'submitted', 'succeeded', 'failed', 'indeterminate',
  'cancel_requested', 'cancelled',
] as const

const OPERATION_CAS_TRANSITIONS = new Set([
  'claimed->pending', 'claimed->submitted', 'claimed->failed', 'claimed->indeterminate',
  'submitted->succeeded', 'submitted->failed', 'submitted->indeterminate',
  'submitted->cancel_requested',
  'indeterminate->succeeded', 'indeterminate->failed', 'indeterminate->cancel_requested',
  'cancel_requested->cancelled', 'cancel_requested->succeeded',
  'cancel_requested->failed', 'cancel_requested->indeterminate',
])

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

async function claimOperation(effectId: unknown, parentClaimToken: unknown, key = 'provider-submit') {
  return serviceConnection(async (db) => {
    const { rows } = await db.query<{ value: Record<string, unknown> }>(
      `SELECT public.claim_agent_effect_operation($1, $2, $3, 120) AS value`,
      [effectId, key, parentClaimToken],
    )
    return rows[0].value
  })
}

async function waitUntilBlocked(processId: number): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const blocked = await asAdmin(async (db) => {
      const { rows } = await db.query<{ blocked: boolean }>(
        `SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked`,
        [processId],
      )
      return rows[0].blocked
    })
    if (blocked) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`database process ${processId} did not reach the expected lock wait`)
}

afterAll(closePool)

describe('production effect ledger RPCs', () => {
  it('lets exactly one concurrent claimant acquire the lease, even with the same owner', async () => {
    const taskId = await seedRunningTask()
    const outcomes = await Promise.all([
      claim(taskId, { owner: 'shared-worker' }),
      claim(taskId, { owner: 'shared-worker' }),
    ])

    expect(outcomes.map((row) => row.claim_outcome).sort()).toEqual(['claimed', 'observe_claimed'])
    expect(new Set(outcomes.map((row) => row.id))).toHaveLength(1)
    expect(outcomes.every((row) => row.private_args === undefined)).toBe(true)
    const acquired = outcomes.find((row) => row.claim_outcome === 'claimed')
    const observed = outcomes.find((row) => row.claim_outcome === 'observe_claimed')
    expect(acquired?.claim_token).toMatch(/^[0-9a-f-]{36}$/)
    expect(observed?.claim_token).toBeUndefined()
  })

  it.each(['begin', 'transition'] as const)(
    'keeps claim/replay and parent %s on one task-to-effect lock order',
    async (operation) => {
      const taskId = await seedRunningTask()
      const effect = await claim(taskId, { owner: 'worker-a' })
      const taskLocker = await getPool().connect()
      const effectCaller = await getPool().connect()
      let taskTransactionOpen = false
      let competingCall: Promise<{ error?: unknown }> | undefined
      try {
        await taskLocker.query('BEGIN')
        taskTransactionOpen = true
        await taskLocker.query(`SET LOCAL deadlock_timeout = '100ms'`)
        await taskLocker.query('SET LOCAL ROLE service_role')
        await taskLocker.query(`SELECT id FROM agent_tasks WHERE id = $1 FOR UPDATE`, [taskId])

        await effectCaller.query(`SET deadlock_timeout = '100ms'`)
        await effectCaller.query('SET ROLE service_role')
        const call = operation === 'begin'
          ? effectCaller.query(
              `SELECT public.begin_agent_effect_submission($1, 'worker-a', $2)`,
              [effect.id, effect.claim_token],
            )
          : effectCaller.query(
              `SELECT public.transition_agent_effect(
                 $1, 'claimed', 'indeterminate', 'worker-a', NULL, NULL,
                 '{"code":"TEST_RECONCILE"}'::jsonb, NULL, NULL, NULL, NULL, $2
               )`,
              [effect.id, effect.claim_token],
            )
        competingCall = call.then(() => ({}), (error: unknown) => ({ error }))

        const effectCallerPid = (effectCaller as PoolClient & { processID: number }).processID
        await waitUntilBlocked(effectCallerPid)

        const { rows } = await taskLocker.query<{ value: Record<string, unknown> }>(
          `SELECT public.claim_agent_effect(
             $1, 'call-1', 'research_topic', 1, $2, $3, 'replay-worker'
           ) AS value`,
          [taskId, 'a'.repeat(64), `provider-${taskId}`],
        )
        expect(rows[0].value.claim_outcome).toBe('observe_claimed')
        await taskLocker.query('COMMIT')
        taskTransactionOpen = false

        const outcome = await competingCall
        if (outcome.error) throw outcome.error
      } finally {
        if (taskTransactionOpen) await taskLocker.query('ROLLBACK').catch(() => {})
        await competingCall?.catch(() => {})
        await effectCaller.query('RESET ROLE').catch(() => {})
        await effectCaller.query('RESET deadlock_timeout').catch(() => {})
        taskLocker.release()
        effectCaller.release()
      }
    },
  )

  it('rotates the parent claim token on safe reclaim and fences the stale claimant', async () => {
    const taskId = await seedRunningTask()
    const first = await claim(taskId, { owner: 'same-worker' })
    await asAdmin((db) => db.query(
      `UPDATE agent_runtime.effects SET lease_expires_at = now() - interval '1 second' WHERE id = $1`,
      [first.id],
    ))
    const reclaimed = await claim(taskId, { owner: 'same-worker' })
    expect(reclaimed.claim_token).not.toBe(first.claim_token)

    await expect(serviceConnection((db) => db.query(
      `SELECT public.begin_agent_effect_submission($1, 'same-worker', $2)`,
      [first.id, first.claim_token],
    ))).rejects.toMatchObject({ code: '42501' })

    await serviceConnection((db) => db.query(
      `SELECT public.begin_agent_effect_submission($1, 'same-worker', $2)`,
      [first.id, reclaimed.claim_token],
    ))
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

  it('escalates an expired post-contact parent claim instead of reclaiming it', async () => {
    const taskId = await seedRunningTask()
    const first = await claim(taskId, { owner: 'worker-a' })
    await serviceConnection((db) => db.query(
      `SELECT public.begin_agent_effect_submission($1, 'worker-a', $2)`,
      [first.id, first.claim_token],
    ))
    await asAdmin((db) => db.query(
      `UPDATE agent_runtime.effects SET lease_expires_at = now() - interval '1 second' WHERE id = $1`,
      [first.id],
    ))

    const replay = await claim(taskId, { owner: 'worker-b' })
    expect(replay).toMatchObject({
      id: first.id,
      state: 'indeterminate',
      claim_outcome: 'terminal_failure',
      claim_attempts: 1,
    })
    expect(replay.claim_token).toBeUndefined()
  })

  it('keeps determinism mismatch identity stable across lifecycle errors', async () => {
    const taskId = await seedRunningTask()
    const first = await claim(taskId, { owner: 'worker-a' })
    const mismatch = await claim(taskId, {
      owner: 'worker-b', hash: 'b'.repeat(64), version: 2, key: `changed-${taskId}`,
    })
    const lifecycleErrorId = crypto.randomUUID()
    await serviceConnection((db) => db.query(
      `SELECT public.transition_agent_effect(
         $1, 'claimed', 'failed', 'worker-a', NULL, NULL, '{"code":"PRE_SUBMIT"}'::jsonb,
         $2, NULL, NULL, NULL, $3
       )`,
      [first.id, lifecycleErrorId, first.claim_token],
    ))
    const replay = await claim(taskId, {
      owner: 'worker-c', hash: 'b'.repeat(64), version: 2, key: `changed-${taskId}`,
    })

    expect(mismatch.error_id).toMatch(/^[0-9a-f-]{36}$/)
    expect(replay).toEqual(mismatch)
    await asAdmin(async (db) => {
      const { rows } = await db.query<{ determinism_error_id: string; error_id: string }>(
        `SELECT determinism_error_id, error_id FROM agent_runtime.effects WHERE id = $1`,
        [first.id],
      )
      expect(rows[0]).toEqual({
        determinism_error_id: mismatch.error_id,
        error_id: lifecycleErrorId,
      })
    })
  })

  it('reclaims a pre-contact child only under current parent authority', async () => {
    const taskId = await seedRunningTask()
    const effect = await claim(taskId, { owner: 'worker-a' })
    const first = await claimOperation(effect.id, effect.claim_token)
    const activeReplay = await claimOperation(effect.id, effect.claim_token)
    expect(first.claim_outcome).toBe('claimed')
    expect(activeReplay.claim_outcome).toBe('observe_claimed')

    await asAdmin((db) => db.query(
      `UPDATE agent_runtime.effect_operations SET lease_expires_at = now() - interval '1 second' WHERE id = $1`,
      [first.id],
    ))
    const reclaimed = await claimOperation(effect.id, effect.claim_token)
    expect(reclaimed).toMatchObject({ id: first.id, claim_outcome: 'claimed', claim_attempts: 2 })
    expect(reclaimed.claim_token).not.toBe(first.claim_token)

    await expect(serviceConnection((db) => db.query(
      `SELECT public.begin_agent_effect_operation_submission($1, 'provider-submit', $2, $3)`,
      [effect.id, effect.claim_token, first.claim_token],
    ))).rejects.toMatchObject({ code: '42501' })
  })

  it('escalates an expired post-contact child instead of reclaiming it', async () => {
    const taskId = await seedRunningTask()
    const effect = await claim(taskId, { owner: 'worker-a' })
    const operation = await claimOperation(effect.id, effect.claim_token)
    await serviceConnection((db) => db.query(
      `SELECT public.begin_agent_effect_operation_submission($1, 'provider-submit', $2, $3)`,
      [effect.id, effect.claim_token, operation.claim_token],
    ))
    await asAdmin((db) => db.query(
      `UPDATE agent_runtime.effect_operations SET lease_expires_at = now() - interval '1 second' WHERE id = $1`,
      [operation.id],
    ))

    const replay = await claimOperation(effect.id, effect.claim_token)
    expect(replay).toMatchObject({
      id: operation.id,
      state: 'indeterminate',
      claim_outcome: 'terminal_failure',
      claim_attempts: 1,
    })
    expect(replay.claim_token).toBeUndefined()
  })

  it('rejects stale parent authority for child acquisition and settlement', async () => {
    const taskId = await seedRunningTask()
    const firstParent = await claim(taskId, { owner: 'worker-a' })
    const child = await claimOperation(firstParent.id, firstParent.claim_token)
    await asAdmin((db) => db.query(
      `UPDATE agent_runtime.effects SET lease_expires_at = now() - interval '1 second' WHERE id = $1`,
      [firstParent.id],
    ))
    const currentParent = await claim(taskId, { owner: 'worker-b' })

    await expect(claimOperation(firstParent.id, firstParent.claim_token, 'second-child'))
      .rejects.toMatchObject({ code: '42501' })
    await expect(serviceConnection((db) => db.query(
      `SELECT public.begin_agent_effect_operation_submission($1, 'provider-submit', $2, $3)`,
      [firstParent.id, firstParent.claim_token, child.claim_token],
    ))).rejects.toMatchObject({ code: '42501' })

    await serviceConnection((db) => db.query(
      `SELECT public.begin_agent_effect_operation_submission($1, 'provider-submit', $2, $3)`,
      [firstParent.id, currentParent.claim_token, child.claim_token],
    ))
  })

  it('rejects child submission after its parent becomes terminal', async () => {
    const taskId = await seedRunningTask()
    const effect = await claim(taskId, { owner: 'worker-a' })
    const operation = await claimOperation(effect.id, effect.claim_token)
    await serviceConnection((db) => db.query(
      `SELECT public.transition_agent_effect(
         $1, 'claimed', 'failed', 'worker-a', NULL, NULL, '{"code":"PRE_SUBMIT"}'::jsonb,
         NULL, NULL, NULL, NULL, $2
       )`,
      [effect.id, effect.claim_token],
    ))

    await expect(serviceConnection((db) => db.query(
      `SELECT public.begin_agent_effect_operation_submission($1, 'provider-submit', $2, $3)`,
      [effect.id, effect.claim_token, operation.claim_token],
    ))).rejects.toMatchObject({ code: '42501' })
  })

  it('requires a non-empty provider id for claimed-to-submitted child transitions', async () => {
    const taskId = await seedRunningTask()
    const effect = await claim(taskId, { owner: 'worker-a' })
    const operation = await claimOperation(effect.id, effect.claim_token)
    await serviceConnection((db) => db.query(
      `SELECT public.begin_agent_effect_operation_submission($1, 'provider-submit', $2, $3)`,
      [effect.id, effect.claim_token, operation.claim_token],
    ))

    await expect(serviceConnection((db) => db.query(
      `SELECT public.transition_agent_effect_operation(
         $1, 'provider-submit', 'claimed', 'submitted', NULL, NULL, NULL, NULL, $2, $3
       )`,
      [effect.id, effect.claim_token, operation.claim_token],
    ))).rejects.toMatchObject({ code: '22023' })
  })

  it('rejects child external-id replacement and preserves the submitted provider identity', async () => {
    const taskId = await seedRunningTask()
    const effect = await claim(taskId, { owner: 'worker-a' })
    const operation = await claimOperation(effect.id, effect.claim_token)
    await serviceConnection(async (db) => {
      await db.query(
        `SELECT public.begin_agent_effect_operation_submission($1, 'provider-submit', $2, $3)`,
        [effect.id, effect.claim_token, operation.claim_token],
      )
      await db.query(
        `SELECT public.transition_agent_effect_operation(
           $1, 'provider-submit', 'claimed', 'submitted', 'job-original',
           NULL, NULL, NULL, $2, $3
         )`,
        [effect.id, effect.claim_token, operation.claim_token],
      )
      await expect(db.query(
        `SELECT public.transition_agent_effect_operation(
           $1, 'provider-submit', 'submitted', 'succeeded', 'job-replacement',
           NULL, NULL, NULL, $2, NULL
         )`,
        [effect.id, effect.claim_token],
      )).rejects.toMatchObject({ code: '23514' })
      await db.query(
        `SELECT public.transition_agent_effect_operation(
           $1, 'provider-submit', 'submitted', 'succeeded', NULL,
           '{"done":true}'::jsonb, NULL, NULL, $2, NULL
         )`,
        [effect.id, effect.claim_token],
      )
    })

    await asAdmin(async (db) => {
      const { rows } = await db.query<{ state: string; external_id: string }>(
        `SELECT state, external_id FROM agent_runtime.effect_operations WHERE id = $1`,
        [operation.id],
      )
      expect(rows[0]).toEqual({ state: 'succeeded', external_id: 'job-original' })
    })
  })

  it('enforces exact operation transition parity with the TypeScript CAS matrix', async () => {
    const taskId = await seedRunningTask()
    const effect = await claim(taskId, { owner: 'worker-a' })

    for (const from of EFFECT_STATES) {
      for (const to of EFFECT_STATES) {
        const operationKey = `${from}-${to}`
        const operationToken = from === 'claimed' ? crypto.randomUUID() : null
        await asAdmin((db) => db.query(
          `INSERT INTO agent_runtime.effect_operations(
             effect_id, operation_key, state, claim_token, claim_attempts,
             submission_started_at, lease_expires_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            effect.id,
            operationKey,
            from,
            operationToken,
            from === 'claimed' ? 1 : 0,
            from === 'claimed' && to === 'submitted' ? new Date() : null,
            from === 'claimed' ? new Date(Date.now() + 60_000) : null,
          ],
        ))
        const transition = serviceConnection((db) => db.query(
          `SELECT public.transition_agent_effect_operation(
             $1, $2, $3, $4, $5, NULL, NULL, NULL, $6, $7
           )`,
          [
            effect.id,
            operationKey,
            from,
            to,
            to === 'submitted' ? 'job-1' : null,
            effect.claim_token,
            operationToken,
          ],
        ))
        if (OPERATION_CAS_TRANSITIONS.has(`${from}->${to}`)) {
          await expect(transition).resolves.toBeDefined()
        } else {
          await expect(transition).rejects.toMatchObject({ code: '23514' })
        }
      }
    }
  })

  it('does not let the transition RPC create missing operations', async () => {
    const taskId = await seedRunningTask()
    const effect = await claim(taskId, { owner: 'worker-a' })
    await expect(serviceConnection((db) => db.query(
      `SELECT public.transition_agent_effect_operation(
         $1, 'missing', NULL, 'claimed', NULL, NULL, NULL, 120, $2, NULL
       )`,
      [effect.id, effect.claim_token],
    ))).rejects.toMatchObject({ code: 'P0002' })
  })

  it('records late success after a cancellation request without erasing the provider id', async () => {
    const taskId = await seedRunningTask()
    const effect = await claim(taskId, { owner: 'worker-a' })
    const succeeded = await serviceConnection(async (db) => {
      await db.query(
        `SELECT public.begin_agent_effect_submission($1, 'worker-a', $2)`,
        [effect.id, effect.claim_token],
      )
      await db.query(
        `SELECT public.transition_agent_effect(
           $1, 'claimed', 'submitted', 'worker-a', 'job-1', NULL, NULL, NULL,
           NULL, NULL, NULL, $2
         )`,
        [effect.id, effect.claim_token],
      )
      await db.query(`SELECT public.transition_agent_effect($1, 'submitted', 'cancel_requested')`, [effect.id])
      const { rows } = await db.query<{ value: Record<string, unknown> }>(
        `SELECT public.transition_agent_effect(
           $1, 'cancel_requested', 'succeeded', NULL, NULL, '{"done":true}'::jsonb
         ) AS value`,
        [effect.id],
      )
      return rows[0].value
    })

    expect(succeeded).toMatchObject({
      state: 'succeeded', provider_external_id: 'job-1', safe_result: { done: true },
    })
  })
})
