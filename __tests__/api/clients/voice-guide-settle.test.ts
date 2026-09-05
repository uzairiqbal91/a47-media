/**
 * ENG-477 — settling the voice guide on screen 4.
 *
 * Andre, fourth run-through: *"Where in the house lens screen do we mark the house lens as
 * definitive? For me, something would become definitive once it passes the lens review."*
 *
 * Three properties, and the first two are the ones with teeth:
 *
 *  - it does NOT take the workspace live. Going live is screen 7's button; this route is three
 *    screens earlier and the O6 gate must stay shut across all of them.
 *  - the review gate is re-checked HERE, not trusted from the screen. Findings can be raised
 *    between render and click, and a POST is reachable without the screen at all.
 *  - the version id is resolved server-side. "Definitive" is a claim about which document a person
 *    read, so it can never come from the caller.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/staff-workspace-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/workspace/staff-workspace-client')>(
    '@/lib/workspace/staff-workspace-client',
  )
  return { ...actual, createStaffWorkspaceSession: vi.fn() }
})
vi.mock('@/lib/clients/master-lens-definitive', () => ({
  promoteMasterLens: vi.fn(),
  markMasterDefinitive: vi.fn(),
  WORKSPACE_UNLOCK_FAILURE_KIND: 'workspace_unlock_failure',
}))
vi.mock('@/lib/clients/lens-persistence', () => ({ getCurrentLensVersion: vi.fn() }))
vi.mock('@/lib/clients/lens-draft-promotion', () => ({ promoteDraftAndRegen: vi.fn() }))
vi.mock('@/lib/clients/lens-review-open-findings', () => ({
  hasOpenLensReviewFindings: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import {
  promoteMasterLens,
  markMasterDefinitive,
} from '@/lib/clients/master-lens-definitive'
import { getCurrentLensVersion } from '@/lib/clients/lens-persistence'
import { hasOpenLensReviewFindings } from '@/lib/clients/lens-review-open-findings'
import { promoteDraftAndRegen } from '@/lib/clients/lens-draft-promotion'
import { POST } from '@/app/api/clients/[workspaceId]/voice-guide/settle/route'

const WS = '11111111-1111-1111-1111-111111111111'
const LENS = '33333333-3333-3333-3333-333333333333'
const VERSION = '44444444-4444-4444-4444-444444444444'
const USER = '55555555-5555-5555-5555-555555555555'

function call(body?: unknown) {
  return POST(
    new NextRequest('http://localhost/api/clients/x/voice-guide/settle', {
      method: 'POST',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve({ workspaceId: WS }) },
  )
}

function arrange(onboardingStatus: string) {
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    client: {} as never,
    workspace: { id: WS, onboarding_status: onboardingStatus } as never,
  } as never)
}

beforeEach(() => {
  vi.clearAllMocks()

  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: USER } } })) },
  } as never)
  arrange('onboarding')
  vi.mocked(getCurrentLensVersion).mockResolvedValue({
    lensId: LENS,
    versionId: VERSION,
    versionNumber: 2,
    jsonPayload: {},
  } as never)
  vi.mocked(hasOpenLensReviewFindings).mockResolvedValue(false)
  vi.mocked(promoteMasterLens).mockResolvedValue({
    status: 'ok',
    definitiveVersionId: VERSION,
    definitiveAt: '2026-09-01T00:00:00Z',
    amName: 'Andre',
  } as never)
})

describe('it settles the guide without going live', () => {
  it('promotes through the promote-ONLY path', async () => {
    const res = await call()

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ ok: true, status: 'ok' })
    expect(promoteMasterLens).toHaveBeenCalledTimes(1)
    // The one that would take the client live, three screens early.
    expect(markMasterDefinitive).not.toHaveBeenCalled()
  })

  it('resolves the version id server-side, never from the caller', async () => {
    await call()

    expect(getCurrentLensVersion).toHaveBeenCalledWith(expect.anything(), {
      workspaceId: WS,
      lensType: 'master',
    })
    expect(vi.mocked(promoteMasterLens).mock.calls[0][1]).toMatchObject({
      workspaceId: WS,
      lensId: LENS,
      targetVersionId: VERSION,
      changedByUserId: USER,
    })
  })

  it('treats an already-settled guide as success — leaving screen 4 twice is not an error', async () => {
    vi.mocked(promoteMasterLens).mockResolvedValue({
      status: 'already_definitive',
      definitiveVersionId: VERSION,
      amName: 'Andre',
    } as never)

    const res = await call()

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ ok: true })
  })
})

describe('the review is the bar, and it is checked here', () => {
  it('refuses while findings are unresolved, and does not promote', async () => {
    vi.mocked(hasOpenLensReviewFindings).mockResolvedValue(true)

    const res = await call()

    expect(res.status).toBe(409)
    await expect(res.json()).resolves.toMatchObject({ error: 'open_findings' })
    expect(promoteMasterLens).not.toHaveBeenCalled()
  })

  it('asks about THIS version, not the lens in general', async () => {
    await call()

    expect(hasOpenLensReviewFindings).toHaveBeenCalledWith(expect.anything(), WS, {
      versionId: VERSION,
      versionNumber: 2,
    })
  })
})

describe('the refusals', () => {
  it('401s an unauthenticated caller', async () => {
    vi.mocked(createClient).mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: null } })) },
    } as never)

    expect((await call()).status).toBe(401)
    expect(promoteMasterLens).not.toHaveBeenCalled()
  })

  it('400s when there is no voice guide to settle', async () => {
    vi.mocked(getCurrentLensVersion).mockResolvedValue(null as never)

    const res = await call()

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ error: 'no_voice_guide' })
  })

  it('reports the RPC’s own word so the operator knows what to do about it', async () => {
    // `no_am` wants an account manager named; `stale` wants a refresh. Collapsing them into one
    // "could not settle" would leave the operator with no next move.
    for (const status of ['no_am', 'stale'] as const) {
      vi.mocked(promoteMasterLens).mockResolvedValue({ status } as never)

      const res = await call()

      expect(res.status, status).toBe(409)
      await expect(res.json()).resolves.toMatchObject({ ok: false, status })
    }
  })
})

describe('ENG-481 round 2 — "Apply without review", the second door, LIVE workspaces only', () => {
  it('on a live workspace, promotes AND rebuilds through the shared helper, and says so', async () => {
    arrange('onboarded')
    vi.mocked(promoteDraftAndRegen).mockResolvedValue({ status: 'promoted', regenStarted: true })

    const res = await call({ skipReview: true, versionId: VERSION })

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ ok: true, status: 'promoted_without_review' })
    expect(promoteDraftAndRegen).toHaveBeenCalledWith(expect.anything(), {
      workspaceId: WS,
      lensId: LENS,
      versionId: VERSION,
      actorUserId: USER,
    })
    // The review bar is NOT asked on this door — that is the point of it.
    expect(hasOpenLensReviewFindings).not.toHaveBeenCalled()
    expect(promoteMasterLens).not.toHaveBeenCalled()
  })

  it('is refused before go-live — the onboarding gate keeps its one door', async () => {
    arrange('onboarding')

    const res = await call({ skipReview: true, versionId: VERSION })

    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('not_live')
    expect(promoteDraftAndRegen).not.toHaveBeenCalled()
  })

  it('refuses a version id that is no longer current — someone else saved since the page loaded', async () => {
    arrange('onboarded')

    const res = await call({ skipReview: true, versionId: '99999999-9999-9999-9999-999999999999' })

    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('stale')
    expect(promoteDraftAndRegen).not.toHaveBeenCalled()
  })

  it('reports a refused promotion by the RPC’s own word', async () => {
    arrange('onboarded')
    vi.mocked(promoteDraftAndRegen).mockResolvedValue({ status: 'no_am' })

    const res = await call({ skipReview: true, versionId: VERSION })

    expect(res.status).toBe(409)
    await expect(res.json()).resolves.toMatchObject({ ok: false, status: 'no_am' })
  })
})
