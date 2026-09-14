/**
 * U28 — the exception queue.
 *
 * The cheapest possible test of this plan's entire thesis: one operator runs many clients by
 * exception. It needs no agent runtime — pending approvals, the review queue and failed runs
 * all exist the moment content is bound to its client workspace.
 *
 * The one thing that must not break is the access model. A list surface and its detail
 * surface that disagree about who may enter produce a listed-but-404, and this repo has
 * shipped exactly that bug from exactly this shape.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

import { createServiceClient } from '@/lib/supabase/server'
import { listExceptions, sortExceptions, type WorkspaceException } from '@/lib/mission-control/exceptions'

const STAFF = 'staff-1'
const WS_A = 'ws-a'
const WS_B = 'ws-b'

type Tables = {
  client_workspaces?: Array<{ id: string; name: string; is_personal?: boolean; workspace_kind?: string }>
  compliance_pieces?: Array<Record<string, unknown>>
  content_outputs?: Array<Record<string, unknown>>
  runs?: Array<Record<string, unknown>>
  agent_tasks?: Array<Record<string, unknown>>
}

/**
 * A Supabase double that applies `.eq()` filters, so the test proves the query, not the stub.
 *
 * `.limit()` and `count` are modelled FAITHFULLY: PostgREST's `count: 'exact'` reports the size
 * of the matching set BEFORE the limit is applied, which is precisely the property the honest-cap
 * behaviour depends on. A double that returned `count = data.length` would make the truncation
 * test pass while proving nothing.
 */
function makeClient(tables: Tables, isStaff: boolean | null = true) {
  const from = (name: keyof Tables) => {
    let rows = [...((tables[name] ?? []) as Array<Record<string, unknown>>)]
    // ENG-436 — `listExceptions` now filters `is_personal = false`. Defaulting it here keeps every
    // existing fixture meaning what it always meant (a CLIENT workspace, not someone's scratchpad)
    // while letting a test opt a row in explicitly.
    if (name === 'client_workspaces') {
      rows = rows.map((r) => ({ is_personal: false, workspace_kind: 'standard', ...r }))
    }
    let limit: number | null = null
    const builder: Record<string, unknown> = {}
    builder.select = () => builder
    builder.is = () => builder
    builder.order = () => builder
    builder.limit = (n: number) => {
      limit = n
      return builder
    }
    builder.in = (col: string, vals: unknown[]) => {
      rows = rows.filter((r) => vals.includes(r[col]))
      return builder
    }
    builder.eq = (col: string, val: unknown) => {
      rows = rows.filter((r) => r[col] === val)
      return builder
    }
    // The barren-automation lane time-boxes itself with `.gte('created_at', since)`. Applied for
    // real rather than as a no-op chain, for the same reason `.eq` is: a double that ignored the
    // bound would let a test "prove" the window while the window did nothing. Fixtures here carry
    // no `created_at` at all, and an absent value must not silently drop the row — those rows
    // belong to lanes that never bounded themselves — so a missing column passes the filter.
    builder.gte = (col: string, val: unknown) => {
      rows = rows.filter((r) => r[col] === undefined || String(r[col]) >= String(val))
      return builder
    }
    builder.then = (resolve: (v: unknown) => unknown) => {
      // count = the FULL matching set. data = at most `limit` of it.
      const count = rows.length
      const data = limit === null ? rows : rows.slice(0, limit)
      return Promise.resolve({ data, count, error: null }).then(resolve)
    }
    return builder
  }

  return {
    from,
    rpc: vi.fn().mockResolvedValue({ data: isStaff, error: null }),
  }
}

beforeEach(() => vi.clearAllMocks())

