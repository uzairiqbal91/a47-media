/**
 * U6 (Half B) — the Mission Control exception lanes, focused on the NEW `failed_task` sibling lane
 * (KTD11): an unattended agent turn that failed has no `runs` row, so its failure lives on
 * `agent_tasks` and must surface beside the existing failed-`runs` lane — with its reason, oldest
 * first, folded into `total` — while leaving the runs lane untouched. Covers AE4.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn() }))

import { createServiceClient } from '@/lib/supabase/server'
import { listExceptions, sortExceptions, type WorkspaceException } from '@/lib/mission-control/exceptions'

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
  // Records every `.in(column, values)` call with the table it was on, so a test can assert the
  // interactive-exclusion filter (`.in('trigger_type', ['automation','cron'])`) is actually applied.
  const ins: Array<{ table: string; column: string; values: unknown }> = []
  const empty: TableData = { data: [], count: 0 }
  function builder(table: string) {
    queried.push(table)
    const result = opts.tables[table] ?? empty
    let rows = [...result.data] as Array<Record<string, unknown>>
    // ENG-436 — `listExceptions` now filters `is_personal = false`, so the workspace lookup drops
    // any row that does not carry the column. Defaulting it keeps every fixture here meaning what it
    // always meant (a CLIENT workspace, not someone's personal scratchpad).
    if (table === 'client_workspaces') {
      rows = rows.map((row) => ({ is_personal: false, workspace_kind: 'standard', ...row }))
    }
    const b: Record<string, unknown> = {}
    const chain = () => b
    b.select = chain
    b.in = (column: string, values: unknown) => {
      ins.push({ table, column, values })
      const accepted = values as unknown[]
      rows = rows.filter((row) => accepted.includes(row[column]))
      return b
    }
    b.eq = (column: string, value: unknown) => {
      rows = rows.filter((row) => row[column] === value)
      return b
    }
    b.is = chain
    // The barren lane time-boxes itself with `.gte('created_at', since)`. Applying it for real (not
    // as a no-op chain) is what lets a test put a row OUTSIDE the window and prove it is excluded.
    b.gte = (column: string, value: unknown) => {
      rows = rows.filter((row) => String(row[column]) >= String(value))
      return b
    }
    b.order = chain
    b.limit = chain
    // Thenable: awaiting the builder yields this table's scripted result.
    b.then = (res: (v: unknown) => unknown) => res({ data: rows, count: rows.length })
    return b
  }
  const service = {
    rpc: async (fn: string) =>
      fn === 'is_staff' ? { data: opts.isStaff ?? true, error: null } : { data: null, error: null },
    from: (t: string) => builder(t),
  }
  return { service, queried, ins }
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
          data: [{
            id: 'run-9',
            client_workspace_id: WS,
            status: 'failed',
            created_at: '2026-07-20T00:00:00Z',
            skip_reason: 'render died',
          }],
          count: 1,
        },
        agent_tasks: {
          data: [
            {
              id: 'task-7',
              workspace_id: WS,
              status: 'failed',
              trigger_type: 'automation',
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
          data: [{
            id: 'task-8',
            workspace_id: WS,
            status: 'failed',
            trigger_type: 'cron',
            created_at: '2026-07-21T00:00:00Z',
            error: null,
          }],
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
          data: [{
            id: 'task-x',
            workspace_id: 'other-ws',
            status: 'failed',
            trigger_type: 'automation',
            created_at: '2026-07-21T00:00:00Z',
            error: 'boom',
          }],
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
    // ENG-436 added `partial`. A non-staff caller is a TRUE zero, not an uncounted one.
    expect(out).toEqual({ exceptions: [], total: 0, partial: false })
    expect(queried).not.toContain('agent_tasks')
  })

  it('scopes the agent_tasks lane to UNATTENDED triggers (automation/cron) so interactive-chat failures never surface', async () => {
    // The `.in('trigger_type', ['automation','cron'])` filter is what keeps a live, human-watched chat
    // failure out of the exception queue. Removing it would flood the queue with interactive failures;
    // assert the filter is applied on the agent_tasks lane.
    const { service, ins } = makeService({
      tables: { client_workspaces: { data: [{ id: WS, name: 'Acme' }], count: 1 } },
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    await listExceptions(STAFF)

    const triggerFilter = ins.find((i) => i.table === 'agent_tasks' && i.column === 'trigger_type')
    expect(triggerFilter).toBeDefined()
    expect(triggerFilter!.values).toEqual(['automation', 'cron'])
  })
})

describe('sortExceptions — urgency first, then oldest', () => {
  const ex = (kind: WorkspaceException['kind'], createdAt: string, id: string): WorkspaceException => ({
    id, kind, workspaceId: WS, workspaceName: 'Acme', title: 't', detail: 'd', href: '/x', createdAt,
  })

  it('orders by kind priority (approval > review > failed_run > failed_task), then oldest-first within a kind', async () => {
    const unsorted = [
      ex('failed_task', '2026-07-01T00:00:00Z', 'a'),
      ex('content_review', '2026-07-05T00:00:00Z', 'b'),
      ex('compliance_approval', '2026-07-10T00:00:00Z', 'c'),
      ex('failed_run', '2026-07-02T00:00:00Z', 'd'),
      ex('content_review', '2026-07-03T00:00:00Z', 'e'), // older review → must precede 'b'
    ]

    const sorted = sortExceptions(unsorted).map((e) => `${e.kind}:${e.id}`)

    expect(sorted).toEqual([
      'compliance_approval:c',
      'content_review:e', // oldest review first
      'content_review:b',
      'failed_run:d',
      'failed_task:a',
    ])
  })
})

/**
 * The barren-automation lane — the gap that hid the Shahroz outage (2026-08-30).
 *
 * Nine consecutive hourly automation turns produced no content and told the client the generation
 * system was broken. Every one was stored `status: 'completed'` (the turn DID finish — by giving
 * up) and none reached `generate`, so none wrote a `runs` row. It therefore matched no lane:
 * not failed-runs (no run), not failed-tasks (not failed), not stuck-agents (not stuck). The queue
 * meanwhile showed eight run failures that had every one already retried and delivered.
 *
 * These lock the outcome test — "did content come out" — because that is the only test an agent
 * which believes it succeeded cannot talk its way past.
 */
