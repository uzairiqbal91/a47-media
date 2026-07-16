/**
 * `POST /api/automations` — the quota, and the bug that made the Clients product unreachable.
 *
 * ─── What was wrong ───
 *
 * `MAX_AUTOMATIONS = 4` is a SELF-SERVE plan limit. The check counted **every** automation the
 * user owns:
 *
 *     .select('*', { count: 'exact', head: true }).eq('publisher_id', user.id)
 *
 * — including client work. So an operator with four self-serve automations could serve **zero
 * clients**, and the platform could serve at most four clients per operator no matter how many it
 * onboarded. The error even told them to "delete an existing automation" — i.e. to give up their
 * own content in order to onboard a client.
 *
 * Measured in production the day it was found: **12 automations, all self-serve, 0 bound to a
 * client** — against 9 client workspaces that each needed at least one. This quota check is why
 * `content_outputs.client_workspace_id` had **0 writers out of 1,501 rows**. The FK, the workspace
 * feed, the Mission Control exception queue and the compliance gate were all sitting behind it.
 *
 * The first person to try to create a client automation hit it immediately. Nobody had tried
 * before.
 *
 * ─── The fix ───
 *
 * Two budgets, because they are two different things: self-serve is per USER, client work is per
 * WORKSPACE. The test that matters is the first one below.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (importOriginal) => ({
  // Keep the REAL requireOnboarded; stub only the lookup + error mapper.
  ...(await importOriginal<typeof import('@/lib/workspace/resolve-workspace-actor')>()),
  resolveWorkspaceActor: vi.fn(),
  workspaceActorErrorResponse: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { POST } from '@/app/api/automations/route'

const USER = '11111111-1111-4111-8111-111111111111'
const CLIENT_A = '22222222-2222-4222-8222-222222222222'
const CLIENT_B = '33333333-3333-4333-8333-333333333333'

const getUser = vi.fn()
const insertMock = vi.fn()

/**
 * A Supabase double that models the two count shapes the route can issue, and — crucially —
 * PostgREST's NULL semantics.
 *
 * `.eq('client_workspace_id', null)` matches NOTHING in PostgREST (it emits `col=eq.null`), which
 * is why the route must use `.is()`. The double honours that distinction, so a regression back to
 * `.eq` would count zero self-serve automations and the cap would silently stop firing — and this
 * suite would catch it.
 */
function stubDb(rows: Array<{ publisher_id: string; client_workspace_id: string | null }>) {
  const from = (table: string) => {
    // The route also validates that format_spec_id and lens_id exist (and that the lens is the
    // caller's, un-archived). Those are not what this suite is about — resolve them and move on.
    if (table === 'format_specs' || table === 'lenses') {
      const ok: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'is']) ok[m] = () => ok
      ok.single = async () => ({ data: { id: 'ok' }, error: null })
      return ok
    }
    if (table !== 'automations') throw new Error(`unexpected table ${table}`)
    let filtered = [...rows]
    const b: Record<string, unknown> = {}
    b.select = () => b
    b.eq = (col: string, val: unknown) => {
      // PostgREST: `eq.null` matches nothing. Model it, do not paper over it.
      if (val === null) {
        filtered = []
        return b
      }
      filtered = filtered.filter((r) => (r as Record<string, unknown>)[col] === val)
      return b
    }
    b.is = (col: string, val: unknown) => {
      filtered = filtered.filter((r) => (r as Record<string, unknown>)[col] === val)
      return b
    }
    b.insert = (payload: unknown) => {
      insertMock(payload)
      return {
        select: () => ({
          single: async () => ({ data: { id: 'new-automation', ...(payload as object) }, error: null }),
        }),
      }
    }
    b.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve({ count: filtered.length, data: filtered, error: null }).then(resolve)
    return b
  }
  return { from, auth: { getUser } }
}

function req(body: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/automations', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Daily roundup',
      schedule_type: 'daily',
      schedule_time: '09:00',
      format_spec_id: 'fmt-1',
      lens_id: 'lens-1',
      ...body,
    }),
  })
}

/** N self-serve automations owned by USER. */
const selfServe = (n: number) =>
  Array.from({ length: n }, () => ({ publisher_id: USER, client_workspace_id: null }))

