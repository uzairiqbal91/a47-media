/**
 * U6 (Half B) — the Mission Control exception lanes, focused on the NEW `failed_task` sibling lane
 * (KTD11): an unattended agent turn that failed has no `runs` row, so its failure lives on
 * `agent_tasks` and must surface beside the existing failed-`runs` lane — with its reason, oldest
 * first, folded into `total` — while leaving the runs lane untouched. Covers AE4.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn() }))

import { createServiceClient } from '@/lib/supabase/server'
import { listExceptions } from '@/lib/mission-control/exceptions'

const WS = 'ws-1'
const STAFF = 'staff-1'

interface TableData {
  data: unknown[]
  count: number
}

/**
 * A per-table scripted Supabase double. `is_staff` returns the given flag; each `from(table)` returns a
 * chainable builder that is awaitable (thenable) and resolves to that table's `{ data, count }`. Records
 * which tables were queried so we can prove the runs lane is queried independently of the new task lane.
 */
function makeService(opts: {
  isStaff?: boolean
  tables: Record<string, TableData>
}) {
  const queried: string[] = []
  const empty: TableData = { data: [], count: 0 }
  function builder(table: string) {
    queried.push(table)
    const result = opts.tables[table] ?? empty
    const b: Record<string, unknown> = {}
    const chain = () => b
    b.select = chain
    b.in = chain
    b.eq = chain
    b.is = chain
    b.order = chain
    b.limit = chain
    // Thenable: awaiting the builder yields this table's scripted result.
    b.then = (res: (v: unknown) => unknown) => res(result)
    return b
  }
  const service = {
    rpc: async (fn: string) =>
      fn === 'is_staff' ? { data: opts.isStaff ?? true, error: null } : { data: null, error: null },
    from: (t: string) => builder(t),
  }
  return { service, queried }
}

beforeEach(() => vi.clearAllMocks())

describe('listExceptions — failed_task lane (U6 Half B)', () => {
  it('surfaces a failed agent_task with its reason, leaves the failed-runs lane intact, and counts both', async () => {
    const { service, queried } = makeService({
      tables: {
        client_workspaces: { data: [{ id: WS, name: 'Acme' }], count: 1 },
        compliance_pieces: { data: [], count: 0 },
        content_outputs: { data: [], count: 0 },
        runs: {
          data: [{ id: 'run-9', client_workspace_id: WS, created_at: '2026-07-20T00:00:00Z', skip_reason: 'render died' }],
          count: 1,
        },
        agent_tasks: {
          data: [
            {
              id: 'task-7',
              workspace_id: WS,
              created_at: '2026-07-21T00:00:00Z',
              error: 'Could not verify any sources for the topic.',
            },
          ],
          count: 1,
        },
      },
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const { exceptions, total } = await listExceptions(STAFF)

    // Both lanes present, each rendered with its OWN reason.
    const task = exceptions.find((e) => e.kind === 'failed_task')
    const run = exceptions.find((e) => e.kind === 'failed_run')
    expect(task).toBeDefined()
    expect(task!.id).toBe('task:task-7')
    expect(task!.title).toBe('Automation run failed')
    expect(task!.detail).toBe('Could not verify any sources for the topic.')
    expect(task!.href).toBe(`/w/${WS}`)
    // The existing failed-runs lane is UNAFFECTED.
    expect(run).toBeDefined()
    expect(run!.id).toBe('run:run-9')
    expect(run!.detail).toBe('render died')
    // total folds BOTH lanes in.
    expect(total).toBe(2)
    // The two lanes are queried as independent siblings.
    expect(queried).toContain('runs')
    expect(queried).toContain('agent_tasks')
  })

  it('renders a fallback detail when a failed task carries no error text', async () => {
    const { service } = makeService({
      tables: {
        client_workspaces: { data: [{ id: WS, name: 'Acme' }], count: 1 },
        agent_tasks: {
          data: [{ id: 'task-8', workspace_id: WS, created_at: '2026-07-21T00:00:00Z', error: null }],
          count: 1,
        },
      },
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const { exceptions } = await listExceptions(STAFF)
    const task = exceptions.find((e) => e.kind === 'failed_task')
    expect(task).toBeDefined()
    expect(task!.detail).toMatch(/failed/i)
  })

  it('drops a failed task whose workspace is not in the visible set (archived/other)', async () => {
    const { service } = makeService({
      tables: {
        client_workspaces: { data: [{ id: WS, name: 'Acme' }], count: 1 },
        agent_tasks: {
          data: [{ id: 'task-x', workspace_id: 'other-ws', created_at: '2026-07-21T00:00:00Z', error: 'boom' }],
          count: 1,
        },
      },
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const { exceptions } = await listExceptions(STAFF)
    expect(exceptions.some((e) => e.kind === 'failed_task')).toBe(false)
  })

  it('returns an empty queue for a non-staff caller (no lanes queried)', async () => {
    const { service, queried } = makeService({ isStaff: false, tables: {} })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)
    const out = await listExceptions('nobody')
    expect(out).toEqual({ exceptions: [], total: 0 })
    expect(queried).not.toContain('agent_tasks')
  })
})
