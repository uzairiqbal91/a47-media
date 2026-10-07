/**
 * ENG-533 (ENG-529 U3) — the five Today routes' contracts.
 *
 * One file for all five because they share a gate, a rate limiter and a client, and five files
 * would be five copies of the same mocks free to drift apart. The stores are mocked rather than a
 * PostgREST chain being faked: `plan-store` has its own U1 tests for the CAS semantics, and what is
 * under test here is the BOUNDARY — who is refused, what is checked before the store is reached,
 * and which status each refusal becomes.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const getUserMock = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: getUserMock } }),
  // ENG-912 external gates (forbidIfExternal / assertCanGenerate) ask for a service client. A bare
  // stub has no `rpc`, so getMcCapabilities reports kind 'none': a regular creator, not external.
  createServiceClient: async () => ({}),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})

const loadTodayViewMock = vi.fn((..._a: unknown[]): unknown => undefined)
vi.mock('@/lib/editorial/today-view', () => ({
  loadTodayView: (...args: unknown[]) => loadTodayViewMock(...args),
}))

const setItemDecisionMock = vi.fn((..._a: unknown[]): unknown => undefined)
const confirmPlanMock = vi.fn((..._a: unknown[]): unknown => undefined)
const transitionItemExecutionMock = vi.fn((..._a: unknown[]): unknown => undefined)
const recordEventMock = vi.fn(async (..._a: unknown[]) => true)
const cancelUnexecutedItemsMock = vi.fn((..._a: unknown[]): unknown => undefined)
const getTodayPlanForWorkspaceMock = vi.fn((..._a: unknown[]): unknown => undefined)
vi.mock('@/lib/editorial/plan-store', async (orig) => {
  const actual = await orig<typeof import('@/lib/editorial/plan-store')>()
  return {
    ...actual,
    setItemDecision: (...a: unknown[]) => setItemDecisionMock(...a),
    confirmPlan: (...a: unknown[]) => confirmPlanMock(...a),
    transitionItemExecution: (...a: unknown[]) => transitionItemExecutionMock(...a),
    recordEvent: (...a: unknown[]) => recordEventMock(...a),
    cancelUnexecutedItems: (...a: unknown[]) => cancelUnexecutedItemsMock(...a),
    getTodayPlanForWorkspace: (...a: unknown[]) => getTodayPlanForWorkspaceMock(...a),
  }
})

const getRoutineForWorkspaceMock = vi.fn((..._a: unknown[]): unknown => undefined)
const setRoutineStatusMock = vi.fn((..._a: unknown[]): unknown => undefined)
vi.mock('@/lib/editorial/routine-store', () => ({
  getRoutineForWorkspace: (...a: unknown[]) => getRoutineForWorkspaceMock(...a),
  setRoutineStatus: (...a: unknown[]) => setRoutineStatusMock(...a),
}))

const notifyRoutineMock = vi.fn(async (..._a: unknown[]) => {})
vi.mock('@/lib/editorial/notify', () => ({
  notifyRoutine: (...a: unknown[]) => notifyRoutineMock(...a),
}))

const supplyItemFootageMock = vi.fn((..._a: unknown[]): unknown => undefined)
vi.mock('@/lib/editorial/footage-supply', () => ({
  supplyItemFootage: (...a: unknown[]) => supplyItemFootageMock(...a),
  FOOTAGE_EDITABLE_FROM: ['pending', 'held', 'queued'],
}))

const withdrawApprovalFromPlanMock = vi.fn(async (..._a: unknown[]) => ({ withdrawn: false, reason: 'not_found' }))
vi.mock('@/lib/editorial/sweep/approve-from-plan', () => ({
  withdrawApprovalFromPlan: (...a: unknown[]) => withdrawApprovalFromPlanMock(...a),
}))

import { GET } from './route'
import { POST as decide } from './decide/route'
import { POST as confirm } from './confirm/route'
import { POST as drop } from './items/[itemId]/drop/route'
import { POST as footage } from './items/[itemId]/footage/route'
import { POST as pause } from './routine/pause/route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WS = '11111111-1111-4111-8111-111111111111'
const OTHER_WS = '99999999-9999-4999-8999-999999999999'
const PLAN = '33333333-3333-4333-8333-333333333333'
const ITEM = '55555555-5555-4555-8555-555555555555'
const USER = 'user-1'
const ROUTINE = '22222222-2222-4222-8222-222222222222'

const params = Promise.resolve({ workspaceId: WS })
const itemParams = Promise.resolve({ workspaceId: WS, itemId: ITEM })

/**
 * A PostgREST-shaped double whose `maybeSingle` answers per table.
 *
 * The routes each re-read a row to scope it to the authorised workspace BEFORE the store is
 * reached, and that read is exactly what several cases below are about — so it has to be real
 * enough to return "no such row".
 */
