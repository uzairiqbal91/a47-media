/**
 * ENG-421 U4 (R15, R16 · KTD9) — the review notice's four states, and its two halves.
 *
 * This replaces the coverage that lived in `OnboardingFlow-guideline-banner.test.tsx`, deleted with
 * `OnboardingFlow` in U10. It belongs on the component rather than on a host: the notice is mounted
 * by the build board AND by the Brand Book's Rules chapter, and a test pinned to one host says
 * nothing about the other.
 *
 * The discrimination is the whole unit. The banner this replaced was a BOOLEAN, and under U3 every
 * voice edit inserts a fresh unreviewed rulebook version — so that boolean would read "not
 * reviewed" for every actively-maintained client, permanently. "Nobody has ever checked this" and
 * "rebuilt since it was last checked" call for different reactions.
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'

import { RulesReviewNotice } from '@/components/clients/RulesReviewNotice'
import {
  RULES_NEVER_REVIEWED,
  RULES_REBUILDING,
  RULES_REGENERATED_SINCE_REVIEW,
  RULES_REVIEWED_CURRENT,
  RULES_REVIEW_UNKNOWN,
  WRITING_RULES_CONFIRMED_CURRENT,
  WRITING_RULES_CONFIRMED_OLDER,
  WRITING_RULES_UNCONFIRMED,
} from '@/lib/clients/brand-setup-copy'
import type { RulesReviewState } from '@/lib/clients/rules-review-state'

const state = (
  guideline: RulesReviewState['guideline']['kind'],
  writingRules: RulesReviewState['writingRules']['kind'] = 'confirmed_current',
): RulesReviewState =>
  ({ guideline: { kind: guideline }, writingRules: { kind: writingRules } }) as RulesReviewState

describe('the rulebook half (R15)', () => {
  it.each([
    ['never_reviewed', RULES_NEVER_REVIEWED],
    ['rebuilding', RULES_REBUILDING],
    ['regenerated_since_review', RULES_REGENERATED_SINCE_REVIEW],
    ['reviewed_current', RULES_REVIEWED_CURRENT],
    ['unknown', RULES_REVIEW_UNKNOWN],
  ] as const)('renders the %s sentence', (kind, copy) => {
    render(<RulesReviewNotice state={state(kind)} />)

    expect(screen.getByText(copy)).toBeInTheDocument()
  })

  it('says NOTHING about a rulebook that does not exist yet', () => {
    // A notice about the review state of a document nobody has written is noise; the surrounding
    // surface already says there are no rules.
    const { container } = render(<RulesReviewNotice state={state('absent', 'confirmed_current')} />)

    expect(container.textContent).not.toContain('checked')
  })

  it('every state leads with what is TRUE, not with what is owed', () => {
    // An operator who reads "not reviewed" and infers "not working" goes looking for an outage
    // that does not exist. The writer reads the latest saved rules throughout (ENG-404).
    render(<RulesReviewNotice state={state('never_reviewed')} />)

    expect(screen.getByText(RULES_NEVER_REVIEWED).textContent).toContain(
      'The writer is already using them',
    )
  })
})

describe('the writing-limits half (R16)', () => {
  it.each([
    ['unconfirmed', WRITING_RULES_UNCONFIRMED],
    ['confirmed_older_version', WRITING_RULES_CONFIRMED_OLDER],
    ['confirmed_current', WRITING_RULES_CONFIRMED_CURRENT],
  ] as const)('renders the %s sentence', (kind, copy) => {
    render(<RulesReviewNotice state={state('reviewed_current', kind)} />)

    expect(screen.getByText(copy)).toBeInTheDocument()
  })

  it('distinguishes house defaults from an agreement made against an older voice', () => {
    // Different risks, different actions: house defaults forbid nothing, while an older agreement
    // is in force and merely has moved suggestions beside it.
    const { unmount } = render(<RulesReviewNotice state={state('reviewed_current', 'unconfirmed')} />)
    expect(screen.getByText(WRITING_RULES_UNCONFIRMED).textContent).toContain('forbid nothing')
    unmount()

    render(<RulesReviewNotice state={state('reviewed_current', 'confirmed_older_version')} />)
    expect(screen.getByText(WRITING_RULES_CONFIRMED_OLDER).textContent).toContain(
      'still in force',
    )
  })

  it('can be turned OFF where the constraints card sits directly below it', () => {
    // The board does this: saying the same thing twice within one screenful teaches people to skim
    // both. The Brand Book, where the card is further down its chapter, shows both.
    render(
      <RulesReviewNotice state={state('reviewed_current', 'unconfirmed')} includeWritingRules={false} />,
    )

    expect(screen.getByText(RULES_REVIEWED_CURRENT)).toBeInTheDocument()
    expect(screen.queryByText(WRITING_RULES_UNCONFIRMED)).not.toBeInTheDocument()
  })
})

describe('R30 — the state is readable, not inferred from colour', () => {
  it('renders each state as a sentence inside a status region', () => {
    render(<RulesReviewNotice state={state('never_reviewed', 'unconfirmed')} />)

    const region = screen.getByRole('status')
    expect(region.textContent).toContain(RULES_NEVER_REVIEWED)
    expect(region.textContent).toContain(WRITING_RULES_UNCONFIRMED)
  })

  it('renders nothing at all when there is nothing to say', () => {
    const { container } = render(
      <RulesReviewNotice state={state('absent')} includeWritingRules={false} />,
    )

    expect(container.firstChild).toBeNull()
  })
})