describe('listExceptions', () => {
  it('excludes pending approvals attached to a preview anchor', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(makeClient({
      client_workspaces: [{ id: WS_A, name: 'Preview', workspace_kind: 'mission_control_preview' }],
      compliance_pieces: [{ id: 'piece', client_workspace_id: WS_A, status: 'in_approval_queue' }],
    }) as never)
    expect(await listExceptions(STAFF)).toEqual({ exceptions: [], total: 0, partial: false })
  })
  it('surfaces a pending approval in any client workspace', async () => {
    const mock = makeClient({
      client_workspaces: [{ id: WS_A, name: 'Pure Health' }],
      compliance_pieces: [
        {
          id: 'piece-1',
          client_workspace_id: WS_A,
          status: 'in_approval_queue',
          created_at: '2026-07-01T00:00:00Z',
          language: 'en',
        },
      ],
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const { exceptions } = await listExceptions(STAFF)

    expect(exceptions).toHaveLength(1)
    expect(exceptions[0]).toMatchObject({
      kind: 'compliance_approval',
      workspaceId: WS_A,
      workspaceName: 'Pure Health',
      href: `/dashboard/clients/${WS_A}/approvals`,
    })
  })

  it('shows a non-staff user nothing', async () => {
    const mock = makeClient(
      {
        client_workspaces: [{ id: WS_A, name: 'Pure Health' }],
        compliance_pieces: [
          { id: 'p', client_workspace_id: WS_A, status: 'in_approval_queue', created_at: 'x', language: 'en' },
        ],
      },
      false,
    )
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    // A non-staff caller genuinely has nothing — a true zero, not a partial count.
    expect(await listExceptions('outsider')).toEqual({ exceptions: [], total: 0, partial: false })
  })

  it('returns nothing — not everything — when the staff check fails', async () => {
    const mock = makeClient({ client_workspaces: [{ id: WS_A, name: 'X' }] }, null)
    mock.rpc = vi.fn().mockResolvedValue({ data: null, error: { message: 'connection reset' } })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    // Fail closed. An infra blip must not spill every client's exceptions to a stranger — but it
    // must also not read as "nothing needs you", which is why it comes back partial.
    expect(await listExceptions('anyone')).toEqual({ exceptions: [], total: 0, partial: true })
  })

  it('ignores content that is not actually waiting on a human', async () => {
    const mock = makeClient({
      client_workspaces: [{ id: WS_A, name: 'Pure Health' }],
      compliance_pieces: [
        { id: 'p1', client_workspace_id: WS_A, status: 'approved', created_at: 'x', language: 'en' },
      ],
      content_outputs: [
        {
          id: 'c1',
          client_workspace_id: WS_A,
          review_status: 'published',
          is_current: true,
          created_at: 'x',
          confidence_score: 90,
        },
      ],
      runs: [
        { id: 'r1', client_workspace_id: WS_A, status: 'completed', created_at: 'x', skip_reason: null },
      ],
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    expect((await listExceptions(STAFF)).exceptions).toEqual([])
  })

  it('skips an orphaned row rather than rendering a client called "undefined"', async () => {
    // An archived workspace still has content pointing at it. The `.in()` filter should keep
    // it out, but a row whose workspace we cannot name must never reach the UI.
    const mock = makeClient({
      client_workspaces: [{ id: WS_A, name: 'Pure Health' }],
      compliance_pieces: [
        { id: 'p1', client_workspace_id: 'ws-archived', status: 'in_approval_queue', created_at: 'x', language: 'en' },
      ],
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    expect((await listExceptions(STAFF)).exceptions).toEqual([])
  })

  it('spans every client, not one', async () => {
    const mock = makeClient({
      client_workspaces: [
        { id: WS_A, name: 'Pure Health' },
        { id: WS_B, name: 'Myco Sports' },
      ],
      compliance_pieces: [
        { id: 'p1', client_workspace_id: WS_A, status: 'in_approval_queue', created_at: '2026-07-01T00:00:00Z', language: 'en' },
      ],
      runs: [
        { id: 'r1', client_workspace_id: WS_B, status: 'failed', created_at: '2026-07-02T00:00:00Z', skip_reason: 'no matching articles' },
      ],
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const { exceptions } = await listExceptions(STAFF)

    expect(exceptions.map((e) => e.workspaceName).sort()).toEqual(['Myco Sports', 'Pure Health'])
  })

  it('CAPS a runaway lane — but reports the true total, so the cap can never be silent', async () => {
    /**
     * This page runs on every Mission Control load, and `runs` already holds 420 failed rows in
     * production. They are invisible today only because no run carries a `client_workspace_id`
     * yet — the FK writers landed one slice ago (#318), so an uncapped fetch stops being
     * theoretical the moment the first automation is bound to a client.
     *
     * The cap is not the interesting part. The TOTAL is. A truncated queue that reports its own
     * length as the total tells the operator they have cleared everything when they have not, and
     * an exception queue that lies about being empty is worse than no exception queue.
     */
    const LANE_LIMIT = 100
    const OVERFLOW = 150

    const mock = makeClient({
      client_workspaces: [{ id: WS_A, name: 'Pure Health' }],
      runs: Array.from({ length: OVERFLOW }, (_, i) => ({
        id: `r${i}`,
        client_workspace_id: WS_A,
        status: 'failed',
        // Ascending, so the cap takes the OLDEST — the same order the queue works in.
        created_at: `2026-07-${String((i % 28) + 1).padStart(2, '0')}T00:00:00Z`,
        skip_reason: null,
      })),
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const { exceptions, total } = await listExceptions(STAFF)

    // Bounded: the page cannot be made unusable by one client's history.
    expect(exceptions).toHaveLength(LANE_LIMIT)
    // Honest: and it says so.
    expect(total).toBe(OVERFLOW)
    expect(total).toBeGreaterThan(exceptions.length)
  })

  it('reports total === length when nothing was capped — no phantom "and more"', async () => {
    const mock = makeClient({
      client_workspaces: [{ id: WS_A, name: 'Pure Health' }],
      runs: [
        { id: 'r1', client_workspace_id: WS_A, status: 'failed', created_at: 'x', skip_reason: null },
      ],
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const { exceptions, total } = await listExceptions(STAFF)

    expect(exceptions).toHaveLength(1)
    expect(total).toBe(1)
  })

  it('every item links to a surface a staff member can open — no listed-but-404', async () => {
    // Mission Control is staff-gated; every href below lands on a surface gated by
    // `resolveWorkspaceActor` (created_by = actor OR is_staff(actor)). A staff member passes
    // both, always — which is the whole point of there being one predicate.
    const mock = makeClient({
      client_workspaces: [{ id: WS_A, name: 'Pure Health' }],
      compliance_pieces: [
        { id: 'p1', client_workspace_id: WS_A, status: 'in_approval_queue', created_at: 'x', language: 'en' },
      ],
      content_outputs: [
        { id: 'c1', client_workspace_id: WS_A, review_status: 'pending_review', is_current: true, created_at: 'x', confidence_score: 62 },
      ],
      runs: [
        { id: 'r1', client_workspace_id: WS_A, status: 'failed', created_at: 'x', skip_reason: 'boom' },
      ],
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const { exceptions } = await listExceptions(STAFF)

    expect(exceptions).toHaveLength(3)
    for (const e of exceptions) {
      expect(e.href).toMatch(new RegExp(`^/(w|dashboard/clients)/${WS_A}`))
    }
  })

  it('surfaces durable agent runtime exceptions with safe task deep links and no secrets', async () => {
    const mock = makeClient({
      client_workspaces: [{ id: WS_A, name: 'Pure Health' }],
      agent_tasks: [
        {
          id: 'task-dispatch',
          workspace_id: WS_A,
          status: 'needs_reconciliation',
          reconciliation_reason: 'workflow_start_failed',
          current_stage: 'dispatch',
          external_run_id: 'wf_123',
          error_id: 'err-dispatch',
          last_error_code: 'workflow_start_failed',
          last_error_message: 'Provider token sk-live-secret must never render',
          created_at: '2026-07-01T00:00:00Z',
        },
        {
          id: 'task-wait',
          workspace_id: WS_A,
          status: 'waiting',
          status_reason: 'approval',
          reconciliation_reason: 'hook_resume_failed',
          current_stage: 'publish_content',
          external_run_id: 'wf_456',
          error_id: 'err-wait',
          last_error_code: 'hook_resume_failed',
          last_error_message: 'raw hook token a47-agent-wait:v1:approval:task-wait:7',
          created_at: '2026-07-02T00:00:00Z',
        },
      ],
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const { exceptions } = await listExceptions(STAFF)

    expect(exceptions.map((exception) => exception.kind).sort()).toEqual([
      'agent_dispatch_stuck',
      'agent_wait_stuck',
    ])
    const dispatch = exceptions.find((exception) => exception.kind === 'agent_dispatch_stuck')
    const wait = exceptions.find((exception) => exception.kind === 'agent_wait_stuck')
    expect(dispatch).toMatchObject({
      id: 'agent-task:task-dispatch',
      workspaceId: WS_A,
      href: `/w/${WS_A}?task=task-dispatch`,
      title: 'Agent dispatch stuck',
    })
    expect(dispatch?.detail).toContain('workflow_start_failed')
    expect(dispatch?.detail).not.toContain('sk-live-secret')
    expect(wait?.detail).not.toContain('a47-agent-wait')
  })
})

describe('sortExceptions', () => {
  it('puts a blocked publish above an unreviewed draft above a dead run', async () => {
    const mk = (kind: WorkspaceException['kind'], createdAt: string): WorkspaceException => ({
      id: `${kind}:${createdAt}`,
      kind,
      workspaceId: WS_A,
      workspaceName: 'X',
      title: '',
      detail: '',
      href: '/',
      createdAt,
    })

    const sorted = sortExceptions([
      mk('failed_run', '2026-07-01T00:00:00Z'),
      mk('content_review', '2026-07-01T00:00:00Z'),
      mk('compliance_approval', '2026-07-01T00:00:00Z'),
    ])

    expect(sorted.map((e) => e.kind)).toEqual([
      'compliance_approval',
      'content_review',
      'failed_run',
    ])
  })

  it('puts the oldest first within a kind — a stuck piece does not get newer', () => {
    const mk = (createdAt: string): WorkspaceException => ({
      id: createdAt,
      kind: 'content_review',
      workspaceId: WS_A,
      workspaceName: 'X',
      title: '',
      detail: '',
      href: '/',
      createdAt,
    })

    const sorted = sortExceptions([mk('2026-07-05T00:00:00Z'), mk('2026-07-01T00:00:00Z')])

    expect(sorted[0].createdAt).toBe('2026-07-01T00:00:00Z')
  })
})

/**
 * ENG-436 — the two changes the launchpad needed from this loader.
 *
 * `partial` exists because the failure mode here is uniquely bad: a lane whose query errored used to
 * contribute zero items and zero to the total, so a database hiccup rendered as "nothing needs you"
 * — the most reassuring sentence on the page, produced by an outage.
 */
describe('listExceptions — partial counts and personal workspaces', () => {
  /** A lane that resolves with an error, the way PostgREST actually reports a failed query. */
  function makeClientWithFailingLane(failing: keyof Tables) {
    const mock = makeClient({
      client_workspaces: [{ id: WS_A, name: 'Pure Health' }],
      content_outputs: [
        {
          id: 'c1',
          client_workspace_id: WS_A,
          review_status: 'pending_review',
          is_current: true,
          created_at: '2026-07-01T00:00:00Z',
        },
      ],
    })
    const realFrom = mock.from
    mock.from = ((name: keyof Tables) => {
      const builder = realFrom(name) as Record<string, unknown>
      if (name === failing) {
        builder.then = (resolve: (v: unknown) => unknown) =>
          Promise.resolve({ data: null, count: null, error: { message: 'lane exploded' } }).then(
            resolve,
          )
      }
      return builder
    }) as typeof mock.from
    return mock
  }

  it('AE11 — one failed lane returns partial: true and the OTHER lanes\' items', async () => {
    const mock = makeClientWithFailingLane('runs')
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const result = await listExceptions(STAFF)

    expect(result.partial).toBe(true)
    // The lanes that DID load still deliver. A partial answer is not an empty one.
    expect(result.exceptions.map((e) => e.kind)).toEqual(['content_review'])
  })

  it('reports partial: false when every lane loads cleanly', async () => {
    const mock = makeClient({
      client_workspaces: [{ id: WS_A, name: 'Pure Health' }],
      content_outputs: [
        {
          id: 'c1',
          client_workspace_id: WS_A,
          review_status: 'pending_review',
          is_current: true,
          created_at: '2026-07-01T00:00:00Z',
        },
      ],
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const result = await listExceptions(STAFF)

    expect(result.partial).toBe(false)
    expect(result.total).toBe(1)
  })

  it('reports partial: false for a genuinely empty queue — an outage is not the same as calm', async () => {
    const mock = makeClient({ client_workspaces: [{ id: WS_A, name: 'Pure Health' }] })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    expect(await listExceptions(STAFF)).toEqual({ exceptions: [], total: 0, partial: false })
  })

  it('omits exceptions belonging to a PERSONAL workspace', async () => {
    // Personal scratchpads are unlocked from creation and belong to no client. Their items would
    // otherwise arrive in the launchpad's grouping as a client group naming someone's scratchpad.
    const mock = makeClient({
      client_workspaces: [
        { id: WS_A, name: 'Pure Health', is_personal: false },
        { id: WS_B, name: 'Asad — Personal', is_personal: true },
      ],
      content_outputs: [
        {
          id: 'c1',
          client_workspace_id: WS_A,
          review_status: 'pending_review',
          is_current: true,
          created_at: '2026-07-01T00:00:00Z',
        },
        {
          id: 'c2',
          client_workspace_id: WS_B,
          review_status: 'pending_review',
          is_current: true,
          created_at: '2026-07-01T00:00:00Z',
        },
      ],
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const result = await listExceptions(STAFF)

    expect(result.exceptions.map((e) => e.workspaceId)).toEqual([WS_A])
    // The personal workspace's item is excluded from the TOTAL too, not merely from the list —
    // otherwise the health-check line would count something the fold can never show.
    expect(result.total).toBe(1)
  })
})