/** N automations bound to a client. */
const forClient = (n: number, ws: string) =>
  Array.from({ length: n }, () => ({ publisher_id: USER, client_workspace_id: ws }))

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: USER } } })
  vi.mocked(resolveWorkspaceActor).mockImplementation(
    // O6: the route now reads actor.workspace.onboarding_status via requireOnboarded — an onboarded
    // (or grandfathered) client passes the gate.
    async (workspaceId: string) =>
      ({ ok: true, workspaceId, workspace: { onboarding_status: 'onboarded' } }) as never,
  )
})

describe('the bug: the self-serve cap made the Clients product unreachable', () => {
  it('a user AT the self-serve cap CAN still create a client automation', async () => {
    // THE regression test. Four self-serve automations — exactly the state that blocked the first
    // person who tried this in production. Client work must not be charged to that budget.
    vi.mocked(createClient).mockResolvedValue(stubDb(selfServe(4)) as never)

    const res = await POST(req({ client_workspace_id: CLIENT_A }))

    expect(res.status).toBe(200)
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({ client_workspace_id: CLIENT_A, publisher_id: USER }),
    )
  })

  it('even a user WAY over the self-serve cap can serve clients', async () => {
    vi.mocked(createClient).mockResolvedValue(stubDb(selfServe(12)) as never)

    const res = await POST(req({ client_workspace_id: CLIENT_A }))

    expect(res.status).toBe(200)
  })
})

describe('the self-serve budget still holds', () => {
  it('REFUSES a 5th self-serve automation', async () => {
    vi.mocked(createClient).mockResolvedValue(stubDb(selfServe(4)) as never)

    const res = await POST(req({}))

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining('Maximum 4'),
    })
    expect(insertMock).not.toHaveBeenCalled()
  })

  it('ALLOWS a 4th self-serve automation', async () => {
    vi.mocked(createClient).mockResolvedValue(stubDb(selfServe(3)) as never)

    const res = await POST(req({}))

    expect(res.status).toBe(200)
  })

  it('client work does NOT eat the self-serve budget', async () => {
    // 3 self-serve + 9 client-bound. The self-serve count must see 3, not 12.
    vi.mocked(createClient).mockResolvedValue(
      stubDb([...selfServe(3), ...forClient(9, CLIENT_A)]) as never,
    )

    const res = await POST(req({}))

    expect(res.status).toBe(200)
  })
})

describe('the client budget is PER WORKSPACE, not per creator', () => {
  it('REFUSES a 5th automation on the SAME client', async () => {
    vi.mocked(createClient).mockResolvedValue(stubDb(forClient(4, CLIENT_A)) as never)

    const res = await POST(req({ client_workspace_id: CLIENT_A }))

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining('This client already has the maximum'),
    })
    expect(insertMock).not.toHaveBeenCalled()
  })

  it('a FULL client does not block a DIFFERENT client', async () => {
    vi.mocked(createClient).mockResolvedValue(stubDb(forClient(4, CLIENT_A)) as never)

    const res = await POST(req({ client_workspace_id: CLIENT_B }))

    expect(res.status).toBe(200)
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({ client_workspace_id: CLIENT_B }),
    )
  })

  it('counts a client’s automations regardless of WHICH staff member created them', async () => {
    // Two staff working the same client must not stack two budgets on it. The count is keyed on
    // the workspace alone — no publisher_id filter.
    const OTHER_STAFF = '44444444-4444-4444-8444-444444444444'
    vi.mocked(createClient).mockResolvedValue(
      stubDb([
        { publisher_id: OTHER_STAFF, client_workspace_id: CLIENT_A },
        { publisher_id: OTHER_STAFF, client_workspace_id: CLIENT_A },
        { publisher_id: USER, client_workspace_id: CLIENT_A },
        { publisher_id: USER, client_workspace_id: CLIENT_A },
      ]) as never,
    )

    const res = await POST(req({ client_workspace_id: CLIENT_A }))

    expect(res.status).toBe(400)
  })
})

describe('authorization still gates the client budget', () => {
  it('a caller who may not act in the workspace is refused BEFORE any quota is consulted', async () => {
    vi.mocked(createClient).mockResolvedValue(stubDb([]) as never)
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: false,
      reason: 'not_authorized',
    } as never)
    const { workspaceActorErrorResponse } = await import('@/lib/workspace/resolve-workspace-actor')
    vi.mocked(workspaceActorErrorResponse).mockReturnValue(
      new Response(JSON.stringify({ error: 'denied' }), { status: 403 }) as never,
    )

    const res = await POST(req({ client_workspace_id: CLIENT_A }))

    expect(res.status).toBe(403)
    expect(insertMock).not.toHaveBeenCalled()
  })
})