function makeClient(rows: Record<string, unknown>) {
  const filters: Record<string, unknown> = {}
  let table = ''
  const builder: Record<string, unknown> = {}
  builder.from = (t: string) => {
    table = t
    return builder
  }
  builder.select = () => builder
  builder.eq = (column: string, value: unknown) => {
    filters[`${table}.${column}`] = value
    return builder
  }
  builder.in = () => builder
  builder.is = () => builder
  builder.limit = () => builder
  builder.maybeSingle = async () => ({ data: rows[table] ?? null, error: null })
  builder.update = () => builder
  builder.insert = async () => ({ error: null })
  const uploads: Array<{ bucket: string; path: string }> = []
  builder.storage = {
    from: (bucket: string) => ({
      upload: async (path: string) => {
        uploads.push({ bucket, path })
        return { error: null }
      },
      createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://storage.test/${bucket}/${path}?token=t` }, error: null }),
    }),
  }
  builder.__uploads = uploads
  builder.__filters = filters
  return builder
}

function authorized(rows: Record<string, unknown> = {}) {
  const client = makeClient(rows)
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspace: { id: WS } as never,
    client: client as never,
    workspaceId: WS,
    actorUserId: USER,
    via: 'owner',
  })
  return client
}

function jsonReq(body: unknown, url = `https://x/api/w/${WS}/today`) {
  return {
    json: async () => body,
    headers: new Headers({ 'content-type': 'application/json' }),
    nextUrl: new URL(url),
  } as never
}

beforeEach(() => {
  vi.clearAllMocks()
  getUserMock.mockResolvedValue({ data: { user: { id: USER } } })
  loadTodayViewMock.mockResolvedValue({ routine: null })
  getRoutineForWorkspaceMock.mockResolvedValue({ id: ROUTINE, owner_user_id: USER, silence_cap: 3 })
})

describe('every route refuses an unauthenticated caller with 401', () => {
  it('does so before it reads a body or resolves an actor', async () => {
    getUserMock.mockResolvedValue({ data: { user: null } })

    expect((await GET(jsonReq(null), { params })).status).toBe(401)
    expect((await decide(jsonReq({}), { params })).status).toBe(401)
    expect((await confirm(jsonReq({}), { params })).status).toBe(401)
    expect((await drop(jsonReq({}), { params: itemParams })).status).toBe(401)
    expect((await footage(jsonReq({}), { params: itemParams })).status).toBe(401)
    expect((await pause(jsonReq({}), { params })).status).toBe(401)

    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
  })
})

describe('every route refuses a non-member with 403', () => {
  it('collapses "not authorized" and "not found" to one body, so ids stay un-enumerable', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' })
    const res = await decide(jsonReq({ planId: PLAN, itemId: ITEM, decision: 'keep' }), { params })
    expect(res.status).toBe(403)

    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'workspace_not_found' })
    const missing = await decide(jsonReq({ planId: PLAN, itemId: ITEM, decision: 'keep' }), { params })
    expect(missing.status).toBe(403)
    expect(await missing.json()).toEqual(await res.json())
  })
})

