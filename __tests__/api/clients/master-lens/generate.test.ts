/**
 * Route-boundary scaffolding for `POST /api/clients/[workspaceId]/master-lens/generate` (U7).
 *
 * Helper behaviour is covered in `__tests__/lib/clients/master-lens-generator.test.ts`.
 *
 * What is covered HERE is that generating a Master Lens does NOT take a workspace live.
 *
 * This route used to auto-promote whenever the workspace was not live yet, and promotion is what
 * flips `onboarding_status` and stamps `onboarded_at`. ENG-421 KTD3/R29 moved go-live to the
 * onboarding receipt, so the property under test inverted: promotion must not happen here for ANY
 * workspace state. It stays a route-level test for the same reason the old gate did — the previous
 * revision's bug (an unsatisfiable `is_definitive AND is_current` predicate evaluated after the
 * generator had already cleared `is_current`) was invisible to unit tests and only readable by
 * looking at the route and the persistence layer together.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/workspace/staff-workspace-client', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/workspace/staff-workspace-client')
  >('@/lib/workspace/staff-workspace-client')
  return { ...actual, createStaffWorkspaceSession: vi.fn() }
})
vi.mock('@/lib/clients/master-lens-generator', () => ({
  generateMasterLensForClient: vi.fn(),
}))
vi.mock('@/lib/clients/master-lens-definitive', async () => {
  const actual = await vi.importActual<typeof import('@/lib/clients/master-lens-definitive')>(
    '@/lib/clients/master-lens-definitive',
  )
  return { ...actual, markMasterDefinitive: vi.fn() }
})
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/clients/enqueue-lens-review', () => ({
  enqueueLensReview: vi.fn().mockResolvedValue({ started: true }),
}))
// Run the locked body inline. The lock is not the subject here, and stubbing the RPC round-trip
// would only test the mock.
vi.mock('@/lib/api/advisory-lock', () => ({
  hashLockKey: () => 1,
  withAdvisoryLock: vi.fn(async (_c: unknown, _k: unknown, work: () => Promise<unknown>) => ({
    acquired: true,
    result: await work(),
  })),
}))

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { generateMasterLensForClient } from '@/lib/clients/master-lens-generator'
import { markMasterDefinitive } from '@/lib/clients/master-lens-definitive'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { enqueueLensReview } from '@/lib/clients/enqueue-lens-review'
import { POST } from '@/app/api/clients/[workspaceId]/master-lens/generate/route'

const STAFF = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WS = '11111111-1111-1111-1111-111111111111'
const LENS = '33333333-3333-3333-3333-333333333333'
const VERSION = '44444444-4444-4444-4444-444444444444'

const getUser = vi.fn()

function sessionClient() {
  // The route reads `client_workspace_interviews` for the sample count and may UPDATE
  // `client_workspaces` to auto-assign an AM. Neither is the subject; both just have to resolve.
  return {
    from: vi.fn().mockImplementation(() => {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.is = () => b
      b.order = () => b
      b.limit = () => b
      b.update = () => b
      b.maybeSingle = () => Promise.resolve({ data: null, error: null })
      b.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(r)
      return b
    }),
  }
}

/** Wires a staff session whose workspace row carries `onboarding_status`. */
function arrange(onboardingStatus: string | null, opts: { amUserId?: string | null } = {}) {
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    workspaceId: WS,
    client: sessionClient() as never,
    workspace: {
      id: WS,
      name: 'Test Client',
      am_user_id: opts.amUserId ?? STAFF,
      editorial_owner_name: null,
      interview_date: null,
      primary_beats: [],
      next_refresh_due: null,
      onboarding_status: onboardingStatus,
    } as never,
  } as never)
}

function req() {
  return new NextRequest('http://localhost/api/clients/x/master-lens/generate', { method: 'POST' })
}
const PARAMS = { params: Promise.resolve({ workspaceId: WS }) }

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  vi.mocked(createClient).mockImplementation(async () => ({ auth: { getUser } }) as never)
  vi.mocked(generateMasterLensForClient).mockResolvedValue({
    status: 'ok',
    lensId: LENS,
    versionId: VERSION,
    versionNumber: 2,
    jsonPayload: {},
    masterLensMd: '# md',
  } as never)
  vi.mocked(markMasterDefinitive).mockResolvedValue({
    status: 'ok',
    definitiveVersionId: VERSION,
    definitiveAt: '2026-08-05T00:00:00Z',
    amName: 'Andre',
    unlock: 'unlocked',
  })
})

describe('ENG-421 KTD3 — generation never takes the workspace live', () => {
  it('does not promote a workspace that is still onboarding', async () => {
    // The regression this replaces: a robot finishing its work opened the workspace before any
    // human had read a word of the voice it wrote. Go-live is the receipt's act now (R19/R29).
    arrange('onboarding')

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(201)
    expect(vi.mocked(markMasterDefinitive)).not.toHaveBeenCalled()
    expect(vi.mocked(reportOpsAlert)).not.toHaveBeenCalled()
    await expect(res.json()).resolves.toMatchObject({ unlock: 'not_applicable' })
  })

  it('does not promote a workspace that is already live either', async () => {
    arrange('onboarded')

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(201)
    expect(vi.mocked(markMasterDefinitive)).not.toHaveBeenCalled()
    await expect(res.json()).resolves.toMatchObject({ unlock: 'not_applicable' })
  })

  it('does not promote on an unrecognised lifecycle value', async () => {
    // The old gate deliberately failed closed to "still onboarding", which meant an unexpected
    // value PROMOTED. With promotion gone there is no fail-open direction left to get wrong.
    arrange('something-else')

    await POST(req(), PARAMS)

    expect(vi.mocked(markMasterDefinitive)).not.toHaveBeenCalled()
  })

  it('ENG-477: does NOT queue a review for a lens it just generated', async () => {
    // This inverts ENG-404 U12. That version reviewed every generated Master Lens on the reasoning
    // that a contradiction is cheapest to fix early — which is still true, and is why the coherence
    // check moved INSIDE generation rather than disappearing.
    //
    // What the old behaviour produced on screen: a review task in front of an operator who had not
    // yet read the document, asking them to adjudicate something a generator had just written, and
    // reappearing on every refresh because the run row persists. A review is now what a human asks
    // for after editing, behind an explicit control.
    arrange('onboarding')

    await POST(req(), PARAMS)

    expect(vi.mocked(enqueueLensReview)).not.toHaveBeenCalled()
  })
})

describe('POST /api/clients/[workspaceId]/master-lens/generate', () => {
  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('400 when Sample Lens is missing')
  it.todo('400 when Q&A Lens is missing')
  it.todo('500 on AI error')
  it.todo(
    '422 with validation_error envelope when AI output lacks required structural components (B3 / api-010)',
  )
  it.todo('declares maxDuration = 300 (Vercel function timeout)')
})
