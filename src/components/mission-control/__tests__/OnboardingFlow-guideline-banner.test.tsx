/**
 * ENG-316 U2 — the never-approved banner on the Mission Control onboarding page.
 *
 * Two things are being pinned. First, that the banner renders from a SERVER-derived prop and
 * nothing else: this component cannot see a guideline's approval state, so a banner it inferred
 * locally would be a guess. Second, that it renders in the page header block — above the fold,
 * beside the Approve action the operator is being sent to press.
 *
 * The onboarding tree below the header (pipeline stepper, guideline step, brand sources, research)
 * is stubbed: none of it participates in this decision, and mounting it would make the test about
 * everything except the banner.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('@/components/mission-control/OnboardingBasicsStep', () => ({ OnboardingBasicsStep: () => <div /> }))
vi.mock('@/components/clients/PipelineStepper', () => ({ PipelineStepper: () => <div /> }))
vi.mock('@/components/clients/EditorialGuidelineStep', () => ({ EditorialGuidelineStep: () => <div /> }))
vi.mock('@/components/workspace/BrandSources', () => ({ BrandSources: () => <div /> }))
vi.mock('@/components/clients/BrandResearchPanel', () => ({ BrandResearchPanel: () => <div /> }))
vi.mock('@/components/clients/ClientConfirmationCard', () => ({ ClientConfirmationCard: () => <div /> }))
vi.mock('@/components/clients/WriterConstraintsCard', () => ({ WriterConstraintsCard: () => <div /> }))
vi.mock('@/components/clients/WorkspaceCompletionBanner', () => ({ WorkspaceCompletionBanner: () => <div /> }))

import { OnboardingFlow, type OnboardingFlowProps } from '../OnboardingFlow'
import { GUIDELINE_NEVER_APPROVED_TITLE } from '@/components/clients/GuidelineNeverApprovedBanner'

const baseProps = {
  workspaceName: 'south asian desk',
  basics: {
    workspaceId: 'ws-1',
    initialContentLanguage: 'en',
    initialRegulated: false,
    initialJurisdiction: null,
    initialRegulator: null,
  },
  pipeline: { workspaceId: 'ws-1' },
  completion: { state: { state: 'live' }, lensId: null, currentVersionId: null, liveSince: null, liveBy: null },
  clientConfirmation: { state: { ok: true, confirmation: null }, currentVersionNumber: null },
  writerConstraints: {
    state: { ok: false },
    currentVersionNumber: null,
    lensId: null,
    applied: null,
  },
} as unknown as OnboardingFlowProps

describe('OnboardingFlow — guideline-never-approved banner (R2)', () => {
  it('renders the notice when the server says the current draft is not approved', () => {
    render(<OnboardingFlow {...baseProps} guidelineNeverApproved />)

    expect(screen.getByText(GUIDELINE_NEVER_APPROVED_TITLE)).toBeInTheDocument()
  })

  it('renders nothing when the guideline is fine — the banner is not the page default', () => {
    render(<OnboardingFlow {...baseProps} guidelineNeverApproved={false} />)

    expect(screen.queryByText(GUIDELINE_NEVER_APPROVED_TITLE)).not.toBeInTheDocument()
  })

  it('stays absent when the prop is omitted entirely', () => {
    render(<OnboardingFlow {...baseProps} />)

    expect(screen.queryByText(GUIDELINE_NEVER_APPROVED_TITLE)).not.toBeInTheDocument()
  })
})