describe('GET /today', () => {
  it('is NOT gated on go-live — a read never is', async () => {
    authorized()
    const res = await GET(jsonReq(null), { params })
    expect(res.status).toBe(200)
    // The O6 gate's own contract: "a workspace that has not gone live must not be DRIVEN … Read
    // surfaces are NOT gated."
    expect(vi.mocked(resolveWorkspaceActor).mock.calls[0][3]).toBeUndefined()
  })

  it('passes a valid ?date= through to the loader', async () => {
    authorized()
    await GET(jsonReq(null, `https://x/api/w/${WS}/today?date=2026-09-04`), { params })
    expect(loadTodayViewMock.mock.calls[0][1]).toMatchObject({ date: '2026-09-04' })
  })

  it('treats a REPEATED ?date= as no date rather than picking one', async () => {
    // `searchParams.get` would return the first. The live card — with a deadline an hour away — is
    // the one thing a client must never be shown a stale substitute for.
    authorized()
    await GET(jsonReq(null, `https://x/api/w/${WS}/today?date=2026-09-04&date=2026-09-03`), { params })
    expect(loadTodayViewMock.mock.calls[0][1]).toMatchObject({ date: null })
  })

  it('treats an impossible date as no date', async () => {
    authorized()
    await GET(jsonReq(null, `https://x/api/w/${WS}/today?date=2026-02-31`), { params })
    expect(loadTodayViewMock.mock.calls[0][1]).toMatchObject({ date: null })
  })

  it('answers 500, not 200-with-nothing, when the store throws', async () => {
    authorized()
    loadTodayViewMock.mockRejectedValue(new Error('boom'))
    expect((await GET(jsonReq(null), { params })).status).toBe(500)
  })
})

describe('POST /today/decide', () => {
  const body = { planId: PLAN, itemId: ITEM, decision: 'drop' as const }

  it('is gated on go-live, because it writes', async () => {
    authorized({ daily_plan_items: { id: ITEM, plan_id: PLAN, client_workspace_id: WS } })
    setItemDecisionMock.mockResolvedValue({ ok: true, item: { id: ITEM } })
    await decide(jsonReq(body), { params })
    expect(vi.mocked(resolveWorkspaceActor).mock.calls[0][3]).toMatchObject({ requireOnboarded: true })
  })

  it('422s a malformed body without touching the store', async () => {
    authorized()
    const res = await decide(jsonReq({ planId: PLAN, itemId: ITEM, decision: 'maybe' }), { params })
    expect(res.status).toBe(400)
    expect(setItemDecisionMock).not.toHaveBeenCalled()
  })

  it('404s an item that is not in THIS workspace, before the store sees it', async () => {
    // The store's guards are about the LIFECYCLE, not about who owns the row. Without this scope
    // check an item id from a neighbouring workspace's plan reaches it.
    authorized({ daily_plan_items: null })
    const res = await decide(jsonReq(body), { params })
    expect(res.status).toBe(404)
    expect(setItemDecisionMock).not.toHaveBeenCalled()
  })

  it('scopes the lookup by workspace AND by the named plan', async () => {
    const client = authorized({ daily_plan_items: { id: ITEM, plan_id: PLAN, client_workspace_id: WS } })
    setItemDecisionMock.mockResolvedValue({ ok: true, item: { id: ITEM } })
    await decide(jsonReq(body), { params })

    const filters = (client as unknown as { __filters: Record<string, unknown> }).__filters
    expect(filters['daily_plan_items.client_workspace_id']).toBe(WS)
    expect(filters['daily_plan_items.plan_id']).toBe(PLAN)
    expect(filters['daily_plan_items.client_workspace_id']).not.toBe(OTHER_WS)
  })

  it('turns `plan_not_proposed` into a 409 that says the day moved on', async () => {
    authorized({ daily_plan_items: { id: ITEM, plan_id: PLAN, client_workspace_id: WS } })
    setItemDecisionMock.mockResolvedValue({ ok: false, reason: 'plan_not_proposed' })

    const res = await decide(jsonReq(body), { params })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/already locked in/)
  })

  it('turns a taken backup into a 409 and a missing one into a 422', async () => {
    authorized({ daily_plan_items: { id: ITEM, plan_id: PLAN, client_workspace_id: WS } })

    setItemDecisionMock.mockResolvedValue({ ok: false, reason: 'backup_unavailable' })
    expect((await decide(jsonReq(body), { params })).status).toBe(409)

    setItemDecisionMock.mockResolvedValue({ ok: false, reason: 'backup_required' })
    expect((await decide(jsonReq(body), { params })).status).toBe(422)
  })

  it('records the actor as the AUTHORISED human, never the caller-supplied one', async () => {
    authorized({ daily_plan_items: { id: ITEM, plan_id: PLAN, client_workspace_id: WS } })
    setItemDecisionMock.mockResolvedValue({ ok: true, item: { id: ITEM } })

    await decide(jsonReq({ ...body, actorUserId: 'somebody-else' }), { params })
    expect(setItemDecisionMock.mock.calls[0][1]).toMatchObject({ actorUserId: USER })
  })
})

