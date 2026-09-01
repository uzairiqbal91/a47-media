/**
 * ENG-421 U6 (R6, R8, R30) — the board's rendering, and the one thing it computes for itself.
 *
 * The states come from the server; the TIMEOUT does not. A `working` row past its start-time
 * budget is a dead worker, and the board says so on its own tick rather than waiting for the
 * hourly reaper — otherwise a spinner runs until the operator happens to click something, which is
 * the exact end state R8 forbids.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

// The board now defaults its own retry handler (a prop no host can forget), and that handler uses
// the router. Stubbed here so this file stays about the board's states rather than about routing.
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { OnboardingBoard, withTimeouts } from '@/components/mission-control/OnboardingBoard'
import { BOARD_WORKING_TIMEOUT_MS, type BoardRow } from '@/lib/clients/onboarding-board'
import type { RulesReviewState } from '@/lib/clients/rules-review-state'

const WS = '11111111-1111-4111-8111-111111111111'

const REVIEW: RulesReviewState = {
  guideline: { kind: 'reviewed_current' },
  writingRules: { kind: 'confirmed_current' },
}

function row(overrides: Partial<BoardRow> & Pick<BoardRow, 'id' | 'state'>): BoardRow {
  return {
    label: 'A step',
    description: 'What it does.',
    detail: null,
    startedAt: null,
    retryable: false,
    skippable: false,
    skipped: false,
    ...overrides,
  }
}

/**
 * ENG-477 — the board renders ONE chapter's rows at a time, so a test has to say which.
 *
 * Defaulted to the chapter that owns the first row supplied, so each case below still exercises the
 * rows it was written for without repeating itself. Row-to-chapter mapping is the component's own
 * `CHAPTER_ROW_IDS`.
 */
/** One row in each of the six states an operator can act on, spanning all three chapters. */
const ALL_STATE_ROWS: BoardRow[] = [
  { id: 'website', state: 'done', label: 'A step', description: 'What it does.', detail: null, startedAt: null, retryable: false, skippable: false, skipped: false },
  { id: 'instagram', state: 'not_applicable', label: 'A step', description: 'What it does.', detail: null, startedAt: null, retryable: false, skippable: false, skipped: false },
  { id: 'sample_lens', state: 'working', label: 'A step', description: 'What it does.', detail: null, startedAt: new Date().toISOString(), retryable: false, skippable: false, skipped: false },
  { id: 'transcript', state: 'waiting_on_you', label: 'A step', description: 'What it does.', detail: null, startedAt: null, retryable: false, skippable: false, skipped: false },
  { id: 'master_lens', state: 'needs_input', label: 'A step', description: 'What it does.', detail: 'Missing Tone & Style.', startedAt: null, retryable: false, skippable: false, skipped: false },
  { id: 'rulebook', state: 'unknown', label: 'A step', description: 'What it does.', detail: null, startedAt: null, retryable: false, skippable: false, skipped: false },
]

const CHAPTER_OF: Record<string, 'read' | 'interview' | 'verdict'> = {
  website: 'read',
  instagram: 'read',
  sample_lens: 'read',
  interview_questions: 'interview',
  transcript: 'interview',
  master_lens: 'verdict',
  rulebook: 'verdict',
}

function renderBoard(rows: BoardRow[], extras: Partial<React.ComponentProps<typeof OnboardingBoard>> = {}) {
  return render(
    <OnboardingBoard
      workspaceId={WS}
      workspaceName="south asian desk"
      chapter={CHAPTER_OF[rows[0]?.id] ?? 'read'}
      initial={{
        rows,
        complete: rows.every((r) => r.state === 'done' || r.state === 'not_applicable'),
        anyInFlight: rows.some((r) => r.state === 'working' || r.state === 'queued'),
        rulesReview: REVIEW,
      }}
      {...extras}
    />,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  global.fetch = vi.fn(async () =>
    new Response(JSON.stringify({ rows: [], complete: false, anyInFlight: false, rulesReview: REVIEW }), {
      status: 200,
    }),
  ) as unknown as typeof fetch
})

