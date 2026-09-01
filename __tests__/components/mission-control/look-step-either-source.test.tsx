import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('@/components/mission-control/useBoardRetry', () => ({
  useBoardRetry: () => ({ retry: vi.fn(), retrying: null }),
}))
vi.mock('@/components/mission-control/useBoardSkip', () => ({
  useBoardSkip: () => ({ skip: vi.fn(), skipping: null }),
}))
vi.mock('@/components/clients/RulesReviewNotice', () => ({ RulesReviewNotice: () => null }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
}))

import { OnboardingBoard } from '@/components/mission-control/OnboardingBoard'
import {
  BOARD_ROW_IDS,
  type BoardRow,
  type BoardRowId,
  type BoardRowState,
} from '@/lib/clients/onboarding-board'

/**
 * ENG-477 — "Learning their look" is ONE step, and either source is enough.
 *
 * Andre, from the Torchlight AI run-through: *"as long as the website or instagram link is there,
 * it should be running. If both are not present, then it should be marked as not applicable."*
 *
 * The per-row logic was already right. What was wrong was the reading: a client with no Instagram
 * saw a row saying "Not applicable" beside a working one, which looks like a fault rather than a
 * source they never had. Grouping is presentation only — the two rows still exist underneath so
 * each keeps its own Retry and Skip.
 */

function row(id: BoardRowId, state: BoardRowState, detail: string | null = null): BoardRow {
  return {
    id,
    label: id,
    description: '',
    state,
    detail,
    startedAt: null,
    retryable: false,
    skippable: false,
    skipped: false,
  }
}

function renderWithLook(website: BoardRowState, instagram: BoardRowState) {
  const rows = BOARD_ROW_IDS.map((id) => {
    if (id === 'website') return row('website', website)
    if (id === 'instagram') return row('instagram', instagram)
    return row(id, 'queued')
  })

  render(
    <OnboardingBoard
      workspaceId="ws-1"
      workspaceName="Torchlight AI"
      chapter="read"
      initial={{
        rows,
        complete: false,
        anyInFlight: false,
        rulesReview: {
          guideline: { kind: 'never_reviewed' as const },
          writingRules: { kind: 'unconfirmed' as const },
        },
      }}
    />,
  )

  return screen.getByTestId('board-row-brand_look')
}

describe('the look step is one step', () => {
  it('renders as a single step, not two rows', () => {
    renderWithLook('done', 'not_applicable')

    expect(screen.getByText('Learning their look')).toBeInTheDocument()
    // The two sources no longer render as top-level cards of their own.
    expect(screen.queryByTestId('board-row-website')).toBeNull()
    expect(screen.queryByTestId('board-row-instagram')).toBeNull()
  })

  it('still names each source underneath, so a blocked website is visible', () => {
    renderWithLook('failed', 'done')

    expect(screen.getByText('Website')).toBeInTheDocument()
    expect(screen.getByText('Instagram')).toBeInTheDocument()
  })
})

describe('either source is enough', () => {
  it('is DONE when only the website worked', () => {
    expect(renderWithLook('done', 'not_applicable')).toHaveAttribute('data-state', 'done')
  })

  it('is DONE when only Instagram worked — the reported case', () => {
    // Torchlight AI's shape: a website the scraper could not use, an Instagram that read fine.
    expect(renderWithLook('failed', 'done')).toHaveAttribute('data-state', 'done')
  })

  it('is NOT APPLICABLE only when the client has neither', () => {
    expect(renderWithLook('not_applicable', 'not_applicable')).toHaveAttribute(
      'data-state',
      'not_applicable',
    )
  })

  it('is still WORKING while either source is reading', () => {
    expect(renderWithLook('working', 'not_applicable')).toHaveAttribute('data-state', 'working')
  })

  it('surfaces a genuine double failure rather than hiding it', () => {
    // Grouping must not launder two failures into a calm-looking step: this is the one case where
    // the operator does have to act.
    expect(renderWithLook('failed', 'failed')).toHaveAttribute('data-state', 'failed')
  })

  it('does not report done when one source merely has not started', () => {
    expect(renderWithLook('queued', 'not_applicable')).toHaveAttribute('data-state', 'queued')
  })
})