describe('POST /today/confirm', () => {
  it('confirms as a HUMAN, with the routine’s own silence cap', async () => {
    authorized({ daily_plans: { id: PLAN } })
    confirmPlanMock.mockResolvedValue({ confirmed: true, plan: {}, queued: [], held: [], repaired: false })

    const res = await confirm(jsonReq({ planId: PLAN }), { params })
    expect(res.status).toBe(200)
    // `kind` is a LITERAL here. The 11:00 sweep is the only caller that ever passes 'silence'.
    expect(confirmPlanMock.mock.calls[0][1]).toMatchObject({
      kind: 'human',
      actorUserId: USER,
      silenceCap: 3,
    })
  })

  it('404s a plan belonging to another routine, before confirmPlan sees it', async () => {
    authorized({ daily_plans: null })
    const res = await confirm(jsonReq({ planId: PLAN }), { params })
    expect(res.status).toBe(404)
    expect(confirmPlanMock).not.toHaveBeenCalled()
  })

  it('409s a second confirm', async () => {
    authorized({ daily_plans: { id: PLAN } })
    confirmPlanMock.mockResolvedValue({ confirmed: false, reason: 'not_proposed' })

    const res = await confirm(jsonReq({ planId: PLAN }), { params })
    expect(res.status).toBe(409)
    expect(notifyRoutineMock).not.toHaveBeenCalled()
  })

  it('reports a REPAIR as a 200 — from where the client sits, it confirmed', async () => {
    authorized({ daily_plans: { id: PLAN } })
    confirmPlanMock.mockResolvedValue({ confirmed: true, plan: {}, queued: [{}], held: [], repaired: true })

    const res = await confirm(jsonReq({ planId: PLAN }), { params })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ confirmed: true, repaired: true })
  })

  it('notifies HELD rather than CONFIRMED when anything was held', async () => {
    authorized({ daily_plans: { id: PLAN } })
    confirmPlanMock.mockResolvedValue({
      confirmed: true, plan: {}, queued: [{}], held: [{}], repaired: false,
    })

    await confirm(jsonReq({ planId: PLAN }), { params })
    expect(notifyRoutineMock.mock.calls[0][1]).toMatchObject({
      type: 'morning_card_held',
      // The routine's OWNER, who may not be the person who tapped Confirm.
      ownerUserId: USER,
      href: `/w/${WS}/today`,
      planId: PLAN,
    })
  })
})

