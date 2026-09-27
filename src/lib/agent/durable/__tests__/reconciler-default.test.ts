import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  getRun: vi.fn(),
  update: vi.fn(),
  reportOpsAlert: vi.fn(async () => undefined),
}))

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('workflow/api', () => ({
  getRun: mocks.getRun,
}))
vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: mocks.reportOpsAlert,
}))

import { OBSERVE_EFFECTS_RPC, reconcileAgentTasks } from '../reconciler'

const candidate = {
  id: '11111111-1111-4111-8111-111111111111',
  workspace_id: '22222222-2222-4222-8222-222222222222',
  conversation_id: null,
  status: 'running',
  status_reason: null,
  external_run_id: 'vendor-run-1',
  reconciliation_reason: null,
  current_stage: 'agent_loop',
  wait_sequence: 0,
  cancel_requested_at: null,
  updated_at: '2026-07-24T00:00:00.000Z',
  created_at: '2026-07-24T00:00:00.000Z',
}

describe('default agent reconciler persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    const loadQuery = {
      select: vi.fn((columns: string) => {
        expect(columns).not.toContain('compute_claim_owner')
        expect(columns).not.toContain('compute_lease_expires_at')
        return loadQuery
      }),
      in: vi.fn(() => loadQuery),
      or: vi.fn(() => loadQuery),
      order: vi.fn(() => loadQuery),
      limit: vi.fn(async () => ({ data: [candidate], error: null })),
    }
    const slotQuery = {
      select: vi.fn(() => slotQuery),
      in: vi.fn(async () => ({ data: [], error: null })),
    }
    const updateQuery = {
      eq: vi.fn(async () => ({ error: null })),
    }
    mocks.update.mockReturnValue(updateQuery)
    mocks.createServiceClient.mockResolvedValue({
      from: vi.fn()
        .mockReturnValueOnce(loadQuery)
        .mockReturnValueOnce(slotQuery)
        .mockReturnValueOnce({ update: mocks.update }),
    })
    mocks.getRun.mockReturnValue({ status: Promise.resolve('failed') })
  })

  /**
   * ENG-296 — a run the Workflow store has pruned must SETTLE the task, not wedge it.
   *
   * These construct `status` as a GETTER, which is what @workflow/core actually exposes
   * (`Run.status` is `get status(): Promise<WorkflowRunStatus>`). The pre-existing test above
   * sets it to a plain resolved promise, and that difference is the entire defect: reading a
   * plain property twice is harmless, reading a getter twice mints two promises. The old code
   * read it twice — `typeof run.status === 'function' ? run.status() : run.status` — so the
   * first promise was orphaned and its rejection took down the whole serverless invocation,
   * every minute for 17 days, while the second was caught and escalated as if all was well.
   *
   * A mock with a plain property cannot reproduce that. That is why it shipped.
   */
  function pruneRunMock() {
    let accessCount = 0
    const notFound = Object.assign(
      new Error('Workflow run "vendor-run-1" not found'),
      { name: 'WorkflowRunNotFoundError' },
    )
    const run = {
      get status() {
        accessCount += 1
        return Promise.reject(notFound)
      },
    }
    return { run, accesses: () => accessCount }
  }

  it('settles a task whose workflow run no longer exists, instead of retrying it forever', async () => {
    const { run } = pruneRunMock()
    mocks.getRun.mockReturnValue(run)

    const results = await reconcileAgentTasks()

    // The batch COMPLETES — the whole point. Before, the invocation died here.
    expect(results).toHaveLength(1)
    expect(results[0].action).toBe('mirror_workflow_terminal')
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
      status: 'failed',
      last_error_code: 'workflow_run_not_found',
      finished_at: expect.any(String),
    }))
  })

  it('reads the status accessor EXACTLY once, so no promise is left unhandled', async () => {
    const { run, accesses } = pruneRunMock()
    mocks.getRun.mockReturnValue(run)

    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    try {
      await reconcileAgentTasks()
      await new Promise((resolve) => setTimeout(resolve, 10))
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }

    // Two accesses would mean two promises and one with no handler — the production failure.
    expect(accesses()).toBe(1)
    expect(unhandled).toHaveLength(0)
  })

  it('writes the real agent_tasks terminal timestamp column', async () => {
    await reconcileAgentTasks()

    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
      status: 'failed',
      finished_at: expect.any(String),
    }))
    expect(mocks.update).not.toHaveBeenCalledWith(expect.objectContaining({
      completed_at: expect.anything(),
    }))
  })

  it('writes a chat row when settling a failed turn that has a conversation', async () => {
    const talking = {
      ...candidate,
      conversation_id: '33333333-3333-4333-8333-333333333333',
    }
    const inserts: Record<string, unknown>[] = []
    const loadQuery = {
      select: vi.fn(() => loadQuery),
      in: vi.fn(() => loadQuery),
      or: vi.fn(() => loadQuery),
      order: vi.fn(() => loadQuery),
      limit: vi.fn(async () => ({ data: [talking], error: null })),
    }
    const slotQuery = {
      select: vi.fn(() => slotQuery),
      in: vi.fn(async () => ({ data: [], error: null })),
    }
    const updateQuery = { eq: vi.fn(async () => ({ error: null })) }
    mocks.update.mockReturnValue(updateQuery)
    mocks.getRun.mockReturnValue({
      get status() {
        return Promise.reject(Object.assign(
          new Error('Workflow run "vendor-run-1" not found'),
          { name: 'WorkflowRunNotFoundError' },
        ))
      },
    })
    mocks.createServiceClient.mockResolvedValue({
      from: vi.fn((table: string) => {
        if (table === 'agent_messages') {
          return {
            insert: vi.fn(async (row: Record<string, unknown>) => {
              inserts.push(row)
              return { error: null }
            }),
          }
        }
        if (table === 'agent_workspace_compute_slots') return slotQuery
        return {
          select: loadQuery.select,
          in: loadQuery.in,
          order: loadQuery.order,
          limit: loadQuery.limit,
          update: mocks.update,
        }
      }),
    })

    await reconcileAgentTasks()

    expect(inserts).toEqual([expect.objectContaining({
      conversation_id: talking.conversation_id,
      workspace_id: talking.workspace_id,
      task_id: talking.id,
      event_key: `dead-turn:${talking.id}`,
      role: 'agent',
      message_type: 'text',
      content: "This turn stopped before it finished. If the article already appeared in the feed, it's saved — you can keep going.",
    })])
  })
})

