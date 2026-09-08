/**
 * ENG-421 U3 (R12, R14, R24; KTD2) — a Master Lens save owes follow-on work, from BOTH body shapes.
 *
 * The save route accepts a whole-document body and a section-level body. They are two entry
 * points to one act, and the plan's requirement is that "saving it triggers rulebook regeneration
 * and a lens review" — so a section save that quietly skipped the enqueue would leave a client's
 * rules describing a voice their lens no longer has, which is the exact drift this unit exists to
 * close. Both shapes are asserted here because they are separate code paths in the handler.
 *
 * The liveness flag is the other property worth pinning. It is read from the session snapshot
 * BEFORE anything writes, and carried; the workflow's own first act writes `onboarding_status`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/workspace/staff-workspace-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/workspace/staff-workspace-client')>(
    '@/lib/workspace/staff-workspace-client',
  )
  return { ...actual, createStaffWorkspaceSession: vi.fn() }
})
vi.mock('@/lib/clients/master-lens-saver', () => ({ saveMasterLens: vi.fn() }))
vi.mock('@/lib/clients/lens-persistence', () => ({
  getCurrentLensVersion: vi.fn(),
  getMasterLensMarkdown: vi.fn(),
}))
vi.mock('@/lib/clients/enqueue-guideline-regen', () => ({
  enqueueGuidelineRegen: vi.fn().mockResolvedValue({ started: true }),
}))

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { saveMasterLens } from '@/lib/clients/master-lens-saver'
import { getCurrentLensVersion, getMasterLensMarkdown } from '@/lib/clients/lens-persistence'
import { enqueueGuidelineRegen } from '@/lib/clients/enqueue-guideline-regen'
import { POST } from '@/app/api/clients/[workspaceId]/master-lens/[lensId]/save/route'

const STAFF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const WS = '11111111-1111-4111-8111-111111111111'
const LENS = '22222222-2222-4222-8222-222222222222'
const NEW_VERSION = '44444444-4444-4444-4444-444444444444'

const FULL_MD = [
  '# Master Lens',
  '',
  '## Brand Voice & Personality',
  '',
  'Confident.',
  '',
  '## Target Audience',
  '',
  'Founders.',
  '',
].join('\n')

const getUser = vi.fn()
const PARAMS = { params: Promise.resolve({ workspaceId: WS, lensId: LENS }) }

function buildRequest(body: unknown) {
  return new NextRequest('http://localhost/api/clients/x/master-lens/y/save', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

function arrange(onboardingStatus: string) {
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    workspaceId: WS,
    client: {} as never,
    workspace: { id: WS, onboarding_status: onboardingStatus } as never,
  } as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  vi.mocked(createClient).mockImplementation(async () => ({ auth: { getUser } }) as never)
  vi.mocked(saveMasterLens).mockResolvedValue({
    status: 'ok',
    versionId: NEW_VERSION,
    versionNumber: 8,
    masterLensMd: FULL_MD,
    isDefinitive: false,
  } as never)
  vi.mocked(enqueueGuidelineRegen).mockResolvedValue({ started: true })
  arrange('onboarding')
})

describe('a Master Lens save enqueues the lens-saved workflow', () => {
  it('from the whole-document body', async () => {
    const res = await POST(
      buildRequest({ master_lens_md: FULL_MD, expected_version: 7 }),
      PARAMS,
    )

    expect(res.status).toBe(200)
    expect(enqueueGuidelineRegen).toHaveBeenCalledWith({
      workspaceId: WS,
      lensId: LENS,
      versionId: NEW_VERSION,
      savedByUserId: STAFF,
      savedFromLiveWorkspace: false,
    })
  })

  it('from the section-level body', async () => {
    vi.mocked(getCurrentLensVersion).mockResolvedValue({
      lensId: LENS,
      versionId: '33333333-3333-4333-8333-333333333333',
      versionNumber: 7,
      jsonPayload: { master_lens_md: FULL_MD },
    })
    vi.mocked(getMasterLensMarkdown).mockReturnValue(FULL_MD)

    const res = await POST(
      buildRequest({
        sectionName: 'Target Audience',
        previousSlice: 'Founders.\n',
        newSlice: 'Founders and operators.\n',
      }),
      PARAMS,
    )

    expect(res.status).toBe(200)
    expect(enqueueGuidelineRegen).toHaveBeenCalledTimes(1)
    expect(vi.mocked(enqueueGuidelineRegen).mock.calls[0][0]).toMatchObject({
      versionId: NEW_VERSION,
      savedByUserId: STAFF,
    })
  })

  it('ENG-481 round 2: a LIVE save is a held draft — no carry of is_definitive, and NO rebuild', async () => {
    // Andre, after editing a live client's voice and watching the rules change before he had run
    // the review: "if I have not done the Lens review, then nothing should change." The liveness
    // is still read from the session row BEFORE any write (the ENG-238 shape), and now decides
    // two things: the RPC does not carry `is_definitive`, and nothing is enqueued — promotion and
    // the rebuild happen when the review is applied or a staffer applies without one.
    arrange('onboarded')

    await POST(buildRequest({ master_lens_md: FULL_MD, expected_version: 7 }), PARAMS)

    expect(vi.mocked(saveMasterLens).mock.calls[0][1]).toMatchObject({ carryDefinitive: false })
    expect(enqueueGuidelineRegen).not.toHaveBeenCalled()
  })

  it('an onboarding save still carries is_definitive and still rebuilds', async () => {
    arrange('onboarding')

    await POST(buildRequest({ master_lens_md: FULL_MD, expected_version: 7 }), PARAMS)

    expect(vi.mocked(saveMasterLens).mock.calls[0][1]).toMatchObject({ carryDefinitive: true })
    expect(vi.mocked(enqueueGuidelineRegen).mock.calls[0][0]).toMatchObject({
      savedFromLiveWorkspace: false,
    })
  })

  it('does not enqueue when the save was refused as stale', async () => {
    // Nothing was written, so there is no new version to promote, regenerate from, or review.
    vi.mocked(saveMasterLens).mockResolvedValue({ status: 'stale', currentVersion: 9 } as never)

    const res = await POST(
      buildRequest({ master_lens_md: FULL_MD, expected_version: 7 }),
      PARAMS,
    )

    expect(res.status).toBe(409)
    expect(enqueueGuidelineRegen).not.toHaveBeenCalled()
  })

  it('does not enqueue when the markdown failed structural validation', async () => {
    vi.mocked(saveMasterLens).mockResolvedValue({
      status: 'validation_error',
      missing: ['Tone & Style'],
    } as never)

    const res = await POST(
      buildRequest({ master_lens_md: FULL_MD, expected_version: 7 }),
      PARAMS,
    )

    expect(res.status).toBe(422)
    expect(enqueueGuidelineRegen).not.toHaveBeenCalled()
  })
})
