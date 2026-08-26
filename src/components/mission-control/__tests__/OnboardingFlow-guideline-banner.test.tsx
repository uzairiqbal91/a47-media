/**
 * ENG-421 U4 — the rules-review notice on the Mission Control onboarding page.
 *
 * Successor to ENG-316's never-approved banner, and the reason for the replacement is what these
 * tests pin: a BOOLEAN could only say reviewed / not-reviewed, and under U3 every voice edit
 * inserts a fresh unreviewed rulebook version — so the boolean would read "not" for every
 * actively-maintained client, permanently. The four-way state distinguishes "nobody has ever
 * checked this" from "rebuilt since it was last checked", which call for different reactions.
 *
 * Still pinned from before: the notice renders from a SERVER-derived prop and nothing else (this
 * component cannot see a guideline's review state, so anything it inferred locally would be a
 * guess), and it renders above the fold beside the action the operator is being sent to take.
 *
 * The onboarding tree below the header is stubbed: none of it participates in this decision.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('@/components/mission-control/OnboardingBasicsStep', () => ({ OnboardingBasicsStep: () => <div /> }))
vi.mock('@/components/clients/PipelineStepper', () => ({ PipelineStepper: () => <div /> }))
vi.mock('@/components/clients/EditorialGuidelineStep', () => ({ EditorialGuidelineStep: () => <div /> }))
vi.mock('@/components/workspace/BrandSources', () => ({ BrandSources: () => <div /> }))
vi.mock('@/components/clients/GuidelineRefreshControl', () => ({ GuidelineRefreshControl: () => <div /> }))
vi.mock('@/components/clients/ClientConfirmationCard', () => ({ ClientConfirmationCard: () => <div /> }))
vi.mock('@/components/clients/WriterConstraintsCard', () => ({ WriterConstraintsCard: () => <div /> }))
vi.mock('@/components/clients/WorkspaceCompletionBanner', () => ({ WorkspaceCompletionBanner: () => <div /> }))

import { OnboardingFlow, type OnboardingFlowProps } from '../OnboardingFlow'
import {
  RULES_NEVER_REVIEWED,
  RULES_REGENERATED_SINCE_REVIEW,
  RULES_REVIEWED_CURRENT,
  WRITING_RULES_UNCONFIRMED,
} from '@/lib/clients/brand-setup-copy'
import type { RulesReviewState } from '@/lib/clients/rules-review-state'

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

const review = (
  guideline: RulesReviewState['guideline']['kind'],
  writingRules: RulesReviewState['writingRules']['kind'] = 'confirmed_current',
): RulesReviewState =>
  ({ guideline: { kind: guideline }, writingRules: { kind: writingRules } }) as RulesReviewState

describe('OnboardingFlow — rules review notice (R15, R16)', () => {
  it('says nobody has checked the rules, and that the writer is using them anyway', () => {
    render(<OnboardingFlow {...baseProps} rulesReview={review('never_reviewed')} />)

    expect(screen.getByText(RULES_NEVER_REVIEWED)).toBeInTheDocument()
  })

  it('distinguishes "rebuilt since last checked" from "never checked"', () => {
    // The whole reason the boolean had to go: under U3 this is the steady state of every
    // actively-maintained client, and calling it "never reviewed" would cry wolf forever.
    render(<OnboardingFlow {...baseProps} rulesReview={review('regenerated_since_review')} />)

    expect(screen.getByText(RULES_REGENERATED_SINCE_REVIEW)).toBeInTheDocument()
    expect(screen.queryByText(RULES_NEVER_REVIEWED)).not.toBeInTheDocument()
  })

  it('renders the settled state rather than going silent — the reader learns nothing is owed', () => {
    render(<OnboardingFlow {...baseProps} rulesReview={review('reviewed_current')} />)

    expect(screen.getByText(RULES_REVIEWED_CURRENT)).toBeInTheDocument()
  })

  it('reports the writing limits separately from the rulebook', () => {
    // Two facts, two actions: house-default limits forbid nothing, which is a different risk from
    // an unreviewed rulebook.
    render(
      <OnboardingFlow {...baseProps} rulesReview={review('reviewed_current', 'unconfirmed')} />,
    )

    expect(screen.getByText(RULES_REVIEWED_CURRENT)).toBeInTheDocument()
    expect(screen.getByText(WRITING_RULES_UNCONFIRMED)).toBeInTheDocument()
  })

  it('stays absent when the prop is omitted entirely', () => {
    render(<OnboardingFlow {...baseProps} />)

    expect(screen.queryByText(RULES_NEVER_REVIEWED)).not.toBeInTheDocument()
    expect(screen.queryByText(RULES_REVIEWED_CURRENT)).not.toBeInTheDocument()
  })
})