/**
 * ENG-851 — the reconciler must read the private effect ledger through the service-role RPC.
 *
 * `agent_runtime` is not exposed to PostgREST, so the client below answers a `.schema('agent_runtime')`
 * read exactly as staging does (`PGRST106 Invalid schema: agent_runtime`), and only the RPC returns
 * rows. The old REST read reached the per-task catch instead: the task stayed `running`, the
 * submitted effect was reported as an escalation, and the indeterminate one never reached
 * `needs_reconciliation`. A mock whose `.schema()` happily returned rows would have passed it.
 */
describe('default agent reconciler: effect_submitted tasks (ENG-851)', () => {
  const submittedTask = {
    ...candidate,
    external_run_id: null,
    current_stage: 'effect_submitted',
  }

  function clientWithEffects(effects: Array<{ id: string; state: string }>) {
    const loadQuery = {
      select: vi.fn(() => loadQuery),
      in: vi.fn(() => loadQuery),
      or: vi.fn(() => loadQuery),
      order: vi.fn(() => loadQuery),
      limit: vi.fn(async () => ({ data: [submittedTask], error: null })),
    }
    const slotQuery = {
      select: vi.fn(() => slotQuery),
      in: vi.fn(async () => ({ data: [], error: null })),
    }
    const updateQuery = { eq: vi.fn(async () => ({ error: null })) }
    mocks.update.mockReturnValue(updateQuery)

    const invalidSchema = {
      data: null,
      error: {
        code: 'PGRST106',
        message: 'Invalid schema: agent_runtime',
        hint: 'Only the following schemas are exposed: public, graphql_public',
      },
    }
    const restRead: Record<string, unknown> = {
      then: (resolve: (value: typeof invalidSchema) => unknown) => resolve(invalidSchema),
    }
    for (const method of ['from', 'select', 'eq', 'in', 'order', 'limit']) {
      restRead[method] = vi.fn(() => restRead)
    }
    const schema = vi.fn(() => restRead)
    const rpc = vi.fn(async (name: string) => (
      name === OBSERVE_EFFECTS_RPC
        ? { data: effects, error: null }
        : { data: null, error: { message: `unexpected rpc ${name}` } }
    ))

    mocks.createServiceClient.mockResolvedValue({
      from: vi.fn((table: string) => {
        if (table === 'agent_workspace_compute_slots') return slotQuery
        return {
          select: loadQuery.select,
          update: mocks.update,
        }
      }),
      rpc,
      schema,
    })
    return { rpc, schema }
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('escalates a task whose submitted effect became indeterminate, and raises an alert', async () => {
    const { rpc, schema } = clientWithEffects([
      { id: 'effect-indeterminate', state: 'indeterminate' },
    ])

    const results = await reconcileAgentTasks()

    expect(schema).not.toHaveBeenCalled()
    expect(rpc).toHaveBeenCalledWith(OBSERVE_EFFECTS_RPC, { p_task_id: submittedTask.id })
    expect(results).toEqual([{
      taskId: submittedTask.id,
      action: 'escalate',
      outcome: 'escalated',
      errorId: expect.any(String),
    }])
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
      status: 'needs_reconciliation',
      reconciliation_reason: 'agent_effect_indeterminate',
      error_id: results[0].errorId,
    }))
    // Not the catch-all "this task threw" stamp — that path leaves the task `running`.
    expect(mocks.update).not.toHaveBeenCalledWith(expect.objectContaining({
      reconciliation_reason: expect.stringMatching(/^escalated_/),
    }))
    expect(mocks.reportOpsAlert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      kind: 'agent_reconciliation',
      dedupeKey: submittedTask.id,
      context: expect.objectContaining({ action: 'escalate', errorId: results[0].errorId }),
    }))
  })

  it('observes a still-submitted effect without escalating the task', async () => {
    const { rpc, schema } = clientWithEffects([
      { id: 'effect-submitted', state: 'submitted' },
    ])

    const results = await reconcileAgentTasks()

    expect(schema).not.toHaveBeenCalled()
    expect(rpc).toHaveBeenCalledWith(OBSERVE_EFFECTS_RPC, { p_task_id: submittedTask.id })
    expect(results).toEqual([{
      taskId: submittedTask.id,
      action: 'observe_submitted',
      outcome: 'repaired',
    }])
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.reportOpsAlert).not.toHaveBeenCalled()
  })
})