describe('POST /today/items/[itemId]/drop', () => {
  it('refuses to touch a published piece', async () => {
    // A piece on the client's Instagram cannot be un-published by a status column, and recording
    // it as cancelled would make the weekly review under-count what the account actually posted.
    authorized({
      daily_plan_items: { id: ITEM, plan_id: PLAN, client_workspace_id: WS, execution_status: 'published' },
    })
    const res = await drop(jsonReq({}), { params: itemParams })
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('already_published')
    expect(transitionItemExecutionMock).not.toHaveBeenCalled()
    expect(withdrawApprovalFromPlanMock).not.toHaveBeenCalled()
  })

  it('names every pre-publish state as droppable — including `held`', async () => {
    authorized({
      daily_plan_items: { id: ITEM, plan_id: PLAN, client_workspace_id: WS, execution_status: 'making' },
    })
    transitionItemExecutionMock.mockResolvedValue({ id: ITEM })

    await drop(jsonReq({}), { params: itemParams })
    const call = transitionItemExecutionMock.mock.calls[0][1] as { from: string[]; to: string }
    expect(call.to).toBe('cancelled')
    // `held` is droppable: a held piece is waiting for a person, and "no thanks" is an answer.
    expect(call.from).toContain('held')
    expect(call.from).toContain('publishing')
    expect(call.from).not.toContain('published')
    expect(call.from).not.toContain('failed')
    expect(call.from).not.toContain('cancelled')
  })

  it('treats a CAS no-op as a 409, never as a success', async () => {
    // Reporting success for a no-op tells a client a piece was stopped that is at that moment
    // going out. The null return is the whole point of the CAS.
    authorized({
      daily_plan_items: { id: ITEM, plan_id: PLAN, client_workspace_id: WS, execution_status: 'scheduled' },
    })
    transitionItemExecutionMock.mockResolvedValue(null)

    const res = await drop(jsonReq({}), { params: itemParams })
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('already_gone')
    expect(recordEventMock).not.toHaveBeenCalled()
    expect(withdrawApprovalFromPlanMock).not.toHaveBeenCalled()
  })

  it('writes an audit row when it really did stop something', async () => {
    authorized({
      daily_plan_items: { id: ITEM, plan_id: PLAN, client_workspace_id: WS, execution_status: 'queued', headline: 'H' },
    })
    transitionItemExecutionMock.mockResolvedValue({ id: ITEM })

    await drop(jsonReq({}), { params: itemParams })
    expect(recordEventMock.mock.calls[0][1]).toMatchObject({
      eventType: 'cancelled',
      actorKind: 'human',
      actorUserId: USER,
    })
    expect(withdrawApprovalFromPlanMock).not.toHaveBeenCalled()
  })

  it('withdraws the plan stamp after a successful drop of a made piece', async () => {
    authorized({
      daily_plan_items: {
        id: ITEM,
        plan_id: PLAN,
        client_workspace_id: WS,
        execution_status: 'made',
        headline: 'H',
        content_output_id: 'out-1',
      },
    })
    transitionItemExecutionMock.mockResolvedValue({ id: ITEM })
    withdrawApprovalFromPlanMock.mockResolvedValue({ withdrawn: true })

    const res = await drop(jsonReq({}), { params: itemParams })
    expect(res.status).toBe(200)
    expect(withdrawApprovalFromPlanMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        planId: PLAN,
        itemId: ITEM,
        workspaceId: WS,
        contentOutputId: 'out-1',
        actorUserId: USER,
      }),
    )
  })

  it('does not touch content_outputs when the piece was never made', async () => {
    authorized({
      daily_plan_items: {
        id: ITEM,
        plan_id: PLAN,
        client_workspace_id: WS,
        execution_status: 'queued',
        headline: 'H',
        content_output_id: null,
      },
    })
    transitionItemExecutionMock.mockResolvedValue({ id: ITEM })

    await drop(jsonReq({}), { params: itemParams })
    expect(withdrawApprovalFromPlanMock).not.toHaveBeenCalled()
  })
})