describe('listExceptions — automation_barren lane (Shahroz outage, 2026-08-30)', () => {
  const RECENT = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const OLDER = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString()

  /** A completed unattended turn, in its own conversation, as automations always are. */
  const turn = (id: string, conversation: string, created: string, workspace = WS) => ({
    id, workspace_id: workspace, conversation_id: conversation, created_at: created,
    status: 'completed', trigger_type: 'automation', error: null,
  })

  it('surfaces a client whose completed automations produced nothing, and counts it', async () => {
    const { service } = makeService({
      tables: {
        client_workspaces: { data: [{ id: WS, name: 'Shahroz Personal Branding' }], count: 1 },
        agent_tasks: {
          data: [turn('t1', 'c1', OLDER), turn('t2', 'c2', RECENT)],
          count: 2,
        },
        runs: { data: [], count: 0 },
      },
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const { exceptions, total } = await listExceptions(STAFF)
    const barren = exceptions.find((e) => e.kind === 'automation_barren')

    expect(barren).toBeDefined()
    expect(barren!.id).toBe(`barren:${WS}`)
    expect(barren!.workspaceName).toBe('Shahroz Personal Branding')
    expect(barren!.detail).toMatch(/2 of 2 automated runs/)
    // It must say WHY nothing else caught it, or the next reader re-derives the whole incident.
    expect(barren!.detail).toMatch(/report themselves as completed/i)
    expect(barren!.href).toBe(`/w/${WS}`)
    // Dated from the OLDEST barren firing — when the silence started.
    expect(barren!.createdAt).toBe(OLDER)
    expect(total).toBe(1)
  })

  it('does NOT fire when the completed turns actually produced content', async () => {
    // The control. Without it this lane could be a constant that happens to look right.
    const { service } = makeService({
      tables: {
        client_workspaces: { data: [{ id: WS, name: 'Daman' }], count: 1 },
        agent_tasks: { data: [turn('t1', 'c1', RECENT)], count: 1 },
        runs: { data: [{ conversation_id: 'c1', client_workspace_id: WS, created_at: RECENT }], count: 1 },
      },
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const { exceptions } = await listExceptions(STAFF)
    expect(exceptions.some((e) => e.kind === 'automation_barren')).toBe(false)
  })

  it('counts only the barren firings when a client is partly working — "1 of 2", not "2 of 2"', async () => {
    const { service } = makeService({
      tables: {
        client_workspaces: { data: [{ id: WS, name: 'THR' }], count: 1 },
        agent_tasks: { data: [turn('t1', 'c1', OLDER), turn('t2', 'c2', RECENT)], count: 2 },
        runs: { data: [{ conversation_id: 'c1', client_workspace_id: WS, created_at: OLDER }], count: 1 },
      },
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const { exceptions } = await listExceptions(STAFF)
    const barren = exceptions.find((e) => e.kind === 'automation_barren')
    expect(barren!.detail).toMatch(/1 of 2 automated runs/)
    // Dated from the barren one (RECENT), NOT the older firing that worked.
    expect(barren!.createdAt).toBe(RECENT)
    expect(barren!.title).toBe('An automated run produced nothing')
  })

  it('rolls many barren firings into ONE row per client so a dead hourly job cannot bury the queue', async () => {
    // 9 firings, 9 barren — the real Shahroz shape. Nine rows a day, growing forever, would make
    // the queue useless within days; the count carries the severity instead.
    const nine = Array.from({ length: 9 }, (_, i) => turn(`t${i}`, `c${i}`, RECENT))
    const { service } = makeService({
      tables: {
        client_workspaces: { data: [{ id: WS, name: 'Shahroz Personal Branding' }], count: 1 },
        agent_tasks: { data: nine, count: 9 },
        runs: { data: [], count: 0 },
      },
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const { exceptions, total } = await listExceptions(STAFF)
    const rows = exceptions.filter((e) => e.kind === 'automation_barren')
    expect(rows).toHaveLength(1)
    expect(rows[0].detail).toMatch(/9 of 9 automated runs/)
    expect(rows[0].title).toBe('Automations are producing nothing')
    // `total` counts CLIENTS in this lane, matching what is rendered — not the 9 firings behind it.
    expect(total).toBe(1)
  })

  it('ignores turns older than the window, so a client that has recovered stops shouting', async () => {
    // This lane is the only self-clearing one. A failed run stays failed forever; a barren
    // automation that starts delivering again must fall out on its own.
    const stale = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString()
    const { service } = makeService({
      tables: {
        client_workspaces: { data: [{ id: WS, name: 'Recovered' }], count: 1 },
        agent_tasks: { data: [turn('t-old', 'c-old', stale)], count: 1 },
        runs: { data: [], count: 0 },
      },
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const { exceptions } = await listExceptions(STAFF)
    expect(exceptions.some((e) => e.kind === 'automation_barren')).toBe(false)
  })

  it('never fires on interactive chat, which has a human watching it fail', async () => {
    const chatTurn = { ...turn('t1', 'c1', RECENT), trigger_type: 'chat' }
    const { service } = makeService({
      tables: {
        client_workspaces: { data: [{ id: WS, name: 'Acme' }], count: 1 },
        agent_tasks: { data: [chatTurn], count: 1 },
        runs: { data: [], count: 0 },
      },
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const { exceptions } = await listExceptions(STAFF)
    expect(exceptions.some((e) => e.kind === 'automation_barren')).toBe(false)
  })

  it('drops a barren turn whose workspace is archived or otherwise out of scope', async () => {
    const { service } = makeService({
      tables: {
        client_workspaces: { data: [{ id: WS, name: 'Acme' }], count: 1 },
        agent_tasks: { data: [turn('t1', 'c1', RECENT, 'other-ws')], count: 1 },
        runs: { data: [], count: 0 },
      },
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const { exceptions } = await listExceptions(STAFF)
    expect(exceptions.some((e) => e.kind === 'automation_barren')).toBe(false)
  })

  it('outranks failed_run, because a lost attempt that retried is not a client receiving nothing', async () => {
    const rows: WorkspaceException[] = [
      { id: 'r', kind: 'failed_run', workspaceId: WS, workspaceName: 'A', title: 't', detail: 'd', href: '/x', createdAt: '2026-01-01T00:00:00Z' },
      { id: 'b', kind: 'automation_barren', workspaceId: WS, workspaceName: 'A', title: 't', detail: 'd', href: '/x', createdAt: '2026-06-01T00:00:00Z' },
    ]
    // Barren wins on urgency even though it is the NEWER row.
    expect(sortExceptions(rows).map((e) => e.id)).toEqual(['b', 'r'])
  })
})
