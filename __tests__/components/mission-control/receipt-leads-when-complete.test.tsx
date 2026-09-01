import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

import { OnboardingBoard } from '@/components/mission-control/OnboardingBoard'
import {
  BOARD_ROW_IDS,
  type BoardRow,
  type BoardRowId,
  type BoardRowState,
} from '@/lib/clients/onboarding-board'

/**
 * ENG-477 U5 — the decision comes FIRST once there is one to make.
 *
 * This is the plan's highest-value change, and it is one measured number: on the cleaner of the two
 * real onboardings (prod, 2026-08-28) the gap between the chain finishing and apply being clicked
 * was **26 minutes** — the largest block in the whole flow, and 3× what the plan had budgeted.
 *
 * Part of that is pure information architecture: the receipt used to render BELOW all seven rows
 * and every editor mounted under them, so reaching the decision meant scrolling past all of it.
 *
 * These tests pin the inversion. They deliberately assert POSITION and DISCLOSURE rather than
 * "the receipt is present" — a test that only checked presence would have passed against the old
 * layout too, and would have proved nothing about the thing that costs the minutes.
 */

vi.mock('@/components/mission-control/useBoardRetry', () => ({
  useBoardRetry: () => ({ retry: vi.fn(), retrying: null }),
}))
vi.mock('@/components/mission-control/useBoardSkip', () => ({
  useBoardSkip: () => ({ skip: vi.fn(), skipping: null }),
}))
vi.mock('@/components/clients/RulesReviewNotice', () => ({
  RulesReviewNotice: () => null,
}))
// The board calls `router.refresh()` when a row reaches a new terminal state, so that the SERVER
// re-renders and delivers the content that row just produced (the questions, a lens, the receipt).
// Rendering it outside a router therefore throws "invariant expected app router to be mounted".
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
}))

function row(id: BoardRowId, state: BoardRowState): BoardRow {
  return {
    id,
    label: id,
    description: `what ${id} does`,
    state,
    detail: null,
    startedAt: null,
    retryable: false,
    skippable: false,
    skipped: false,
  }
}

function boardProps(state: BoardRowState) {
  const rows = BOARD_ROW_IDS.map((id) => row(id, state))
  return {
    workspaceId: 'ws-1',
    workspaceName: 'The National',
    initial: {
      rows,
      complete: rows.every((r) => r.state === 'done' || r.state === 'not_applicable'),
      anyInFlight: state === 'working',
      rulesReview: {
        guideline: { kind: 'never_reviewed' as const },
        writingRules: { kind: 'unconfirmed' as const },
      },
    },
    // The verdict chapter — the only one where a receipt exists to lead.
    chapter: 'verdict' as const,
    receiptSlot: <div data-testid="receipt-marker">the verdict</div>,
  }
}

describe('ENG-477 U5 — the receipt leads once the board is complete', () => {
  it('puts the verdict BEFORE the steps in the document', () => {
    const { container } = render(<OnboardingBoard {...boardProps('done')} />)

    const receipt = screen.getByTestId('receipt-marker')
    // `master_lens`, not BOARD_ROW_IDS[0]: that is `website`, which ENG-477 folded into the
    // grouped "Learning their look" step, and which now belongs to the READ chapter rather than
    // this one. The verdict's own rows are the lens and the rulebook.
    const firstRow = screen.getByTestId('board-row-master_lens')

    // DOCUMENT_POSITION_FOLLOWING — the row comes after the receipt. This is the whole unit.
    // eslint-disable-next-line no-bitwise
    const receiptComesFirst = Boolean(
      receipt.compareDocumentPosition(firstRow) & Node.DOCUMENT_POSITION_FOLLOWING,
    )

    expect(receiptComesFirst).toBe(true)
    expect(container).toBeTruthy()
  })

  it('collapses the steps behind a disclosure, so the default is read-the-conclusion', () => {
    render(<OnboardingBoard {...boardProps('done')} />)

    const details = document.querySelector('details')
    expect(details).not.toBeNull()
    // Closed by default. An open disclosure would restore the old scroll cost with extra markup.
    expect(details?.open).toBe(false)
    // The steps are INSIDE it — hidden by default, never removed. Nothing becomes unreachable.
    expect(details?.querySelector('[data-testid="board-row-master_lens"]')).not.toBeNull()
  })

  it('names how much is behind the disclosure rather than hiding the count', () => {
    render(<OnboardingBoard {...boardProps('done')} />)

    expect(screen.getByText(/all 7 steps/i)).toBeTruthy()
  })

  it('leaves the old order alone while the board is still working', () => {
    // Before there is a conclusion, the rows ARE the story. Collapsing them then would hide the
    // only thing on the screen worth looking at.
    render(<OnboardingBoard {...boardProps('queued')} />)

    expect(document.querySelector('details')).toBeNull()
    expect(screen.queryByTestId('receipt-marker')).toBeNull()
    expect(screen.getByTestId('board-row-master_lens')).toBeTruthy()
  })

  it('keeps every state readable as TEXT, not colour alone (R18)', () => {
    render(<OnboardingBoard {...boardProps('queued')} />)

    // Each row carries its state in words a client could read — "Not started", never the internal
    // `queued`. The flattening from filled tiles to text colour in U2 makes this load-bearing
    // rather than belt-and-braces: the words are now the primary carrier.
    //
    // Two rows, not seven: the verdict chapter shows the lens and the rulebook. The other five are
    // still polled and still advancing, they just belong to earlier screens.
    expect(screen.getAllByText('Not started').length).toBeGreaterThanOrEqual(2)
  })
})
