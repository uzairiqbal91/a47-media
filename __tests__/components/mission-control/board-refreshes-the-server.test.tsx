import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, act } from '@testing-library/react'

const refreshMock = vi.fn()

vi.mock('@/components/mission-control/useBoardRetry', () => ({
  useBoardRetry: () => ({ retry: vi.fn(), retrying: null }),
}))
vi.mock('@/components/mission-control/useBoardSkip', () => ({
  useBoardSkip: () => ({ skip: vi.fn(), skipping: null }),
}))
vi.mock('@/components/clients/RulesReviewNotice', () => ({ RulesReviewNotice: () => null }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: refreshMock, replace: vi.fn(), push: vi.fn() }),
}))

import { OnboardingBoard } from '@/components/mission-control/OnboardingBoard'
import { BOARD_ROW_IDS, type BoardRow, type BoardRowState } from '@/lib/clients/onboarding-board'

/**
 * ENG-477 — the board must pull the SERVER's render, not just its own JSON.
 *
 * Reported from a live Torchlight AI run-through: *"The writing of the interview questions is done,
 * but I don't see any interview question. Only once I refresh the page, then they all come out."*
 * Same for the sample lens and the master lens.
 *
 * The cause was a split the board never reconciled. Its poll updates row STATES (JSON from
 * `/onboarding/board`), but each row's CONTENT arrives as a `slot` prop rendered by the server
 * component. So a row could turn green while the thing it had just produced stayed invisible, and
 * the only escape was F5.
 *
 * Both halves matter and both are tested here: it MUST refresh when a row changes state, and it
 * must NOT refresh on every tick — the poll is every 8s and the page runs seven Supabase reads.
 */

function row(id: (typeof BOARD_ROW_IDS)[number], state: BoardRowState): BoardRow {
  return {
    id,
    label: id,
    description: '',
    state,
    detail: null,
    startedAt: null,
    retryable: false,
    skippable: false,
    skipped: false,
  }
}

function boardState(overrides: Partial<Record<string, BoardRowState>> = {}) {
  const rows = BOARD_ROW_IDS.map((id) => row(id, (overrides[id] as BoardRowState) ?? 'working'))
  return {
    rows,
    complete: false,
    anyInFlight: true,
    rulesReview: {
      guideline: { kind: 'never_reviewed' as const },
      writingRules: { kind: 'unconfirmed' as const },
    },
  }
}

function renderBoard(initial: ReturnType<typeof boardState>) {
  return render(
    <OnboardingBoard
      workspaceId="ws-1"
      workspaceName="Torchlight AI"
      chapter="read"
      initial={initial}
    />,
  )
}

/** Advance past one poll interval and let the fetch promise settle. */
async function tickOnePoll() {
  await act(async () => {
    vi.advanceTimersByTime(8_000)
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  refreshMock.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the board pulls the server render when a row finishes', () => {
  it('refreshes when a row moves from working to done', async () => {
    // The exact reported case: the interview-questions row completes, and its questions live in a
    // server-rendered slot the poll cannot fetch.
    const next = boardState({ interview_questions: 'done' })
    global.fetch = vi.fn(
      async () => new Response(JSON.stringify(next), { status: 200 }),
    ) as unknown as typeof fetch

    renderBoard(boardState())
    await tickOnePoll()

    expect(refreshMock).toHaveBeenCalled()
  })

  it('does NOT refresh when nothing changed', async () => {
    // Seven Supabase reads every 8 seconds would be a self-inflicted load problem, and the whole
    // point of polling JSON is that it is cheap.
    const unchanged = boardState()
    global.fetch = vi.fn(
      async () => new Response(JSON.stringify(unchanged), { status: 200 }),
    ) as unknown as typeof fetch

    renderBoard(boardState())
    await tickOnePoll()
    await tickOnePoll()

    expect(refreshMock).not.toHaveBeenCalled()
  })

  it('does not refresh on a dropped poll', async () => {
    global.fetch = vi.fn(async () => new Response('', { status: 500 })) as unknown as typeof fetch

    renderBoard(boardState())
    await tickOnePoll()

    // A network hiccup is not news, and must not trigger a full server re-render.
    expect(refreshMock).not.toHaveBeenCalled()
  })
})