describe('POST /today/items/[itemId]/footage', () => {
  it('records a pasted link and never fetches it', async () => {
    authorized()
    supplyItemFootageMock.mockResolvedValue({ ok: true, item: { id: ITEM } })

    const res = await footage(jsonReq({ clipUrl: 'https://example.com/c.mp4' }), { params: itemParams })
    expect(res.status).toBe(200)
    expect(supplyItemFootageMock.mock.calls[0][1]).toMatchObject({
      clipUrl: 'https://example.com/c.mp4',
      clipStoragePath: null,
      actorUserId: USER,
    })
  })

  it('refuses a link that is not http(s)', async () => {
    authorized()
    const res = await footage(jsonReq({ clipUrl: 'javascript:alert(1)' }), { params: itemParams })
    expect(res.status).toBe(400)
    expect(supplyItemFootageMock).not.toHaveBeenCalled()
  })

  it('409s once the piece is already being made', async () => {
    authorized()
    supplyItemFootageMock.mockResolvedValue({ ok: false, reason: 'too_late' })

    const res = await footage(jsonReq({ clipUrl: 'https://example.com/c.mp4' }), { params: itemParams })
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('too_late')
  })

  it('404s an item that is not in this workspace', async () => {
    authorized()
    supplyItemFootageMock.mockResolvedValue({ ok: false, reason: 'item_not_found' })

    const res = await footage(jsonReq({ clipUrl: 'https://example.com/c.mp4' }), { params: itemParams })
    expect(res.status).toBe(404)
  })

  describe('ENG-569 — clips live in the video bucket', () => {
    const MP4_HEAD = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(32)])
    const UPLOADED = `agent-chat-video/${WS}/22222222-2222-4222-8222-222222222222.mov`

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('a small multipart upload is stored in agent-chat-video, not the images-only bucket', async () => {
      const client = authorized()
      supplyItemFootageMock.mockResolvedValue({ ok: true, item: { id: ITEM } })
      const form = new FormData()
      form.append('file', new File([MP4_HEAD], 'clip.mp4', { type: 'video/mp4' }))
      // jsdom cannot parse a multipart body, so the request hands the route its parsed form.
      const multipart = {
        headers: { get: (h: string) => (h === 'content-type' ? 'multipart/form-data; boundary=x' : null) },
        formData: async () => form,
      }
      const res = await footage(multipart as never, { params: itemParams })
      expect(res.status).toBe(200)
      const uploads = (client as { __uploads: Array<{ bucket: string }> }).__uploads
      expect(uploads.map((u) => u.bucket)).toEqual(['agent-chat-video'])
      expect((supplyItemFootageMock.mock.calls[0][1] as { clipStoragePath: string }).clipStoragePath).toMatch(/^agent-chat-video\//)
    })

    it('records a clip the browser uploaded directly, after checking its bytes are a video', async () => {
      authorized()
      supplyItemFootageMock.mockResolvedValue({ ok: true, item: { id: ITEM } })
      vi.stubGlobal('fetch', vi.fn(async () => new Response(MP4_HEAD, { status: 206 })))
      const res = await footage(jsonReq({ clipStoragePath: UPLOADED }), { params: itemParams })
      expect(res.status).toBe(200)
      expect(supplyItemFootageMock.mock.calls[0][1]).toMatchObject({ clipUrl: null, clipStoragePath: UPLOADED })
    })

    it('refuses another workspace\'s upload, and a path in any other bucket', async () => {
      authorized()
      const other = `agent-chat-video/33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222.mp4`
      expect((await footage(jsonReq({ clipStoragePath: other }), { params: itemParams })).status).toBe(400)
      const wrongBucket = `agent-chat-attachments/${WS}/22222222-2222-4222-8222-222222222222.mp4`
      expect((await footage(jsonReq({ clipStoragePath: wrongBucket }), { params: itemParams })).status).toBe(400)
      expect(supplyItemFootageMock).not.toHaveBeenCalled()
    })

    it('refuses an uploaded file whose bytes are not a video', async () => {
      authorized()
      vi.stubGlobal('fetch', vi.fn(async () => new Response(Buffer.from('<html>not a video</html>'), { status: 206 })))
      const res = await footage(jsonReq({ clipStoragePath: UPLOADED }), { params: itemParams })
      expect(res.status).toBe(400)
      expect(supplyItemFootageMock).not.toHaveBeenCalled()
    })

    it('refuses a body that sends both a link and an upload', async () => {
      authorized()
      const res = await footage(jsonReq({ clipUrl: 'https://example.com/c.mp4', clipStoragePath: UPLOADED }), { params: itemParams })
      expect(res.status).toBe(400)
    })
  })
})

