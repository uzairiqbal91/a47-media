/**
 * The cross-environment guard, proven over rows rather than over a filter string.
 *
 * ── Why this file exists ──
 * On 2026-08-16 and 2026-08-18, preview-started chat turns were settled `failed` by production's
 * reconcile cron within 6–52 seconds. Task `ef9d6ab1…` then kept writing step events for another
 * 17 seconds, because the agent was alive the whole time: the Vercel Workflow backend isolates run
 * data per environment, so production asking its own store about a preview run gets the same answer
 * it gets for a run that was deleted.
 *
 * ── Why the double evaluates the predicate ──
 * Asserting that `.or('origin_env.is.null,origin_env.eq.production')` was CALLED proves the spelling
 * and nothing else — a predicate naming the wrong column, or one whose arms are inverted, passes
 * that test and still kills live preview work. So the double parses the filter PostgREST would have
 * received and applies it to real rows, and the tests assert which tasks were settled. The
 * VERCEL_ENV-unset case is the non-vacuity proof: the same preview row IS settled when the guard is
 * inactive, so the guard is demonstrably what excludes it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  getRun: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('workflow/api', () => ({
  getRun: mocks.getRun,
  start: vi.fn(),
}))
vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: vi.fn(async () => undefined),
}))

import { reconcileAgentTasks } from '../reconciler'

type TaskRow = Record<string, unknown>

function task(id: string, originEnv: string | null): TaskRow {
  return {
    id,
    workspace_id: '22222222-2222-4222-8222-222222222222',
    conversation_id: null,
    status: 'running',
    status_reason: null,
    external_run_id: `run-${id}`,
    reconciliation_reason: null,
    current_stage: 'agent_loop',
    wait_sequence: 0,
    cancel_requested_at: null,
    origin_env: originEnv,
    updated_at: '2026-08-18T04:28:20.000Z',
    created_at: '2026-08-18T04:28:20.000Z',
  }
}

/**
 * The subset of PostgREST's `or=` grammar this code emits: comma-separated `column.op.value` terms,
 * ORed together. Anything outside that shape throws rather than silently passing every row — a
 * double that quietly accepts a malformed predicate is how a broken filter reaches production green.
 */
function matchesOrFilter(filter: string | null, row: TaskRow): boolean {
  if (filter === null) return true
  return filter.split(',').some((term) => {
    const [column, op, value] = term.split('.')
    if (!column || !op) throw new Error(`test double: unparseable or() term "${term}"`)
    if (op === 'is' && value === 'null') return row[column] === null || row[column] === undefined
    if (op === 'eq') return row[column] === value
    throw new Error(`test double: unmodelled or() operator "${op}" — PostgREST would apply it`)
  })
}

function clientOver(rows: TaskRow[]) {
  const settled: { id: string; patch: Record<string, unknown> }[] = []
  let loadTaken = false

  const loadBuilder = () => {
    let statuses: string[] = []
    let orFilter: string | null = null
    const builder: Record<string, unknown> = {
      select: () => builder,
      in: (_column: string, values: string[]) => {
        statuses = values
        return builder
      },
      or: (filter: string) => {
        orFilter = filter
        return builder
      },
      order: () => builder,
      limit: async (n: number) => ({
        data: rows
          .filter((row) => statuses.includes(String(row.status)))
          .filter((row) => matchesOrFilter(orFilter, row))
          .slice(0, n),
        error: null,
      }),
    }
    return builder
  }

  const slotBuilder = () => {
    const builder: Record<string, unknown> = {
      select: () => builder,
      in: async () => ({ data: [], error: null }),
    }
    return builder
  }

  const writeBuilder = () => {
    let patch: Record<string, unknown> = {}
    const builder: Record<string, unknown> = {
      update: (payload: Record<string, unknown>) => {
        patch = payload
        return builder
      },
      eq: async (_column: string, id: string) => {
        settled.push({ id, patch })
        return { error: null }
      },
    }
    return builder
  }

  return {
    settled,
    client: {
      from: (table: string) => {
        if (table === 'agent_workspace_compute_slots') return slotBuilder()
        if (table === 'agent_tasks' && !loadTaken) {
          loadTaken = true
          return loadBuilder()
        }
        return writeBuilder()
      },
      schema: () => ({
        from: () => ({
          select: () => ({ eq: async () => ({ data: [], error: null }) }),
        }),
      }),
    },
  }
}

const ORIGINAL = process.env.VERCEL_ENV

/** Every run in these tests is one the current environment's store does not hold. */
function runNotFound() {
  const notFound = Object.assign(
    new Error('Workflow run not found'),
    { name: 'WorkflowRunNotFoundError' },
  )
  return {
    get status() {
      return Promise.reject(notFound)
    },
  }
}

describe('reconciler cross-environment guard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getRun.mockReturnValue(runNotFound())
  })

  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.VERCEL_ENV
    else process.env.VERCEL_ENV = ORIGINAL
  })

  it('running as production, never settles a preview-started task', async () => {
    process.env.VERCEL_ENV = 'production'
    const preview = task('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'preview')
    const { client, settled } = clientOver([preview])
    mocks.createServiceClient.mockResolvedValue(client)

    const results = await reconcileAgentTasks()

    expect(results).toHaveLength(0)
    expect(settled).toHaveLength(0)
  })

  it('running as production, still settles its own and unstamped tasks', async () => {
    process.env.VERCEL_ENV = 'production'
    const own = task('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'production')
    const legacy = task('cccccccc-cccc-4ccc-8ccc-cccccccccccc', null)
    const preview = task('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'preview')
    const { client, settled } = clientOver([own, legacy, preview])
    mocks.createServiceClient.mockResolvedValue(client)

    await reconcileAgentTasks()

    expect(settled.map((s) => s.id).sort()).toEqual([own.id, legacy.id].sort())
    for (const write of settled) {
      expect(write.patch).toMatchObject({ status: 'failed', last_error_code: 'workflow_run_not_found' })
    }
  })

  it('running as preview, reconciles the preview task it owns', async () => {
    process.env.VERCEL_ENV = 'preview'
    const preview = task('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'preview')
    const production = task('ffffffff-ffff-4fff-8fff-ffffffffffff', 'production')
    const { client, settled } = clientOver([preview, production])
    mocks.createServiceClient.mockResolvedValue(client)

    await reconcileAgentTasks()

    expect(settled.map((s) => s.id)).toEqual([preview.id])
  })

  it('NON-VACUITY: with no VERCEL_ENV the guard is inactive and the same preview task IS settled', async () => {
    delete process.env.VERCEL_ENV
    const preview = task('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'preview')
    const { client, settled } = clientOver([preview])
    mocks.createServiceClient.mockResolvedValue(client)

    await reconcileAgentTasks()

    // Identical fixture to the first test. The ONLY difference is the guard, so the first test
    // cannot be passing for an unrelated reason.
    expect(settled.map((s) => s.id)).toEqual([preview.id])
  })
})
