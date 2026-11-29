/**
 * ENG-2474 — the question card stayed on "Getting the questions ready…" until the page was reloaded
 * (production, 29 Nov, twice). `ask_operator` parks the task (`user_input`) a few seconds before
 * its question set is written, and only the active-task poll brings the set to the screen. Three
 * ways that poll failed to:
 *
 * R1 — the hold was polled like a wait on a person (every 15 s), not like work in progress.
 * R2 — a tab coming back into view waited for the next counted tick (a background tab's timers run
 *      once a minute, so five counted ticks were five minutes).
 * R3 — once a turn was settled from the poll, `cancelled = true` stopped the poll for the rest of
 *      the conversation, so a question parked after that never arrived.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'

vi.mock('@/app/w/[workspaceId]/actions', () => ({ uploadChatAttachment: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))
// Stable across renders, as the real provider's are: a fresh function per render would restart
// the poll's effect on every render and hide R3 (the effect's own `cancelled` flag was the bug).
const workspaceContext = vi.hoisted(() => ({
  workspace: { id: 'ws-1', name: 'Client' },
  viewerName: 'Andre',
  bumpFeedRefresh: () => {},
  feedRefreshKey: 0,
  setPendingGeneration: () => {},
  setActiveConversationId: () => {},
}))
vi.mock('../WorkspaceProvider', () => ({ useWorkspace: () => workspaceContext }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/w/ws-1',
  useSearchParams: () => new URLSearchParams(),
}))

import {
  ChatPanel,
  ACTIVE_TASK_FAST_POLL_MS,
  ACTIVE_TASK_POLL_MS,
  QUESTION_SET_FAST_POLL_WINDOW_MS,
  activeTaskPollDelayMs,
  awaitingQuestionSet,
} from '../ChatPanel'

const CONV = '11111111-2222-4333-8444-555555555555'
const TASK = 'task-1'
const QUESTION = 'Which format should the post be?'

function parked(withQuestions: boolean) {
  return {
    id: TASK,
    status: 'waiting',
    currentStage: 'ask_operator',
    waitReason: 'user_input',
    waitSequence: 1,
    inputWaitSequence: 1,
    pendingQuestions: withQuestions
      ? { id: 'qs-1', waitSequence: 1, expiresAt: '2026-11-30T00:00:00Z', canAnswer: true, questions: [{ question: QUESTION, options: ['Carousel', 'Article'] }] }
      : null,
    pendingApprovals: [],
  }
}
const running = { id: TASK, status: 'running', currentStage: 'researching', waitReason: null, waitSequence: 0, pendingApprovals: [] }

/** What the active-task endpoint answers next: a function of how many times it was asked. */
let activeTask: (call: number) => { task: unknown; latest?: unknown } = () => ({ task: null })
let activeTaskCalls = 0

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ shouldAdvanceTime: true })
  activeTaskCalls = 0
  Element.prototype.scrollIntoView = vi.fn()
  global.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/active-task')) {
      activeTaskCalls += 1
      return new Response(JSON.stringify(activeTask(activeTaskCalls)), { status: 200 })
    }
    if (url.includes('/stream')) throw new TypeError('no stream in jsdom')
    if (url.includes('/messages')) return new Response(JSON.stringify({ messages: [] }), { status: 200 })
    if (url.includes('/conversations')) {
      return new Response(JSON.stringify({ conversations: [{ id: CONV, title: 'Brand post', updated_at: '2026-11-29T00:00:00Z', canReply: true }] }), { status: 200 })
    }
    throw new Error(`unexpected fetch: ${url}`)
  }) as unknown as typeof fetch
})

