import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/components/mission-control/useBoardRetry', () => ({ useBoardRetry: () => vi.fn() }))
vi.mock('@/components/mission-control/useBoardSkip', () => ({ useBoardSkip: () => vi.fn() }))
vi.mock('@/components/handbook/GuideRenderer', () => ({ GuideRenderer: () => null }))

import { OnboardingLearned } from '@/components/mission-control/OnboardingLearned'

/**
 * ENG-477 — a read that FAILED is not a read that never started.
 *
 * Found on the production run-through (2026-09-02). An Instagram read failed with
 * `private_or_unavailable`; the board had the sentence ready — "That account is private or no longer
 * available." — and screen 2 announced "Not started", because the page collapsed every board state
 * that was not done/working/not_applicable into `pending`.
 *
 * The difference decides what the operator does next, in front of the client: "Not started" points
 * at "Start this read", which for a private or deleted account fails again identically, while the
 * reason points at "Build without it" — the move that actually gets them live.
 */

const BASE = {
  workspaceId: '11111111-1111-1111-1111-111111111111',
  workspaceName: 'Fintech Futures',
  sampleLensMarkdown: null,
  summary: {
    voice: null,
    audience: null,
    covers: [],
    never: [],
    typicalWords: null,
    sources: [],
  },
  findings: [],
  complete: false,
} as const

function renderWithStep(step: Record<string, unknown>) {
  return render(
    <OnboardingLearned
      {...(BASE as never)}
      steps={[
        { id: 'website', label: 'Their website', state: 'done' },
        step,
        { id: 'sample_lens', label: 'Their writing', state: 'working' },
      ]}
    />,
  )
}

describe('screen 2 tells a failed read apart from one that never began', () => {
  it('says "Could not read", not "Not started", when the read failed', () => {
    renderWithStep({
      id: 'instagram',
      label: 'Their Instagram',
      state: 'failed',
      detail: 'That account is private or no longer available.',
      retryable: true,
      skippable: true,
    })

    const row = screen.getByTestId('learn-step-instagram')
    expect(row).toHaveTextContent('Could not read')
    expect(row).not.toHaveTextContent('Not started')
  })

  it("carries the board's reason so a pointless retry is visible as pointless", () => {
    renderWithStep({
      id: 'instagram',
      label: 'Their Instagram',
      state: 'failed',
      detail: 'That account is private or no longer available.',
      retryable: true,
      skippable: true,
    })

    expect(screen.getByTestId('learn-step-instagram')).toHaveTextContent(
      'That account is private or no longer available.',
    )
  })

  it('still offers the way out on a failed row — both buttons, as the board says', () => {
    // The board answers `retryable: true, skippable: true` for a failed source precisely because a
    // retry can be a dead end. Gating the buttons on `pending` alone hid them exactly when the
    // operator needed them most.
    renderWithStep({
      id: 'instagram',
      label: 'Their Instagram',
      state: 'failed',
      detail: 'That account is private or no longer available.',
      retryable: true,
      skippable: true,
    })

    expect(screen.getByRole('button', { name: /start this read/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /build without it/i })).toBeInTheDocument()
  })

  it('still says "Not started" for a source that genuinely never began', () => {
    renderWithStep({
      id: 'instagram',
      label: 'Their Instagram',
      state: 'pending',
      retryable: true,
      skippable: true,
    })

    const row = screen.getByTestId('learn-step-instagram')
    expect(row).toHaveTextContent('Not started')
    expect(row).not.toHaveTextContent('Could not read')
  })
})