describe('POST /today/routine/pause', () => {
  it('stops TODAY as well as tomorrow', async () => {
    // A client who pauses at 10:00 because they are boarding would otherwise watch three pieces go
    // out at 11:00 anyway.
    authorized()
    setRoutineStatusMock.mockResolvedValue({ id: ROUTINE, status: 'paused' })
    getTodayPlanForWorkspaceMock.mockResolvedValue({
      today: { plan: { id: PLAN, status: 'proposed' } },
    })
    cancelUnexecutedItemsMock.mockResolvedValue({ plan: {}, cancelledItems: [{}, {}], inFlightItems: [] })

    const res = await pause(jsonReq({ paused: true, reason: 'Boarding' }), { params })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      cancelledItems: 2,
      stillPublishing: 0,
      message: 'Paused — 2 pieces stopped.',
    })
    expect(cancelUnexecutedItemsMock.mock.calls[0][2]).toMatch(/Routine paused: Boarding/)
  })

  it('SAYS SO when a piece was already being posted and could not be taken back', async () => {
    // ENG-534. `cancelUnexecutedItems` deliberately leaves a `publishing` row alone — the post may be
    // live this second. Reporting "3 pieces stopped" while one of them is on its way to the client's
    // account is the same lie whether a status column tells it or a response does.
    authorized()
    setRoutineStatusMock.mockResolvedValue({ id: ROUTINE, status: 'paused' })
    getTodayPlanForWorkspaceMock.mockResolvedValue({ today: { plan: { id: PLAN, status: 'executing' } } })
    cancelUnexecutedItemsMock.mockResolvedValue({ plan: {}, cancelledItems: [{}], inFlightItems: [{}] })

    const res = await pause(jsonReq({ paused: true }), { params })
    expect(await res.json()).toMatchObject({
      cancelledItems: 1,
      stillPublishing: 1,
      message: 'Paused — 1 piece stopped. 1 piece was already being posted and will finish.',
    })
  })

  it('does NOT cancel anything on a resume', async () => {
    // A cancelled piece is a decision that was recorded and acted on. Reviving it republishes work
    // the client stopped.
    authorized()
    setRoutineStatusMock.mockResolvedValue({ id: ROUTINE, status: 'active' })
    getTodayPlanForWorkspaceMock.mockResolvedValue({ today: { plan: { id: PLAN, status: 'confirmed' } } })

    await pause(jsonReq({ paused: false }), { params })
    expect(cancelUnexecutedItemsMock).not.toHaveBeenCalled()
    expect(recordEventMock.mock.calls[0][1]).toMatchObject({ eventType: 'resumed' })
  })

  it('reads the live plan ONCE, before the cancel that would hide it', async () => {
    // `cancelUnexecutedItems` moves the plan to `cancelled`, and the fallback arm of
    // `getTodayPlanForWorkspace` only looks at NON-terminal plans — so a re-read afterwards would
    // lose the plan and the `paused` event would have nothing to attach to.
    authorized()
    setRoutineStatusMock.mockResolvedValue({ id: ROUTINE, status: 'paused' })
    getTodayPlanForWorkspaceMock.mockResolvedValue({ today: { plan: { id: PLAN, status: 'proposed' } } })
    cancelUnexecutedItemsMock.mockResolvedValue({ plan: {}, cancelledItems: [], inFlightItems: [] })

    await pause(jsonReq({ paused: true }), { params })
    expect(getTodayPlanForWorkspaceMock).toHaveBeenCalledTimes(1)
    expect(recordEventMock.mock.calls[0][1]).toMatchObject({ eventType: 'paused', planId: PLAN })
  })

  it('404s an archived routine rather than reporting a switch that did nothing', async () => {
    authorized()
    setRoutineStatusMock.mockResolvedValue(null)

    const res = await pause(jsonReq({ paused: true }), { params })
    expect(res.status).toBe(404)
    expect((await res.json()).error).toMatch(/switched off for good/)
  })

  it('404s a workspace with no routine at all', async () => {
    authorized()
    getRoutineForWorkspaceMock.mockResolvedValue(null)

    expect((await pause(jsonReq({ paused: true }), { params })).status).toBe(404)
    expect(setRoutineStatusMock).not.toHaveBeenCalled()
  })

  it('400s a malformed body', async () => {
    authorized()
    expect((await pause(jsonReq({ paused: 'yes' }), { params })).status).toBe(400)
  })
})
