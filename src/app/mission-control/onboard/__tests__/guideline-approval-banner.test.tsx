/**
 * ENG-316 U2 — the onboarding page's read of the guideline approval state.
 *
 * The regression this file exists to prevent is a PLACEMENT one, not a rendering one. The guideline
 * read this replaced sat two conditionals deep: inside `if (masterLens)`, and inside the
 * writer-constraints success branch. Computing the banner down there would have hidden it for a
 * workspace with no master-lens version yet, and for one whose constraints read just failed — the
 * two half-built states this banner exists to expose (AE6). So the assertions here are about WHERE
 * the read happens and WHICH read it is, and the page's returned element is inspected directly
 * rather than rendered: the onboarding tree is irrelevant to both questions.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ReactElement } from 'react'

const classifyMock = vi.fn(async () => ({ state: 'never_approved' as string, guideline: null as unknown }))
const loadApprovedMock = vi.fn(async () => ({ outcome: 'none', guideline: null }))
const loadConfirmedConstraintsMock = vi.fn(async () => ({ status: 'confirmed', constraints: {} }))
const getCurrentLensVersionMock = vi.fn(async (_c: unknown, args: { lensType: string }) =>
  args.lensType === 'master' ? masterLensFixture : null,
)

let masterLensFixture: unknown = null

vi.mock('next/navigation', () => ({ redirect: vi.fn(), notFound: vi.fn() }))
vi.mock('@/lib/brand/brand-identity', () => ({
  classifyEditorialGuidelineApproval: (...a: unknown[]) => classifyMock(...(a as [])),
  // Present only so a page that reached for the ALERTING loader would resolve it and be caught by
  // the assertion below, instead of failing with an unrelated import error.
  loadApprovedEditorialGuideline: (...a: unknown[]) => loadApprovedMock(...(a as [])),
}))
vi.mock('@/lib/clients/lens-persistence', () => ({
  getCurrentLensVersion: (...a: unknown[]) => getCurrentLensVersionMock(...(a as [never, never])),
}))
vi.mock('@/lib/clients/lens-writer-constraints', () => ({
  loadConfirmedConstraints: (...a: unknown[]) => loadConfirmedConstraintsMock(...(a as [])),
  prefillFromExtraction: () => ({}),
  resolveWriterConstraints: () => ({ confirmationCoverage: 'none' }),
}))
vi.mock('@/lib/clients/interview-persistence', () => ({ getCurrentInterview: async () => null }))
vi.mock('@/lib/clients/client-crud', () => ({ loadCurrentEditorialGuideline: async () => null }))
vi.mock('@/lib/clients/compliance-config', () => ({
  loadComplianceConfig: async () => ({ jurisdiction: null, regulator: null }),
}))
vi.mock('@/lib/clients/definitive-master-lens', () => ({
  workspaceHasDefinitiveMasterLens: async () => ({ ok: true, definitive: false }),
}))
vi.mock('@/lib/clients/workspace-completion', () => ({
  deriveWorkspaceCompletion: () => ({ state: 'pending', liveSince: null, liveBy: null }),
}))
vi.mock('@/lib/clients/lens-client-confirmation', () => ({ loadClientConfirmation: async () => null }))
vi.mock('@/lib/clients/guideline-countable-limits', () => ({ countableLimitsFromGuideline: () => ({}) }))
vi.mock('@/lib/lens/lens-assembly', () => ({ assembleLensText: () => 'lens text' }))
vi.mock('@/lib/lens/approved-lens', () => ({
  findWorkspaceMasterLensId: async () => ({ ok: true, lensId: null, lensName: null }),
  resolveApprovedLensVersion: async () => ({ outcome: 'awaiting_promotion', version: null }),
}))
vi.mock('@/lib/lens/writer-constraints', () => ({
  deriveConstraintsFromLens: () => ({ derivedFields: [] }),
  NO_LENS_SENTINEL: 'NO_LENS',
}))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: async () => undefined }))
vi.mock('@/components/mission-control/OnboardingFlow', () => ({
  OnboardingFlow: (props: Record<string, unknown>) => props,
}))

const WS = 'ws-1'
const STAFF = 'staff-1'

/** Minimal Supabase doubles: the page needs a staff publisher, a workspace row, and a name lookup. */
function makeSupabase() {
  const b: Record<string, unknown> = {}
  const chain = () => b
  b.select = chain
  b.eq = chain
  b.is = chain
  b.in = async () => ({ data: [{ id: STAFF, name: 'Staff', display_name: 'Staff' }] })
  b.single = async () => ({ data: { is_staff: true } })
  return {
    auth: { getUser: async () => ({ data: { user: { id: STAFF, email: 's@a47.com' } } }) },
    from: () => b,
  }
}

function makeService() {
  const b: Record<string, unknown> = {}
  const chain = () => b
  b.select = chain
  b.eq = chain
  b.is = chain
  b.in = async () => ({ data: [{ id: STAFF, name: 'Staff', display_name: 'Staff' }] })
  b.single = async () => ({
    data: { id: WS, name: 'south asian desk', onboarding_status: 'onboarded', sample_inputs: [] },
  })
  return { from: () => b }
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => makeSupabase(),
  createServiceClient: async () => makeService(),
}))

import OnboardClientPage from '../[workspaceId]/page'

async function renderPageProps(): Promise<Record<string, unknown>> {
  const element = (await OnboardClientPage({
    params: Promise.resolve({ workspaceId: WS }),
    searchParams: Promise.resolve({}),
  })) as ReactElement
  return element.props as Record<string, unknown>
}

beforeEach(() => {
  classifyMock.mockClear()
  loadApprovedMock.mockClear()
  loadConfirmedConstraintsMock.mockClear()
  classifyMock.mockResolvedValue({ state: 'never_approved', guideline: null })
  loadConfirmedConstraintsMock.mockResolvedValue({ status: 'confirmed', constraints: {} })
  masterLensFixture = { versionId: 'v-1', versionNumber: 3, lensId: 'lens-1', jsonPayload: {} }
})

describe('onboard page — guideline approval read (U2)', () => {
  it('passes the banner state down when the current draft is not approved', async () => {
    const props = await renderPageProps()

    expect(props.guidelineNeverApproved).toBe(true)
  })

  it('leaves the banner off for every other state', async () => {
    for (const state of ['approved', 'never_seeded', 'approved_empty_view', 'unknown']) {
      classifyMock.mockResolvedValue({ state, guideline: null })
      const props = await renderPageProps()
      expect(props.guidelineNeverApproved, state).toBe(false)
    }
  })

  it('reads the state with NO master-lens version yet (AE6)', async () => {
    masterLensFixture = null

    const props = await renderPageProps()

    expect(classifyMock).toHaveBeenCalledTimes(1)
    expect(props.guidelineNeverApproved).toBe(true)
  })

  it('reads the state when the writer-constraints read FAILS (AE6)', async () => {
    loadConfirmedConstraintsMock.mockResolvedValue({ status: 'read_failed', error: 'boom' } as never)

    const props = await renderPageProps()

    expect(classifyMock).toHaveBeenCalledTimes(1)
    expect(props.guidelineNeverApproved).toBe(true)
  })

  it('uses the SILENT classifier, never the alerting loader — a page view is not a run (KTD1)', async () => {
    await renderPageProps()

    expect(classifyMock).toHaveBeenCalledTimes(1)
    expect(loadApprovedMock).not.toHaveBeenCalled()
  })
})