describe('R8 — a working row past its timeout is a retryable failure, not a spinner', () => {
  it('flips it, and says nothing was lost', () => {
    const startedAt = new Date(Date.now() - BOARD_WORKING_TIMEOUT_MS - 1000).toISOString()

    const [flipped] = withTimeouts([row({ id: 'sample_lens', state: 'working', startedAt })], Date.now())

    expect(flipped).toMatchObject({ state: 'failed', retryable: true })
    expect(flipped.detail).toContain('Nothing is lost')
  })

  it('leaves a working row inside its budget alone', () => {
    const startedAt = new Date(Date.now() - 5_000).toISOString()

    const [kept] = withTimeouts([row({ id: 'sample_lens', state: 'working', startedAt })], Date.now())

    expect(kept.state).toBe('working')
  })

  it('never times out a row that is waiting on a HUMAN', () => {
    // Waiting for an interview to happen is not a stalled robot, and the board holds its place
    // across days (R7).
    const rows = withTimeouts(
      [row({ id: 'transcript', state: 'waiting_on_you', startedAt: '2020-01-01T00:00:00Z' })],
      Date.now(),
    )

    expect(rows[0].state).toBe('waiting_on_you')
  })

  it('leaves a working row with no start time alone rather than guessing', () => {
    const rows = withTimeouts([row({ id: 'rulebook', state: 'working', startedAt: null })], Date.now())

    expect(rows[0].state).toBe('working')
  })
})

describe('R30 — every state is readable as text', () => {
  it('labels each state in words, not only in colour', () => {
    // ENG-477 — the six rows span three chapters now, and the board shows one at a time. So this
    // renders each chapter and asserts the union: the claim ("every state is readable as words,
    // never colour alone") is about the STATES, not about them fitting on one screen.
    const seen = new Set<string>()
    for (const chapter of ['read', 'interview', 'verdict'] as const) {
      const { unmount } = renderBoard(ALL_STATE_ROWS, { chapter })
      for (const el of document.querySelectorAll('span, p')) {
        if (el.textContent) seen.add(el.textContent.trim())
      }
      unmount()
    }

    for (const label of [
      'Done',
      'Not applicable',
      'Working',
      'Waiting on you',
      'Needs your input',
      'Could not check',
    ]) {
      expect(seen, `"${label}" must appear as words somewhere in the flow`).toContain(label)
    }
  })

  it('announces progress politely rather than on every tick', () => {
    renderBoard([row({ id: 'website', state: 'done' })])

    expect(screen.getByLabelText('Build progress')).toHaveAttribute('aria-live', 'polite')
  })
})

describe('what each state offers the operator', () => {
  it('a retryable failure gets a retry', () => {
    const onRetry = vi.fn()
    renderBoard([row({ id: 'website', state: 'failed', detail: 'It broke.', retryable: true })], {
      onRetry,
    })

    fireEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(onRetry).toHaveBeenCalledWith('website')
  })

  it('AE9: a needs_input row gets NO retry — a person has to supply the missing thing', () => {
    const onRetry = vi.fn()
    renderBoard(
      [row({ id: 'transcript', state: 'needs_input', detail: 'Missing Tone & Style.' })],
      { onRetry },
    )

    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument()
    expect(screen.getByText('Missing Tone & Style.')).toBeInTheDocument()
  })

  it('AE8: an unknown row gets a re-check, not a retry — it may already have finished', () => {
    const onRetry = vi.fn()
    renderBoard([row({ id: 'rulebook', state: 'unknown', detail: 'We could not check.' })], {
      onRetry,
    })

    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /check again/i })).toBeInTheDocument()
  })
})

