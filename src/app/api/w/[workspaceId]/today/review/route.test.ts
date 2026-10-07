/**
 * ENG-539 (ENG-529 U8) — the two weekly-review routes' contracts.
 *
 * One file for both, `today/route.test.ts`'s shape and for its reason: they share a gate, a client
 * and a staff predicate, and two files would be two copies of the same mocks free to drift apart.
 * The store is mocked rather than a PostgREST chain being faked — `weekly-review.ts` has its own
 * tests against a real little database for the arithmetic. What is under test HERE is the boundary:
 * who is refused, what is checked before the store is reached, and which status each refusal is.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const getUserMock = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: getUserMock } }),
}))

const isStaffActorMock = vi.fn(async (..._a: unknown[]) => false)
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return {
    ...actual,
    resolveWorkspaceActor: vi.fn(),
    isStaffActor: (...a: unknown[]) => isStaffActorMock(...a),
  }
})

const loadWeeklyReviewViewMock = vi.fn((..._a: unknown[]): unknown => undefined)
const generateWeeklyReviewForRoutineMock = vi.fn((..._a: unknown[]): unknown => undefined)
vi.mock('@/lib/editorial/weekly-review', async (importOriginal) => ({
  withoutVendorDollars: (await importOriginal<typeof import('@/lib/editorial/weekly-review')>()).withoutVendorDollars,
  loadWeeklyReviewView: (...a: unknown[]) => loadWeeklyReviewViewMock(...a),
  generateWeeklyReviewForRoutine: (...a: unknown[]) => generateWeeklyReviewForRoutineMock(...a),
}))

const getRoutineForWorkspaceMock = vi.fn((..._a: unknown[]): unknown => undefined)
vi.mock('@/lib/editorial/routine-store', () => ({
  getRoutineForWorkspace: (...a: unknown[]) => getRoutineForWorkspaceMock(...a),
}))

import { GET } from './route'
import { POST as runNow } from './run-now/route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WS = '11111111-1111-4111-8111-111111111111'
const USER = 'user-1'
const ROUTINE = '22222222-2222-4222-8222-222222222222'
const params = Promise.resolve({ workspaceId: WS })

const EMPTY_VIEW = {
  hasRoutine: true,
  weekStart: '2026-08-31',
  generatedAt: '2026-09-06T04:00:00.000Z',
  report: { week_start: '2026-08-31' },
  availableWeeks: ['2026-08-31'],
  timezone: 'Asia/Dubai',
}

function authorized(via: 'owner' | 'staff' = 'owner') {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspace: { id: WS } as never,
    client: {} as never,
    workspaceId: WS,
    actorUserId: USER,
    via,
  })
}

function req(url = `https://x/api/w/${WS}/today/review`) {
  return { nextUrl: new URL(url), headers: new Headers() } as never
}

beforeEach(() => {
  vi.clearAllMocks()
  getUserMock.mockResolvedValue({ data: { user: { id: USER } } })
  loadWeeklyReviewViewMock.mockResolvedValue(EMPTY_VIEW)
  getRoutineForWorkspaceMock.mockResolvedValue({
    id: ROUTINE,
    owner_user_id: USER,
    timezone: 'Asia/Dubai',
  })
  generateWeeklyReviewForRoutineMock.mockResolvedValue({
    routineId: ROUTINE,
    workspaceId: WS,
    weekStart: '2026-08-31',
    status: 'replaced',
  })
  isStaffActorMock.mockResolvedValue(false)
})

describe('GET /today/review', () => {
  it('refuses an unauthenticated caller with 401, before it resolves an actor', async () => {
    getUserMock.mockResolvedValue({ data: { user: null } })
    const res = await GET(req(), { params })
    expect(res.status).toBe(401)
    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
  })

  it('refuses a caller who is neither the creator nor staff with 403', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' })
    expect((await GET(req(), { params })).status).toBe(403)
    expect(loadWeeklyReviewViewMock).not.toHaveBeenCalled()
  })

  it('does NOT require the workspace to be live — a report is a read', async () => {
    authorized()
    await GET(req(), { params })
    // The fourth argument carries `requireOnboarded`. A read surface must not be gated on it: the O6
    // gate stops a workspace being DRIVEN, not being looked at.
    const options = vi.mocked(resolveWorkspaceActor).mock.calls[0][3]
    expect(options?.requireOnboarded).not.toBe(true)
  })

  it('passes the ?week= week through to the store', async () => {
    authorized()
    await GET(req(`https://x/api/w/${WS}/today/review?week=2026-08-24`), { params })
    expect(loadWeeklyReviewViewMock).toHaveBeenCalledWith(expect.anything(), {
      workspaceId: WS,
      weekStart: '2026-08-24',
    })
  })

  it('refuses a REPEATED param rather than picking one of them', async () => {
    authorized()
    await GET(req(`https://x/api/w/${WS}/today/review?week=2026-08-24&week=2026-08-31`), { params })
    // `getAll`, not `get`. `get` returns the first, which silently answers a question the caller did
    // not ask — the whole fail-closed rule rides on this line.
    expect(loadWeeklyReviewViewMock).toHaveBeenCalledWith(expect.anything(), {
      workspaceId: WS,
      weekStart: null,
    })
  })

  it('treats an unreadable week as "the latest", not as an error', async () => {
    authorized()
    const res = await GET(req(`https://x/api/w/${WS}/today/review?week=last-week`), { params })
    expect(res.status).toBe(200)
    expect(loadWeeklyReviewViewMock).toHaveBeenCalledWith(expect.anything(), {
      workspaceId: WS,
      weekStart: null,
    })
  })

  it('tells the browser whether the staff button may be drawn, from the RPC', async () => {
    // `via` is NOT the predicate: it short-circuits on the owner path, so a staff member who created
    // the workspace resolves as `'owner'` and would be shown no button at all.
    authorized('owner')
    isStaffActorMock.mockResolvedValue(true)

    const res = await GET(req(), { params })
    expect(await res.json()).toMatchObject({ canGenerate: true })
  })

  it('does not offer the button to a client', async () => {
    authorized('owner')
    const res = await GET(req(), { params })
    expect(await res.json()).toMatchObject({ canGenerate: false })
  })

  it('turns a store failure into a 500 with a sentence, not a stack', async () => {
    authorized()
    loadWeeklyReviewViewMock.mockRejectedValue(new Error('postgrest exploded'))
    const res = await GET(req(), { params })
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Could not load the weekly review.' })
  })
})

describe('POST /today/review/run-now', () => {
  it('refuses an unauthenticated caller with 401', async () => {
    getUserMock.mockResolvedValue({ data: { user: null } })
    expect((await runNow(req(), { params })).status).toBe(401)
  })

  it('refuses a workspace that is not live — this one WRITES', async () => {
    authorized()
    isStaffActorMock.mockResolvedValue(true)
    await runNow(req(), { params })
    const options = vi.mocked(resolveWorkspaceActor).mock.calls[0][3]
    expect(options?.requireOnboarded).toBe(true)
  })

  it('refuses a non-staff caller with 403, even one who owns the workspace', async () => {
    authorized('owner')
    isStaffActorMock.mockResolvedValue(false)

    const res = await runNow(req(), { params })
    expect(res.status).toBe(403)
    expect(generateWeeklyReviewForRoutineMock).not.toHaveBeenCalled()
  })

  it('lets a staff member who created the workspace through', async () => {
    // The exact case `via === 'staff'` would have refused — and the one account this button exists
    // to be tested on.
    authorized('owner')
    isStaffActorMock.mockResolvedValue(true)

    const res = await runNow(req(), { params })
    expect(res.status).toBe(200)
    expect(generateWeeklyReviewForRoutineMock).toHaveBeenCalled()
  })

  it('404s when the workspace has no routine', async () => {
    authorized()
    isStaffActorMock.mockResolvedValue(true)
    getRoutineForWorkspaceMock.mockResolvedValue(null)

    expect((await runNow(req(), { params })).status).toBe(404)
  })

  it('forces a rebuild and does NOT notify', async () => {
    authorized()
    isStaffActorMock.mockResolvedValue(true)

    const res = await runNow(req(), { params })
    const call = generateWeeklyReviewForRoutineMock.mock.calls[0][1] as {
      force?: boolean
      notify?: boolean
      weekStart?: string
    }
    // `force` is what makes it a test button; `notify: false` is what stops it ringing a client's
    // bell for a report they did not ask for. The response says so rather than leaving it assumed.
    expect(call.force).toBe(true)
    expect(call.notify).toBe(false)
    expect(await res.json()).toMatchObject({ notified: false, status: 'replaced' })
  })

  it('reports a failed build as a 500 rather than as a success', async () => {
    authorized()
    isStaffActorMock.mockResolvedValue(true)
    generateWeeklyReviewForRoutineMock.mockResolvedValue({
      routineId: ROUTINE,
      workspaceId: WS,
      weekStart: '2026-08-31',
      status: 'failed',
      reason: 'daily_plans read failed',
    })

    const res = await runNow(req(), { params })
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ detail: 'daily_plans read failed' })
  })
})