afterEach(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function openConversation() {
  render(<ChatPanel />)
  fireEvent.click(await screen.findByRole('button', { name: /Online/ }))
  fireEvent.click(await screen.findByText('Brand post'))
  await waitFor(() => expect(activeTaskCalls).toBeGreaterThan(0))
}

describe('ENG-2474 R1 — the hold is polled like work in progress', () => {
  it('the question set lands within one fast poll, not fifteen seconds later', async () => {
    let ready = false
    activeTask = () => ({ task: parked(ready) })
    await openConversation()
    expect(await screen.findByText('Getting the questions ready…')).toBeInTheDocument()

    ready = true
    await act(async () => { await vi.advanceTimersByTimeAsync(ACTIVE_TASK_FAST_POLL_MS + 50) })
    expect(await screen.findByText(QUESTION)).toBeInTheDocument()
    expect(screen.queryByText('Getting the questions ready…')).not.toBeInTheDocument()
  })

  it('a hold that outlasts its window (an expired set) goes back to the slow cadence', async () => {
    activeTask = () => ({ task: parked(false) })
    await openConversation()
    expect(await screen.findByText('Getting the questions ready…')).toBeInTheDocument()
    await act(async () => { await vi.advanceTimersByTimeAsync(QUESTION_SET_FAST_POLL_WINDOW_MS + ACTIVE_TASK_POLL_MS) })
    const before = activeTaskCalls
    await act(async () => { await vi.advanceTimersByTimeAsync(ACTIVE_TASK_FAST_POLL_MS * 3 + 50) })
    expect(activeTaskCalls - before).toBeLessThanOrEqual(1)
  })

  it('PURE: only an ask_operator park with no set yet is fast', () => {
    const hold = { status: 'waiting' as const, statusReason: 'user_input' as const, currentStage: 'ask_operator', pendingQuestions: null }
    expect(awaitingQuestionSet(hold)).toBe(true)
    expect(activeTaskPollDelayMs(hold, false)).toBe(ACTIVE_TASK_FAST_POLL_MS)
    // A set on screen, or a plain free-text wait, is a wait on a person.
    const withSet = { ...hold, pendingQuestions: { id: 'q', waitSequence: 1, questions: [], expiresAt: '', canAnswer: true } }
    expect(activeTaskPollDelayMs(withSet, false)).toBe(ACTIVE_TASK_POLL_MS)
    expect(activeTaskPollDelayMs({ ...hold, currentStage: 'waiting' }, false)).toBe(ACTIVE_TASK_POLL_MS)
    // A hidden tab still waits (it polls at once on return instead).
    expect(activeTaskPollDelayMs(hold, true)).toBe(ACTIVE_TASK_POLL_MS)
  })
})

describe('ENG-2474 R2 — a tab coming back into view asks at once', () => {
  it('the set that landed while the tab was hidden shows on return, without waiting for a tick', async () => {
    let ready = false
    activeTask = () => ({ task: parked(ready) })
    await openConversation()
    expect(await screen.findByText('Getting the questions ready…')).toBeInTheDocument()

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    ready = true
    const before = activeTaskCalls
    await act(async () => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
      document.dispatchEvent(new Event('visibilitychange'))
      await Promise.resolve()
    })
    expect(activeTaskCalls).toBeGreaterThan(before)
    expect(await screen.findByText(QUESTION)).toBeInTheDocument()
  })
})

describe('ENG-2474 R3 — settling a turn from the poll does not stop the poll for good', () => {
  it('a task found parked by the dead-turn check still gets its question set', async () => {
    // Parked when opened; then the endpoint briefly misses the task twice (the dead-turn check runs),
    // and the check's own read finds it parked again, its question set still not written.
    let phase: 'parked' | 'gone' | 'ready' = 'parked'
    let goneReads = 0
    activeTask = () => {
      if (phase === 'parked') return { task: parked(false) }
      if (phase === 'ready') return { task: parked(true) }
      goneReads += 1
      return goneReads <= 2 ? { task: null, latest: { id: TASK, status: 'running' } } : { task: parked(false) }
    }
    await openConversation()
    expect(await screen.findByText('Getting the questions ready…')).toBeInTheDocument()
    phase = 'gone'
    await act(async () => { await vi.advanceTimersByTimeAsync(ACTIVE_TASK_POLL_MS * 2 + 100) })
    // The second miss ran the dead-turn check, and its read (the third) found the park.
    await waitFor(() => expect(goneReads).toBeGreaterThanOrEqual(3))
    expect(await screen.findByText('Getting the questions ready…')).toBeInTheDocument()

    // The set is written. The poll must still be running to bring it.
    phase = 'ready'
    await act(async () => { await vi.advanceTimersByTimeAsync(ACTIVE_TASK_POLL_MS + 100) })
    expect(await screen.findByText(QUESTION)).toBeInTheDocument()
  })
})
