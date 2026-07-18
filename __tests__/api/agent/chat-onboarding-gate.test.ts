/**
 * O6 — the hard gate is wired into the agent chat route.
 *
 * An 'onboarding' workspace must be blocked (403 workspace_not_onboarded) BEFORE the agent runs,
 * even by a crafted request that skips the UI redirect. An 'onboarded' (incl. grandfathered)
 * workspace passes the gate. Since #361 the gate is FOLDED into resolveWorkspaceActor: the route opts
 * in with `{ requireOnboarded: true }`, and a not-onboarded workspace resolves to
 * `{ ok: false, reason: 'not_onboarded' }`, which the REAL workspaceActorErrorResponse (kept below)
 * maps to the 403. We mock only the lookup; this proves the wiring, not a re-implementation.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/agent/agent-loop', () => ({ runAgentLoop: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/workspace/resolve-workspace-actor')
  >('@/lib/workspace/resolve-workspace-actor')
  // Keep the REAL requireOnboarded + workspaceActorErrorResponse; stub only the lookup.
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { POST } from '@/app/api/agent/[workspaceId]/chat/route'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const getUser = vi.fn()

function req() {
  return new NextRequest(`http://localhost/api/agent/${WS}/chat`, {
    method: 'POST',
    body: JSON.stringify({ message: 'hello' }),
    headers: { 'content-type': 'application/json' },
  })
}
const PARAMS = { params: Promise.resolve({ workspaceId: WS }) }

const WORKSPACE = (onboardingStatus: 'onboarding' | 'onboarded') => ({
  id: WS,
  name: 'c',
  slug: 'c',
  created_by: USER,
  lens_id: null,
  brand_kit_id: null,
  agent_config: {},
  archived_at: null,
  onboarding_status: onboardingStatus,
  content_language: null,
})

// The folded gate (#361) lives INSIDE resolveWorkspaceActor: with `{ requireOnboarded: true }`, a
// not-onboarded workspace resolves to `not_onboarded`; an onboarded one resolves ok. We simulate that
// contract here (the resolver's own folding is covered in its unit test).
function mockActor(onboardingStatus: 'onboarding' | 'onboarded') {
  const workspace = WORKSPACE(onboardingStatus)
  vi.mocked(resolveWorkspaceActor).mockResolvedValue(
    onboardingStatus === 'onboarded'
      ? ({ ok: true, workspace, client: {} as never, workspaceId: WS, actorUserId: USER, via: 'staff' } as never)
      : ({ ok: false, reason: 'not_onboarded', workspace } as never),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: USER } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
})

describe('agent chat — O6 onboarding gate', () => {
  it('403s an onboarding workspace before the agent runs', async () => {
    mockActor('onboarding')
    const res = await POST(req(), PARAMS)
    expect(res.status).toBe(403)
    const body = await res.json()
    // ChatPanel renders `.error` into the message bubble, so it must be the human sentence.
    expect(body.code).toBe('workspace_not_onboarded')
    expect(body.error).toContain('still onboarding')
    // The gate fires before any service-client work.
    expect(createServiceClient).not.toHaveBeenCalled()
    // The route OPTS IN to the folded gate (#361) — it can't forget it.
    expect(resolveWorkspaceActor).toHaveBeenCalledWith(WS, USER, undefined, { requireOnboarded: true })
  })

  it('lets an onboarded (grandfathered) workspace past the gate', async () => {
    mockActor('onboarded')
    // The route continues past the gate into service-client work; a throwing service client is
    // enough to prove we got PAST the 403 without standing up the whole agent loop.
    vi.mocked(createServiceClient).mockRejectedValue(new Error('reached service client'))
    await expect(POST(req(), PARAMS)).rejects.toThrow('reached service client')
    expect(createServiceClient).toHaveBeenCalled()
  })
})
