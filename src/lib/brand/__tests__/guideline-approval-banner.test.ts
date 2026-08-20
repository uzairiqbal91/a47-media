/**
 * ENG-316 U3 — who sees the never-approved banner on the live workspace view (R2 · KD4 · AE1, AE5).
 *
 * `/w/[workspaceId]` is the CLIENT's own surface as well as the operator's, so the rule under test
 * is a two-part conjunction and BOTH halves have a way to go wrong that a rendering test would not
 * catch. Staffness has to be decided for every viewer — staff frequently own the workspaces they
 * created, so a signal that only fires for cross-staff access is blind to exactly the operators
 * this banner is for. And a client viewer must not merely be shown nothing: nothing about their
 * workspace's guideline should be read on their behalf at all.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const classifyMock = vi.fn(async () => ({ state: 'never_approved' as string, guideline: null }))
vi.mock('../brand-identity', () => ({
  classifyEditorialGuidelineApproval: (...a: unknown[]) => classifyMock(...(a as [])),
}))

import {
  guidelineNeverApprovedBannerVisible,
  resolveGuidelineNeverApprovedBanner,
} from '../guideline-approval-banner'

const WS = 'ws-1'

/** Counts provisioning, not just calls: the factory must never be invoked for a client viewer. */
function trackedServiceClient() {
  const calls = { count: 0 }
  const factory = async () => {
    calls.count += 1
    return {} as SupabaseClient
  }
  return { factory, calls }
}

beforeEach(() => {
  classifyMock.mockClear()
  classifyMock.mockResolvedValue({ state: 'never_approved', guideline: null })
})

describe('guidelineNeverApprovedBannerVisible — the rule itself', () => {
  it('shows only for a staff viewer on the alertable state', () => {
    expect(guidelineNeverApprovedBannerVisible({ isStaff: true, state: 'never_approved' })).toBe(true)
  })

  it('never shows to a non-staff viewer, however broken the guideline is (AE5)', () => {
    expect(guidelineNeverApprovedBannerVisible({ isStaff: false, state: 'never_approved' })).toBe(false)
  })

  it('stays silent for every other state, `unknown` included', () => {
    for (const state of ['approved', 'never_seeded', 'approved_empty_view', 'unknown'] as const) {
      expect(guidelineNeverApprovedBannerVisible({ isStaff: true, state }), state).toBe(false)
    }
  })
})

describe('resolveGuidelineNeverApprovedBanner — the layout seam', () => {
  it('shows the banner to a staff viewer, INCLUDING one who owns the workspace (AE1)', async () => {
    // Ownership is invisible here on purpose: staffness is resolved for every viewer up in the
    // layout's parallel load, not inherited from the cross-staff fallback that owners never hit.
    const service = trackedServiceClient()

    const show = await resolveGuidelineNeverApprovedBanner({
      workspaceId: WS,
      isStaff: true,
      serviceClient: service.factory,
    })

    expect(show).toBe(true)
    expect(classifyMock).toHaveBeenCalledTimes(1)
    expect(service.calls.count).toBe(1)
  })

  it('reads NOTHING for a client viewer — no classification, no service client (AE5)', async () => {
    const service = trackedServiceClient()

    const show = await resolveGuidelineNeverApprovedBanner({
      workspaceId: WS,
      isStaff: false,
      serviceClient: service.factory,
    })

    expect(show).toBe(false)
    expect(classifyMock).not.toHaveBeenCalled()
    expect(service.calls.count).toBe(0)
  })

  it('hides the banner for a staff viewer when the state is not alertable', async () => {
    const service = trackedServiceClient()
    for (const state of ['approved', 'never_seeded', 'approved_empty_view', 'unknown']) {
      classifyMock.mockResolvedValue({ state, guideline: null })
      const show = await resolveGuidelineNeverApprovedBanner({
        workspaceId: WS,
        isStaff: true,
        serviceClient: service.factory,
      })
      expect(show, state).toBe(false)
    }
  })
})