describe('polling', () => {
  it('does not poll a board where everything is terminal', async () => {
    vi.useFakeTimers()
    try {
      renderBoard([row({ id: 'website', state: 'done' }), row({ id: 'transcript', state: 'waiting_on_you' })])
      await vi.advanceTimersByTimeAsync(30_000)
      expect(global.fetch).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('polls while a row is still moving', async () => {
    vi.useFakeTimers()
    try {
      renderBoard([row({ id: 'sample_lens', state: 'working', startedAt: new Date().toISOString() })])
      await vi.advanceTimersByTimeAsync(9_000)
      expect(global.fetch).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the receipt appears only when the board is finished (R18)', () => {
  it('is absent while anything is outstanding', () => {
    renderBoard([row({ id: 'transcript', state: 'waiting_on_you' })], {
      chapter: 'verdict',
      receiptSlot: <div data-testid="receipt" />,
    })

    expect(screen.queryByTestId('receipt')).not.toBeInTheDocument()
  })

  it('appears once every row is done or not-applicable', () => {
    renderBoard(
      [row({ id: 'website', state: 'not_applicable' }), row({ id: 'transcript', state: 'done' })],
      // ENG-477 — the receipt lives on the VERDICT chapter; the read screen has no decision to show.
      { chapter: 'verdict', receiptSlot: <div data-testid="receipt" /> },
    )

    expect(screen.getByTestId('receipt')).toBeInTheDocument()
  })

  it('stays absent while a row is UNKNOWN — a step we could not read is not a finished one', async () => {
    renderBoard([row({ id: 'website', state: 'unknown' }), row({ id: 'transcript', state: 'done' })], {
      chapter: 'verdict',
      receiptSlot: <div data-testid="receipt" />,
    })

    await waitFor(() => expect(screen.queryByTestId('receipt')).not.toBeInTheDocument())
  })
})

/**
 * The second button on an optional source row.
 *
 * "Try again" answers a read that could be made to work. Nothing answered a read that cannot —
 * and because a non-terminal row keeps the receipt off the page, and the receipt is the only
 * surface that promotes a Master Lens, that row was a permanent block on go-live.
 */
describe('skipping an optional source', () => {
  it('offers the skip beside the retry on a failed source', () => {
    const onSkip = vi.fn()
    renderBoard([row({ id: 'website', state: 'failed', retryable: true, skippable: true })], {
      onRetry: vi.fn(),
      onSkip,
    })

    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Skip it' })).toBeInTheDocument()
  })

  it('asks the server to skip THAT row', async () => {
    const onSkip = vi.fn()
    renderBoard([row({ id: 'website', state: 'failed', retryable: true, skippable: true })], {
      onRetry: vi.fn(),
      onSkip,
    })

    fireEvent.click(screen.getByRole('button', { name: 'Skip it' }))

    expect(onSkip).toHaveBeenCalledWith('website', true)
  })

  it('offers the way back on a row already skipped', async () => {
    const onSkip = vi.fn()
    renderBoard(
      [row({ id: 'website', state: 'not_applicable', skippable: true, skipped: true })],
      { onSkip },
    )

    const undo = screen.getByRole('button', { name: 'Read it after all' })
    fireEvent.click(undo)

    // The same route, the other direction. A one-way skip would be a smaller copy of the dead end.
    expect(onSkip).toHaveBeenCalledWith('website', false)
  })

  it('offers nothing to skip on a row that is not an optional source', () => {
    renderBoard([row({ id: 'master_lens', state: 'failed', retryable: true })], {
      onRetry: vi.fn(),
      onSkip: vi.fn(),
    })

    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Skip it' })).not.toBeInTheDocument()
  })

  it('a source read that TIMES OUT is skippable, not just retryable', async () => {
    // The timeout rebuilds the row client-side. It used to set `retryable` alone, so a website read
    // that died in flight became a failed row whose only button reproduced the failure — the same
    // permanent block, reached through the timeout instead of through a recorded failure.
    const startedAt = new Date(Date.now() - BOARD_WORKING_TIMEOUT_MS - 1_000).toISOString()
    renderBoard([row({ id: 'website', state: 'working', startedAt })], {
      onRetry: vi.fn(),
      onSkip: vi.fn(),
    })

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Skip it' })).toBeInTheDocument(),
    )
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('a NON-source row that times out is still not skippable', async () => {
    const startedAt = new Date(Date.now() - BOARD_WORKING_TIMEOUT_MS - 1_000).toISOString()
    renderBoard([row({ id: 'master_lens', state: 'working', startedAt })], {
      onRetry: vi.fn(),
      onSkip: vi.fn(),
    })

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument(),
    )
    expect(screen.queryByRole('button', { name: 'Skip it' })).not.toBeInTheDocument()
  })

  it('lets the receipt appear once the blocking source is skipped', () => {
    renderBoard(
      [
        row({ id: 'website', state: 'not_applicable', skippable: true, skipped: true }),
        row({ id: 'transcript', state: 'done' }),
      ],
      // ENG-477 — the receipt lives on the VERDICT chapter; the read screen has no decision to show.
      { chapter: 'verdict', receiptSlot: <div data-testid="receipt" /> },
    )

    expect(screen.getByTestId('receipt')).toBeInTheDocument()
  })
})
