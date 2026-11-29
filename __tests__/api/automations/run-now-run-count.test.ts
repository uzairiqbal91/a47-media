/**
 * `POST /api/automations/[id]/run` — "Run Now" must COUNT the run.
 *
 * The agent-driven engine never stamps `runs.automation_id`, so `automations.run_count` is the sole
 * source of truth behind the card's "N runs". The cron tick bumped it at claim time; this endpoint
 * stamped only `last_run_at` — so an automation whose whole history was manual reported "0 runs" on
 * prod while its turns really executed (observed 2026-08-30: "US markets" and "daily carousel", both
 * `run_count = 0` against live `agent_tasks`).
 *
 * The bump is a read-modify-write, so it is CAS-guarded on the observed `last_run_at` exactly as the
 * cron's claim is. Both halves are pinned here: the increment happens, and it never lands on a row a
 * cron tick claimed in the gap (which would double-run the turn AND swallow the cron's increment).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const afterCallbacks: Array<() => Promise<void>> = []

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (cb: () => Promise<void>) => {
    afterCallbacks.push(cb)
  },
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/automation/authorize-automation', () => ({ authorizeAutomationById: vi.fn() }))
vi.mock('@/lib/automation/agent-runner', () => ({ runWorkspaceAgentTurn: vi.fn() }))
vi.mock('@/lib/automation/notify', () => ({ notifyAutomationOutcome: vi.fn() }))
vi.mock('@/lib/automation/owner-may-run', () => ({ ownerMayRun: vi.fn(async () => 'yes') }))

import { createClient } from '@/lib/supabase/server'
import { authorizeAutomationById } from '@/lib/automation/authorize-automation'
import { runWorkspaceAgentTurn } from '@/lib/automation/agent-runner'
import { POST } from '@/app/api/automations/[id]/run/route'

const USER = '11111111-1111-4111-8111-111111111111'
const OWNER = '55555555-5555-4555-8555-555555555555'
const WORKSPACE = '22222222-2222-4222-8222-222222222222'
const AUTOMATION = '99999999-9999-4999-8999-999999999999'

/** A run long enough ago that the 2-minute race guard lets the request through. */
const STALE_LAST_RUN = new Date(Date.now() - 60 * 60 * 1000).toISOString()

interface Captured {
  payload: Record<string, unknown>
  /** The CAS filter the update was guarded by: ['eq', 'last_run_at', <value>] or ['is', ...]. */
  guard: [string, string, unknown] | null
}

/**
 * Service-client double over `automations`.
 *
 * @param row      what the pre-flight read returns
 * @param claimWon whether the guarded UPDATE matches a row (false = a cron tick claimed it first)
 */
/** The workspace's House Lens read (`findWorkspaceMasterLensId`): one lens, so the post may run. */
function houseLens() {
  const b: Record<string, unknown> = {}
  Object.assign(b, {
    select: () => b,
    eq: () => b,
    is: () => b,
    maybeSingle: async () => ({ data: { id: 'lens-1', name: 'House Lens' }, error: null }),
  })
  return b
}

function stubService(
  row: { last_run_at: string | null; run_count: number | null },
  claimWon = true,
) {
  const captured: Captured = { payload: {}, guard: null }
  const from = (table: string) => {
    // ENG-2094: a post run first checks the workspace has its own House Lens.
    if (table === 'lenses') return houseLens()
    if (table !== 'automations') throw new Error(`unexpected table ${table}`)
    const b: Record<string, unknown> = {}
    let updating = false
    Object.assign(b, {
      select: (cols: string) => {
        // `.select('id')` terminating an update resolves to the claimed rows; a leading select is the read.
        if (updating) {
          return Promise.resolve({ data: claimWon ? [{ id: AUTOMATION }] : [], error: null })
        }
        b.__cols = cols
        return b
      },
      update: (payload: Record<string, unknown>) => {
        updating = true
        captured.payload = payload
        return b
      },
      eq: (col: string, val: unknown) => {
        if (updating && col !== 'id') captured.guard = ['eq', col, val]
        return b
      },
      is: (col: string, val: unknown) => {
        if (updating) captured.guard = ['is', col, val]
        return b
      },
      single: async () => ({
        data: { name: 'US markets', selection_criteria: { instruction: 'Write a market piece.' }, ...row },
        error: null,
      }),
    })
    return b
  }
  return { client: { from } as never, captured }
}

