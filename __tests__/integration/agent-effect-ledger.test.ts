import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import { asAdmin, closePool, getPool, seedUser, seedWorkspace } from './db'

const EFFECT_STATES = [
  'pending', 'claimed', 'submitted', 'succeeded', 'failed', 'indeterminate',
  'cancel_requested', 'cancelled',
] as const

const OPERATION_CAS_TRANSITIONS = new Set([
  'claimed->pending', 'claimed->submitted', 'claimed->succeeded',
  'claimed->failed', 'claimed->indeterminate',
  'submitted->succeeded', 'submitted->failed', 'submitted->indeterminate',
  'submitted->cancel_requested',
  'indeterminate->succeeded', 'indeterminate->failed', 'indeterminate->cancel_requested',
  'cancel_requested->cancelled', 'cancel_requested->succeeded',
  'cancel_requested->failed', 'cancel_requested->indeterminate',
])

const PIPELINE_OPERATION_PLAN = [
  'prepare', 'generate-angles', 'select-angle', 'build-storyboard',
  'generate-content', 'run-compliance', 'render-carousel',
  'synthesize-audio', 'finalize',
] as const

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

async function claimOperationCommand(
  taskId: string,
  operationKey: string,
  priorOperationKeys: readonly string[] = [],
) {
  return serviceConnection(async (db) => {
    const { rows } = await db.query<{ value: Record<string, unknown> }>(
      `SELECT public.claim_agent_effect_operation_command(
         $1, 'pipeline-call', 'generate_full_pipeline', 1, $2, $3,
         $4, $5, $6::text[], $7::text[], 120, NULL, 1
       ) AS value`,
      [
        taskId,
        'c'.repeat(64),
        `pipeline-${taskId}`,
        `agent-effect-executor:${taskId}:pipeline-call`,
        operationKey,
        PIPELINE_OPERATION_PLAN,
        priorOperationKeys,
      ],
    )
    return rows[0].value as {
      claim_outcome: string
      effect: Record<string, unknown>
      operation: Record<string, unknown>
    }
  })
}

/**
 * Await a query that is deliberately BLOCKED on another connection's row lock.
 *
 * The handler has to be attached the moment the promise exists, not at the assertion. These two
 * tests create the query, then run three more awaits — `waitUntilBlocked`, the locker's UPDATE,
 * the locker's COMMIT — before asserting on it. The query rejects the instant that COMMIT releases
 * the lock, which lands INSIDE that window: Node sees a rejected promise nobody is listening to
 * and reports an unhandled rejection, which fails the whole vitest run while every test still
 * passes. That is the `integration` job's chronic red — it failed on 7 of the last 8 runs on
 * `main`, always here, always with 426/426 green.
 *
 * Locally the window is too narrow to hit; inserting a 100ms sleep after the COMMIT reproduces it
 * exactly, which is how this was diagnosed. On CI's containerised Postgres it is wide enough on its
 * own, intermittently.
 *
 * Resolving with the error instead of rejecting keeps the assertion honest: a query that
 * unexpectedly SUCCEEDS resolves `undefined`, which no `toMatchObject` on an error code accepts.
 */
