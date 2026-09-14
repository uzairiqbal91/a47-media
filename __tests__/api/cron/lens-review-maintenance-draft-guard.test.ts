/**
 * ENG-481 round 2 — the maintenance cron must never promote a held draft.
 *
 * The reaper re-enqueues a guideline regeneration for a stale run that asked for a re-run. It used
 * to seed that regeneration from the CURRENT lens version. On a live workspace the current version
 * can now be a draft held for the lens review — and the workflow's first step promotes whatever
 * version it is handed. So the reaper would have put an unreviewed voice in front of the writer
 * from a cron, with nobody clicking anything. It now seeds from the version the writer reads.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  reapStaleLensReviews: vi.fn(),
  deleteExpiredLensReviews: vi.fn(),
  reapStaleGuidelineRegens: vi.fn(),
  enqueueGuidelineRegen: vi.fn(),
  getCurrentLensVersion: vi.fn(),
  resolveApprovedLensVersion: vi.fn(),
  onboardingStatus: 'onboarded' as string | null,
  workspaceKind: 'standard',
}))

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: async () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {}
      q.select = () => q
      let visible = true
      q.eq = (column: string, value: unknown) => {
        if (column === 'workspace_kind') visible = mocks.workspaceKind === value
        return q
      }
      q.maybeSingle = async () => ({
        data: table === 'client_workspaces' && visible ? { onboarding_status: mocks.onboardingStatus } : null,
        error: null,
      })
      return q
    },
  }),
}))
vi.mock('@/lib/clients/lens-review-engine', () => ({
  reapStaleLensReviews: mocks.reapStaleLensReviews,
  deleteExpiredLensReviews: mocks.deleteExpiredLensReviews,
  LENS_REVIEW_RETENTION_MONTHS: 6,
}))
vi.mock('@/lib/clients/guideline-regen-runs', () => ({
  reapStaleGuidelineRegens: mocks.reapStaleGuidelineRegens,
}))
vi.mock('@/lib/clients/enqueue-guideline-regen', () => ({
  enqueueGuidelineRegen: mocks.enqueueGuidelineRegen,
}))
vi.mock('@/lib/clients/lens-persistence', () => ({
  getCurrentLensVersion: mocks.getCurrentLensVersion,
}))
vi.mock('@/lib/lens/approved-lens', () => ({
  resolveApprovedLensVersion: mocks.resolveApprovedLensVersion,
}))

import { GET } from '@/app/api/cron/lens-review-maintenance/route'

const WS = 'ws-1'
const LENS = 'lens-1'

function call() {
  return GET(
    new NextRequest('http://localhost/api/cron/lens-review-maintenance', {
      headers: { authorization: 'Bearer test-secret' },
    }),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = 'test-secret'
  mocks.onboardingStatus = 'onboarded'
  mocks.workspaceKind = 'standard'
  mocks.reapStaleLensReviews.mockResolvedValue(0)
  mocks.deleteExpiredLensReviews.mockResolvedValue(0)
  mocks.reapStaleGuidelineRegens.mockResolvedValue([
    { workspaceId: WS, rerunRequested: true, startedByUserId: 'staff-1' },
  ])
  mocks.enqueueGuidelineRegen.mockResolvedValue({ started: true })
  mocks.getCurrentLensVersion.mockResolvedValue({
    lensId: LENS,
    versionId: 'lv-draft',
    versionNumber: 6,
    jsonPayload: {},
  })
  mocks.resolveApprovedLensVersion.mockResolvedValue({
    outcome: 'definitive',
    version: { id: 'lv-live', version_number: 5 },
  })
})

describe('re-running a stale regeneration on a LIVE workspace', () => {
  it('does not read lenses or dispatch regeneration for a preview anchor', async () => {
    mocks.workspaceKind = 'mission_control_preview'
    expect((await call()).status).toBe(200)
    expect(mocks.getCurrentLensVersion).not.toHaveBeenCalled()
    expect(mocks.enqueueGuidelineRegen).not.toHaveBeenCalled()
  })
  it('seeds from the version the writer reads, never the held draft', async () => {
    const res = await call()
    expect(res.status).toBe(200)
    expect(mocks.enqueueGuidelineRegen).toHaveBeenCalledTimes(1)
    expect(mocks.enqueueGuidelineRegen).toHaveBeenCalledWith(
      expect.objectContaining({ versionId: 'lv-live', savedFromLiveWorkspace: true }),
    )
  })

  it('does nothing at all when no version is promoted — there is nothing safe to rebuild from', async () => {
    mocks.resolveApprovedLensVersion.mockResolvedValue({ outcome: 'awaiting_promotion', version: null })
    await call()
    expect(mocks.enqueueGuidelineRegen).not.toHaveBeenCalled()
  })
})

describe('re-running on an ONBOARDING workspace', () => {
  it('still seeds from the current version — nothing there promotes', async () => {
    mocks.onboardingStatus = 'onboarding'
    await call()
    expect(mocks.enqueueGuidelineRegen).toHaveBeenCalledWith(
      expect.objectContaining({ versionId: 'lv-draft', savedFromLiveWorkspace: false }),
    )
    expect(mocks.resolveApprovedLensVersion).not.toHaveBeenCalled()
  })
})