function req() {
  return new NextRequest(`http://localhost/api/automations/${AUTOMATION}/run`, { method: 'POST' })
}

const params = Promise.resolve({ id: AUTOMATION })

beforeEach(() => {
  vi.clearAllMocks()
  afterCallbacks.length = 0
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
  } as never)
  vi.mocked(runWorkspaceAgentTurn).mockResolvedValue({ ok: true, status: 'queued' } as never)
})

describe('Run Now counts the run', () => {
  it('bumps run_count alongside last_run_at', async () => {
    const { client, captured } = stubService({ last_run_at: STALE_LAST_RUN, run_count: 4 })
    vi.mocked(authorizeAutomationById).mockResolvedValue({
      ok: true, client, ownerUserId: OWNER, workspaceId: WORKSPACE,
    } as never)

    const res = await POST(req(), { params })

    expect(res.status).toBe(202)
    expect(captured.payload.run_count).toBe(5)
    expect(captured.payload.last_run_at).toEqual(expect.any(String))
  })

  it('treats a NULL run_count as zero, so a never-counted row starts at 1', async () => {
    const { client, captured } = stubService({ last_run_at: STALE_LAST_RUN, run_count: null })
    vi.mocked(authorizeAutomationById).mockResolvedValue({
      ok: true, client, ownerUserId: OWNER, workspaceId: WORKSPACE,
    } as never)

    await POST(req(), { params })

    expect(captured.payload.run_count).toBe(1)
  })

  it('runs the turn only after the claim is won', async () => {
    const { client } = stubService({ last_run_at: STALE_LAST_RUN, run_count: 4 })
    vi.mocked(authorizeAutomationById).mockResolvedValue({
      ok: true, client, ownerUserId: OWNER, workspaceId: WORKSPACE,
    } as never)

    await POST(req(), { params })
    await Promise.all(afterCallbacks.map((cb) => cb()))

    expect(runWorkspaceAgentTurn).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: WORKSPACE, ownerUserId: OWNER }),
    )
  })

  it('ENG-2451: keeps the run as Run now by the person who pressed it, not the owner', async () => {
    const { client } = stubService({ last_run_at: STALE_LAST_RUN, run_count: 4 })
    vi.mocked(authorizeAutomationById).mockResolvedValue({
      ok: true, client, ownerUserId: OWNER, workspaceId: WORKSPACE,
    } as never)

    await POST(req(), { params })
    await Promise.all(afterCallbacks.map((cb) => cb()))

    expect(runWorkspaceAgentTurn).toHaveBeenCalledWith(
      expect.objectContaining({ ownerUserId: OWNER, startedBy: { via: 'run_now', userId: USER } }),
    )
  })
})

describe('the increment is CAS-guarded, like the cron claim', () => {
  it('guards the write on the last_run_at it observed', async () => {
    const { client, captured } = stubService({ last_run_at: STALE_LAST_RUN, run_count: 4 })
    vi.mocked(authorizeAutomationById).mockResolvedValue({
      ok: true, client, ownerUserId: OWNER, workspaceId: WORKSPACE,
    } as never)

    await POST(req(), { params })

    expect(captured.guard).toEqual(['eq', 'last_run_at', STALE_LAST_RUN])
  })

  it('guards on IS NULL for an automation that has never run', async () => {
    const { client, captured } = stubService({ last_run_at: null, run_count: 0 })
    vi.mocked(authorizeAutomationById).mockResolvedValue({
      ok: true, client, ownerUserId: OWNER, workspaceId: WORKSPACE,
    } as never)

    await POST(req(), { params })

    expect(captured.guard).toEqual(['is', 'last_run_at', null])
  })

  it('REFUSES — and never runs the turn — when a cron tick won the row first', async () => {
    const { client } = stubService({ last_run_at: STALE_LAST_RUN, run_count: 4 }, /* claimWon */ false)
    vi.mocked(authorizeAutomationById).mockResolvedValue({
      ok: true, client, ownerUserId: OWNER, workspaceId: WORKSPACE,
    } as never)

    const res = await POST(req(), { params })
    await Promise.all(afterCallbacks.map((cb) => cb()))

    expect(res.status).toBe(409)
    expect(runWorkspaceAgentTurn).not.toHaveBeenCalled()
  })
})