function settled(pending: Promise<unknown>): Promise<unknown> {
  return pending.then(() => undefined, (error: unknown) => error)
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
  it('observes submitted effects while cancelling but rejects every new pre-submit claim', async () => {
    const submittedTask = await seedRunningTask()
    const submitted = await claim(submittedTask, { owner: 'worker-a' })
    await serviceConnection(async (db) => {
      await db.query(
        `SELECT public.begin_agent_effect_submission($1, 'worker-a', $2)`,
        [submitted.id, submitted.claim_token],
      )
      await db.query(
        `SELECT public.transition_agent_effect(
           $1, 'claimed', 'submitted', 'worker-a', 'job-1', NULL, NULL, NULL,
           NULL, NULL, NULL, $2
         )`,
        [submitted.id, submitted.claim_token],
      )
    })
    await asAdmin((db) => db.query(
      `UPDATE agent_tasks
          SET status = 'cancelling', cancel_requested_at = now()
        WHERE id = $1`,
      [submittedTask],
    ))
    await expect(claim(submittedTask, { owner: 'observer' })).resolves.toMatchObject({
      claim_outcome: 'observe_submitted',
      state: 'submitted',
      provider_external_id: 'job-1',
    })

    const newTask = await seedRunningTask()
    await asAdmin((db) => db.query(
      `UPDATE agent_tasks
          SET status = 'cancelling', cancel_requested_at = now()
        WHERE id = $1`,
      [newTask],
    ))
    await expect(claim(newTask, { owner: 'worker-new' }))
      .rejects.toMatchObject({ code: '23514' })

    const expiredTask = await seedRunningTask()
    const expired = await claim(expiredTask, { owner: 'worker-expired' })
    await asAdmin(async (db) => {
      await db.query(
        `UPDATE agent_runtime.effects
            SET lease_expires_at = now() - interval '1 second'
          WHERE id = $1`,
        [expired.id],
      )
      await db.query(
        `UPDATE agent_tasks
            SET status = 'cancelling', cancel_requested_at = now()
          WHERE id = $1`,
        [expiredTask],
      )
    })
    await expect(claim(expiredTask, { owner: 'reclaimer' }))
      .rejects.toMatchObject({ code: '23514' })
  })

  it('runs nine sequential operation commands with token rotation and no control-plane token', async () => {
    const taskId = await seedRunningTask()
    const operations = PIPELINE_OPERATION_PLAN
    let previousParentToken: unknown
    for (let index = 0; index < operations.length; index += 1) {
      const result = await claimOperationCommand(taskId, operations[index], operations.slice(0, index))
      expect(result.claim_outcome).toBe('claimed')
      expect(result.effect.claim_token).toMatch(/^[0-9a-f-]{36}$/)
      expect(result.operation.claim_token).toMatch(/^[0-9a-f-]{36}$/)
      if (previousParentToken) expect(result.effect.claim_token).not.toBe(previousParentToken)
      previousParentToken = result.effect.claim_token

      await serviceConnection(async (db) => {
        await db.query(
          `SELECT public.begin_agent_effect_operation_submission($1, $2, $3, $4)`,
          [
            result.effect.id,
            operations[index],
            result.effect.claim_token,
            result.operation.claim_token,
          ],
        )
        await db.query(
          `SELECT public.transition_agent_effect_operation(
             $1, $2, 'claimed', 'submitted', $3, NULL, NULL, NULL, $4, $5
           )`,
          [
            result.effect.id,
            operations[index],
            `job-${index}`,
            result.effect.claim_token,
            result.operation.claim_token,
          ],
        )
        await db.query(
          `SELECT public.transition_agent_effect_operation(
             $1, $2, 'submitted', 'succeeded', NULL, $3, NULL, NULL, $4, NULL
           )`,
          [result.effect.id, operations[index], { index }, result.effect.claim_token],
        )
      })
    }

    const finalized = await serviceConnection(async (db) => {
      const { rows } = await db.query<{ value: Record<string, unknown> }>(
        `SELECT public.finalize_agent_effect_command(
           $1, $2, '{"success":true}'::jsonb
         ) AS value`,
        [
          (await claimOperationCommand(taskId, 'finalize', operations.slice(0, -1))).effect.id,
          previousParentToken,
        ],
      )
      return rows[0].value
    })
    expect(finalized).toMatchObject({ state: 'succeeded', safe_result: { success: true } })

    const replay = await claimOperationCommand(taskId, 'finalize', operations.slice(0, -1))
    expect(replay).toMatchObject({
      claim_outcome: 'replay_succeeded',
      effect: { state: 'succeeded', safe_result: { success: true } },
      operation: { state: 'succeeded', safe_result: { index: 8 } },
    })
  })

  it('cannot finalize a nine-operation parent after only prepare succeeded', async () => {
    const taskId = await seedRunningTask()
    const first = await claimOperationCommand(taskId, 'prepare')
    await serviceConnection(async (db) => {
      await db.query(
        `SELECT public.begin_agent_effect_operation_submission($1, 'prepare', $2, $3)`,
        [first.effect.id, first.effect.claim_token, first.operation.claim_token],
      )
      await db.query(
        `SELECT public.transition_agent_effect_operation(
           $1, 'prepare', 'claimed', 'submitted', 'job-prepare',
           NULL, NULL, NULL, $2, $3
         )`,
        [first.effect.id, first.effect.claim_token, first.operation.claim_token],
      )
      await db.query(
        `SELECT public.transition_agent_effect_operation(
           $1, 'prepare', 'submitted', 'succeeded', NULL,
           '{"success":true}'::jsonb, NULL, NULL, $2, NULL
         )`,
        [first.effect.id, first.effect.claim_token],
      )
    })

    await expect(serviceConnection((db) => db.query(
      `SELECT public.finalize_agent_effect_command(
         $1, $2, '{"success":true}'::jsonb
       )`,
      [first.effect.id, first.effect.claim_token],
    ))).rejects.toMatchObject({ code: '40001' })
  })

  it('returns a determinism failure when a replay changes the canonical operation plan', async () => {
    const taskId = await seedRunningTask()
    const first = await claimOperationCommand(taskId, 'prepare')
    const mismatchedPlan = [
      PIPELINE_OPERATION_PLAN[0],
      ...PIPELINE_OPERATION_PLAN.slice(1).reverse(),
    ]

    const replay = await serviceConnection(async (db) => {
      const { rows } = await db.query<{ value: Record<string, unknown> }>(
        `SELECT public.claim_agent_effect_operation_command(
           $1, 'pipeline-call', 'generate_full_pipeline', 1, $2, $3,
           $4, 'prepare', $5::text[], $6::text[], 120, NULL, 1
         ) AS value`,
        [
          taskId,
          'c'.repeat(64),
          `pipeline-${taskId}`,
          `agent-effect-executor:${taskId}:pipeline-call`,
          mismatchedPlan,
          [],
        ],
      )
      return rows[0].value
    })

    expect(replay).toMatchObject({
      claim_outcome: 'determinism_violation',
      effect_id: first.effect.id,
    })
  })

  it('rejects oversized safe results in operation and parent SQL transitions', async () => {
    const taskId = await seedRunningTask()
    const first = await claimOperationCommand(taskId, 'prepare')
    const oversized = { data: 'x'.repeat(33 * 1024) }

    await serviceConnection(async (db) => {
      await db.query(
        `SELECT public.begin_agent_effect_operation_submission($1, 'prepare', $2, $3)`,
        [first.effect.id, first.effect.claim_token, first.operation.claim_token],
      )
      await db.query(
        `SELECT public.transition_agent_effect_operation(
           $1, 'prepare', 'claimed', 'submitted', 'job-prepare',
           NULL, NULL, NULL, $2, $3
         )`,
        [first.effect.id, first.effect.claim_token, first.operation.claim_token],
      )
    })

    await expect(serviceConnection((db) => db.query(
      `SELECT public.transition_agent_effect_operation(
         $1, 'prepare', 'submitted', 'succeeded', NULL,
         $2::jsonb, NULL, NULL, $3, NULL
       )`,
      [first.effect.id, oversized, first.effect.claim_token],
    ))).rejects.toMatchObject({ code: '22023' })

    const parentTaskId = await seedRunningTask()
    const parent = await claim(parentTaskId, { owner: 'worker-parent' })
    await serviceConnection(async (db) => {
      await db.query(
        `SELECT public.begin_agent_effect_submission($1, 'worker-parent', $2)`,
        [parent.id, parent.claim_token],
      )
      await db.query(
        `SELECT public.transition_agent_effect(
           $1, 'claimed', 'submitted', 'worker-parent', 'job-parent',
           NULL, NULL, NULL, NULL, NULL, NULL, $2
         )`,
        [parent.id, parent.claim_token],
      )
    })
    await expect(serviceConnection((db) => db.query(
      `SELECT public.transition_agent_effect(
         $1, 'submitted', 'succeeded', NULL, NULL,
         $2::jsonb, NULL, NULL, NULL, NULL, NULL, NULL
       )`,
      [parent.id, oversized],
    ))).rejects.toMatchObject({ code: '22023' })
  })

  it('keeps concurrent duplicate operation commands busy without rotating parent or child tokens', async () => {
    const taskId = await seedRunningTask()
    const outcomes = await Promise.all([
      claimOperationCommand(taskId, 'prepare'),
      claimOperationCommand(taskId, 'prepare'),
    ])
    const first = outcomes.find((outcome) => outcome.claim_outcome === 'claimed')
    const duplicate = outcomes.find((outcome) => outcome.claim_outcome === 'observe_claimed')
    expect(first).toBeDefined()
    expect(duplicate).toBeDefined()
    expect(duplicate).toMatchObject({
      claim_outcome: 'observe_claimed',
      effect: { id: first?.effect.id },
      operation: { id: first?.operation.id },
    })
    expect(duplicate?.effect.claim_token).toBeUndefined()
    expect(duplicate?.operation.claim_token).toBeUndefined()
  })

  it('fences stale parent and child tokens after a sequential handoff', async () => {
    const taskId = await seedRunningTask()
    const first = await claimOperationCommand(taskId, 'prepare')
    await serviceConnection(async (db) => {
      await db.query(
        `SELECT public.begin_agent_effect_operation_submission($1, 'prepare', $2, $3)`,
        [first.effect.id, first.effect.claim_token, first.operation.claim_token],
      )
      await db.query(
        `SELECT public.transition_agent_effect_operation(
           $1, 'prepare', 'claimed', 'submitted', 'job-prepare',
           NULL, NULL, NULL, $2, $3
         )`,
        [first.effect.id, first.effect.claim_token, first.operation.claim_token],
      )
      await db.query(
        `SELECT public.transition_agent_effect_operation(
           $1, 'prepare', 'submitted', 'succeeded', NULL,
           '{"done":true}'::jsonb, NULL, NULL, $2, NULL
         )`,
        [first.effect.id, first.effect.claim_token],
      )
    })
    const second = await claimOperationCommand(taskId, 'generate-angles', ['prepare'])
    expect(second.effect.claim_token).not.toBe(first.effect.claim_token)
    await expect(serviceConnection((db) => db.query(
      `SELECT public.begin_agent_effect_operation_submission(
         $1, 'generate-angles', $2, $3
       )`,
      [second.effect.id, first.effect.claim_token, second.operation.claim_token],
    ))).rejects.toMatchObject({ code: '42501' })
    await expect(serviceConnection((db) => db.query(
      `SELECT public.begin_agent_effect_operation_submission(
         $1, 'generate-angles', $2, $3
       )`,
      [second.effect.id, second.effect.claim_token, first.operation.claim_token],
    ))).rejects.toMatchObject({ code: '42501' })
  })

  it('does not hand off a new child after cancellation of a partially completed parent', async () => {
    const taskId = await seedRunningTask()
    const first = await claimOperationCommand(taskId, 'prepare')
    await serviceConnection(async (db) => {
      await db.query(
        `SELECT public.begin_agent_effect_operation_submission($1, 'prepare', $2, $3)`,
        [first.effect.id, first.effect.claim_token, first.operation.claim_token],
      )
      await db.query(
        `SELECT public.transition_agent_effect_operation(
           $1, 'prepare', 'claimed', 'submitted', 'job-prepare',
           NULL, NULL, NULL, $2, $3
         )`,
        [first.effect.id, first.effect.claim_token, first.operation.claim_token],
      )
      await db.query(
        `SELECT public.transition_agent_effect_operation(
           $1, 'prepare', 'submitted', 'succeeded', NULL,
           '{"done":true}'::jsonb, NULL, NULL, $2, NULL
         )`,
        [first.effect.id, first.effect.claim_token],
      )
    })
    await asAdmin((db) => db.query(
      `UPDATE agent_tasks
          SET status = 'cancelling', cancel_requested_at = now()
        WHERE id = $1`,
      [taskId],
    ))
    await expect(claimOperationCommand(taskId, 'generate-angles', ['prepare']))
      .rejects.toMatchObject({ code: '23514' })
  })

  it('does not claim or begin a new operation after Stop wins the task lock race', async () => {
    const taskId = await seedRunningTask()
    const locker = await getPool().connect()
    const caller = await getPool().connect()
    try {
      await locker.query('BEGIN')
      await locker.query('SET LOCAL ROLE service_role')
      await locker.query(`SELECT id FROM agent_tasks WHERE id = $1 FOR UPDATE`, [taskId])
      await caller.query('SET ROLE service_role')
      const pending = settled(caller.query(
        `SELECT public.claim_agent_effect_operation_command(
           $1, 'pipeline-call', 'generate_full_pipeline', 1, $2, $3, $4,
           'prepare', $5::text[], '{}'::text[], 120, NULL, 1
         )`,
        [
          taskId,
          'c'.repeat(64),
          `pipeline-${taskId}`,
          `agent-effect-executor:${taskId}:pipeline-call`,
          PIPELINE_OPERATION_PLAN,
        ],
      ))
      const callerPid = (caller as PoolClient & { processID: number }).processID
      await waitUntilBlocked(callerPid)
      await locker.query(
        `UPDATE agent_tasks
            SET status = 'cancelling', cancel_requested_at = now()
          WHERE id = $1`,
        [taskId],
      )
      await locker.query('COMMIT')
      await expect(pending).resolves.toMatchObject({ code: '23514' })
    } finally {
      await locker.query('ROLLBACK').catch(() => {})
      await caller.query('RESET ROLE').catch(() => {})
      locker.release()
      caller.release()
    }
  })

  it('does not begin provider contact after Stop wins the begin lock race', async () => {
    const taskId = await seedRunningTask()
    const claimedCommand = await claimOperationCommand(taskId, 'prepare')
    const locker = await getPool().connect()
    const caller = await getPool().connect()
    try {
      await locker.query('BEGIN')
      await locker.query('SET LOCAL ROLE service_role')
      await locker.query(`SELECT id FROM agent_tasks WHERE id = $1 FOR UPDATE`, [taskId])
      await caller.query('SET ROLE service_role')
      const pending = settled(caller.query(
        `SELECT public.begin_agent_effect_operation_submission($1, 'prepare', $2, $3)`,
        [
          claimedCommand.effect.id,
          claimedCommand.effect.claim_token,
          claimedCommand.operation.claim_token,
        ],
      ))
      const callerPid = (caller as PoolClient & { processID: number }).processID
      await waitUntilBlocked(callerPid)
      await locker.query(
        `UPDATE agent_tasks
            SET status = 'cancelling', cancel_requested_at = now()
          WHERE id = $1`,
        [taskId],
      )
      await locker.query('COMMIT')
      await expect(pending).resolves.toMatchObject({ code: '23514' })
      const { rows } = await asAdmin((db) => db.query<{ submission_started_at: Date | null }>(
        `SELECT submission_started_at
           FROM agent_runtime.effect_operations
          WHERE id = $1`,
        [claimedCommand.operation.id],
      ))
      expect(rows[0].submission_started_at).toBeNull()
    } finally {
      await locker.query('ROLLBACK').catch(() => {})
      await caller.query('RESET ROLE').catch(() => {})
      locker.release()
      caller.release()
    }
  })

  it('also fences the parent submission boundary after cancellation', async () => {
    const taskId = await seedRunningTask()
    const effect = await claim(taskId, { owner: 'worker-parent' })
    await asAdmin((db) => db.query(
      `UPDATE agent_tasks
          SET status = 'cancelling', cancel_requested_at = now()
        WHERE id = $1`,
      [taskId],
    ))
    await expect(serviceConnection((db) => db.query(
      `SELECT public.begin_agent_effect_submission($1, 'worker-parent', $2)`,
      [effect.id, effect.claim_token],
    ))).rejects.toMatchObject({ code: '23514' })
    const { rows } = await asAdmin((db) => db.query<{ submission_started_at: Date | null }>(
      `SELECT submission_started_at FROM agent_runtime.effects WHERE id = $1`,
      [effect.id],
    ))
    expect(rows[0].submission_started_at).toBeNull()
  })

  it('marks expired post-contact operation commands indeterminate instead of reclaiming', async () => {
    const taskId = await seedRunningTask()
    const first = await claimOperationCommand(taskId, 'prepare')
    await serviceConnection((db) => db.query(
      `SELECT public.begin_agent_effect_operation_submission($1, 'prepare', $2, $3)`,
      [first.effect.id, first.effect.claim_token, first.operation.claim_token],
    ))
    await asAdmin((db) => db.query(
      `UPDATE agent_runtime.effect_operations
          SET lease_expires_at = now() - interval '1 second'
        WHERE id = $1`,
      [first.operation.id],
    ))
    const replay = await claimOperationCommand(taskId, 'prepare')
    expect(replay).toMatchObject({
      claim_outcome: 'terminal_failure',
      operation: { state: 'indeterminate' },
    })
  })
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

    // claimed → succeeded is legal post-ENG-193 (an observed success is known). The
    // empty-provider-id rule above is the property this test owns; post-contact success
    // coverage lives in agent-effect-operations.test.ts.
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
