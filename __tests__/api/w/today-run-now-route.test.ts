/**
 * POST /api/w/[workspaceId]/today/run-now — ENG-532.
 *
 * The manual door onto the morning run. What matters here is not the planning (that has its own
 * tests) but the guards around it: this route spends credits on live searches and writes a
 * client-facing card, so it must be authorized as a side-effecting route, rate limited, and honest
 * when today is already planned.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(async () => ({
    rpc: async (name: string) => {
      if (name === 'is_staff') return { data: false, error: null }
      if (name === 'get_allowlisted_workspaces') return { data: [], error: null }
      return { data: null, error: null }
    },
    auth: {
      admin: {
        getUserById: async () => ({ data: { user: { email: 'owner@example.com' } }, error: null }),
      },
    },
  })),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  // ENG-614 — "is this person staff" is the RPC, not `via`; a non-staff owner by default.
  isStaffActor: vi.fn(async () => false),
  resolveWorkspaceActor: vi.fn(),
  workspaceActorErrorResponse: vi.fn(
    () => new Response(JSON.stringify({ error: 'denied' }), { status: 403 }),
  ),
}))
vi.mock('@/lib/editorial/routine-store', () => ({ getRoutineForWorkspace: vi.fn() }))
vi.mock('@/lib/editorial/plan-store', () => ({ getPlanWithItems: vi.fn() }))
vi.mock('@/lib/editorial/morning-run', () => ({ runMorningPlan: vi.fn() }))

import { createClient } from '@/lib/supabase/server'
import { isStaffActor, resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { getRoutineForWorkspace } from '@/lib/editorial/routine-store'
import { getPlanWithItems } from '@/lib/editorial/plan-store'
import { runMorningPlan } from '@/lib/editorial/morning-run'
import { __resetRateLimitForTests } from '@/lib/api/rate-limit'
import { POST } from '@/app/api/w/[workspaceId]/today/run-now/route'

const WS = 'ws-1'
const USER = 'user-1'
const getUser = vi.fn()

const ROUTINE = {
  id: 'routine-1',
  client_workspace_id: WS,
  owner_user_id: USER,
  status: 'active',
  timezone: 'Asia/Dubai',
  morning_time: '08:30:00',
  deadline_time: '11:00:00',
}

function request(body: unknown = {}) {
  return new NextRequest('http://localhost/api/w/ws-1/today/run-now', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}

const params = { params: Promise.resolve({ workspaceId: WS }) }

beforeEach(() => {
  vi.clearAllMocks()
  __resetRateLimitForTests()
  getUser.mockResolvedValue({ data: { user: { id: USER } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  vi.mocked(isStaffActor).mockResolvedValue(false)
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspaceId: WS,
    actorUserId: USER,
    via: 'owner',
    client: {} as never,
    workspace: {} as never,
  } as never)
  vi.mocked(getRoutineForWorkspace).mockResolvedValue(ROUTINE as never)
  vi.mocked(getPlanWithItems).mockResolvedValue(null)
  vi.mocked(runMorningPlan).mockResolvedValue({
    outcome: 'proposed',
    planId: 'plan-1',
    planDate: '2026-09-07',
    summary: { picks: 2 },
  } as never)
})

describe('POST run-now — authorization', () => {
  it('401s without a session', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    expect((await POST(request(), params)).status).toBe(401)
    expect(runMorningPlan).not.toHaveBeenCalled()
  })

  it('resolves the actor with requireOnboarded — it spends credits and writes a card', async () => {
    await POST(request(), params)
    expect(vi.mocked(resolveWorkspaceActor).mock.calls[0][3]).toEqual({ requireOnboarded: true })
  })

  it('403s when the actor is refused', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    expect((await POST(request(), params)).status).toBe(403)
    expect(runMorningPlan).not.toHaveBeenCalled()
  })
})

describe('POST run-now — the routine and the day', () => {
  it('404s when the workspace has no routine', async () => {
    vi.mocked(getRoutineForWorkspace).mockResolvedValue(null)
    expect((await POST(request(), params)).status).toBe(404)
  })

  it('runs the SAME function the cron calls, and returns its outcome', async () => {
    const response = await POST(request(), params)

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ outcome: 'proposed', planId: 'plan-1' })
    expect(vi.mocked(runMorningPlan).mock.calls[0][1].routine).toBe(ROUTINE)
  })

  it('409s when today already has a plan', async () => {
    vi.mocked(getPlanWithItems).mockResolvedValue({
      plan: { id: 'plan-existing', status: 'proposed', proposed_at: 'now' },
      items: [],
    } as never)

    const response = await POST(request(), params)
    expect(response.status).toBe(409)
    expect(runMorningPlan).not.toHaveBeenCalled()
  })

  it('a NON-STAFF owner cannot force past an existing plan — force degrades to the un-forced 409', async () => {
    vi.mocked(getPlanWithItems).mockResolvedValue({
      plan: { id: 'plan-existing', status: 'failed', proposed_at: null },
      items: [],
    } as never)

    expect((await POST(request({ force: true }), params)).status).toBe(409)
    expect(isStaffActor).toHaveBeenCalledWith(expect.anything(), USER)
    expect(runMorningPlan).not.toHaveBeenCalled()
  })

  it('an owner who IS staff — the staff member who created the workspace — forces the reclaim through (ENG-614)', async () => {
    // `via` is 'owner' for the creator whatever their staff status; the RPC is the truth.
    vi.mocked(isStaffActor).mockResolvedValue(true)
    vi.mocked(getPlanWithItems).mockResolvedValue({
      plan: { id: 'plan-existing', status: 'failed', proposed_at: null },
      items: [],
    } as never)
    vi.mocked(runMorningPlan).mockResolvedValue({
      outcome: 'proposed', planId: 'plan-existing', planDate: '2026-09-07', summary: { attempt: 2, reclaimed: true },
    } as never)

    const res = await POST(request({ force: true }), params)

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ summary: { attempt: 2, reclaimed: true } })
    expect(runMorningPlan).toHaveBeenCalledTimes(1)
  })

  it('without force nobody is asked whether they are staff', async () => {
    vi.mocked(getPlanWithItems).mockResolvedValue({
      plan: { id: 'plan-existing', status: 'failed', proposed_at: null },
      items: [],
    } as never)

    expect((await POST(request({}), params)).status).toBe(409)
    expect(isStaffActor).not.toHaveBeenCalled()
  })

  it('STAFF may force a FAILED, never-proposed plan through to the reclaim', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      workspaceId: WS,
      actorUserId: USER,
      via: 'staff',
      client: {} as never,
      workspace: {} as never,
    } as never)
    vi.mocked(getPlanWithItems).mockResolvedValue({
      plan: { id: 'plan-existing', status: 'failed', proposed_at: null },
      items: [],
    } as never)

    expect((await POST(request({ force: true }), params)).status).toBe(200)
    // Got in AS staff: that path already asked; no second RPC.
    expect(isStaffActor).not.toHaveBeenCalled()
  })

  it('even STAFF cannot force a plan that already PROPOSED — it carries decisions', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      workspaceId: WS,
      actorUserId: USER,
      via: 'staff',
      client: {} as never,
      workspace: {} as never,
    } as never)
    vi.mocked(getPlanWithItems).mockResolvedValue({
      plan: { id: 'plan-existing', status: 'failed', proposed_at: '2026-09-07T05:00:00Z' },
      items: [],
    } as never)

    expect((await POST(request({ force: true }), params)).status).toBe(409)
  })

  it('a lost race reports 409 rather than a 200 carrying already_planned', async () => {
    vi.mocked(runMorningPlan).mockResolvedValue({
      outcome: 'already_planned',
      planId: 'plan-other',
      summary: {},
    } as never)

    expect((await POST(request(), params)).status).toBe(409)
  })
})

describe('POST run-now — the cost guard', () => {
  it('429s past the per-user cap', async () => {
    expect((await POST(request(), params)).status).toBe(200)
    expect((await POST(request(), params)).status).toBe(200)

    const third = await POST(request(), params)
    expect(third.status).toBe(429)
    expect(third.headers.get('Retry-After')).toBeTruthy()
    // Two calls of up to two charged live searches each is already the honest ceiling.
    expect(runMorningPlan).toHaveBeenCalledTimes(2)
  })
})

describe('POST run-now — ENG-1144 the client account is out of usage', () => {
  const skipped = { outcome: 'skipped_no_usage', planDate: '2026-09-07', summary: { reason: 'client_out_of_usage' } }

  it('a non-staff owner gets a 402 saying why, never a 200 that reads as "ready"', async () => {
    vi.mocked(runMorningPlan).mockResolvedValue(skipped as never)
    const response = await POST(request(), params)
    expect(response.status).toBe(402)
    await expect(response.json()).resolves.toMatchObject({
      reason: 'client_out_of_usage',
      canRunOnA47: false,
      error: expect.stringMatching(/not enough usage left this week to run the morning brief/i),
    })
  })

  it('staff are asked "run anyway on A47?", and their re-send runs it on A47', async () => {
    vi.mocked(isStaffActor).mockResolvedValue(true)
    vi.mocked(runMorningPlan).mockResolvedValueOnce(skipped as never)
    const asked = await POST(request(), params)
    expect(asked.status).toBe(402)
    await expect(asked.json()).resolves.toMatchObject({ canRunOnA47: true, error: expect.stringMatching(/run this morning brief anyway on A47\?.*pieces still need the client's usage/) })
    expect(vi.mocked(runMorningPlan).mock.calls[0][1]).not.toHaveProperty('runOnA47ConfirmedBy')

    const ran = await POST(request({ runOnA47: true }), params)
    expect(ran.status).toBe(200)
    expect(vi.mocked(runMorningPlan).mock.calls[1][1]).toMatchObject({ runOnA47ConfirmedBy: USER })
  })

  it('ENG-2107: in a customer\'s own brand staff are told, not asked', async () => {
    vi.mocked(isStaffActor).mockResolvedValue(true)
    vi.mocked(runMorningPlan).mockResolvedValue({ ...skipped, summary: { ...skipped.summary, customerBrand: true } } as never)
    const response = await POST(request({ runOnA47: true }), params)
    expect(response.status).toBe(402)
    const body = await response.json()
    expect(body).toMatchObject({ reason: 'client_out_of_usage', canRunOnA47: false })
    expect(body.error).toContain("A47 does not cover a customer's own brand")
  })

  it('an owner who is not staff cannot choose A47', async () => {
    await POST(request({ runOnA47: true }), params)
    expect(vi.mocked(runMorningPlan).mock.calls[0][1]).not.toHaveProperty('runOnA47ConfirmedBy')
  })
})
