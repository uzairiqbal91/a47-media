/**
 * ENG-848 — the chat says what the pipeline is doing, and notices the change within seconds.
 *
 * C3: the active-task route now carries one server-derived progress line ("Writing the words",
 * "Painting the slides (3 of 5 done)"). The panel shows it — no model call is involved.
 * C1: while the task works, the panel asks every 3 s instead of every 15 s; a task waiting on a
 * person, or a hidden tab, stays at 15 s.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'

vi.mock('@/app/w/[workspaceId]/actions', () => ({ uploadChatAttachment: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))
vi.mock('../WorkspaceProvider', () => ({
  useWorkspace: () => ({
    workspace: { id: 'ws-1', name: 'Client' },
    viewerName: 'Andre',
    bumpFeedRefresh: vi.fn(),
    feedRefreshKey: 0,
    setPendingGeneration: vi.fn(),
    setActiveConversationId: vi.fn(),
  }),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/w/ws-1',
  useSearchParams: () => new URLSearchParams(),
}))

import {
  ChatPanel,
  ACTIVE_TASK_FAST_POLL_MS,
  ACTIVE_TASK_POLL_MS,
  activeTaskPollDelayMs,
  runningStepProgressLabel,
} from '../ChatPanel'
import {
  ACTIVE_RUNS_FAST_POLL_MS,
  ACTIVE_RUNS_POLL_MS,
  activeRunsPollDelayMs,
} from '../useActiveRunsPoller'

const CONV = '11111111-2222-4333-8444-555555555555'
const TASK = 'task-1'

let taskPayload: Record<string, unknown> | null = null
let activeTaskCalls = 0

function runningTask(progress: string | null) {
  return {
    id: TASK,
    status: 'running',
    currentStage: 'running',
    waitReason: null,
    waitSequence: 0,
    pendingApprovals: [],
    progress,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  taskPayload = null
  activeTaskCalls = 0
  Element.prototype.scrollIntoView = vi.fn()
  global.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/active-task')) {
      activeTaskCalls += 1
      return new Response(JSON.stringify({ task: taskPayload, latest: null }), { status: 200 })
    }
    if (url.includes('/stream')) throw new TypeError('no stream in jsdom')
    if (url.includes('/messages')) {
      return new Response(JSON.stringify({ messages: [] }), { status: 200 })
    }
    if (url.includes('/conversations')) {
      return new Response(
        JSON.stringify({
          conversations: [
            { id: CONV, title: 'Fed carousel', updated_at: '2026-09-26T00:00:00Z', canReply: true },
          ],
        }),
        { status: 200 },
      )
    }
    throw new Error(`unexpected fetch: ${url}`)
  }) as unknown as typeof fetch
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function openConversation() {
  render(<ChatPanel />)
  fireEvent.click(await screen.findByRole('button', { name: /Online/ }))
  fireEvent.click(await screen.findByText('Fed carousel'))
  await waitFor(() => expect(activeTaskCalls).toBeGreaterThan(0))
}

describe('ENG-848 C3 — the progress line reaches the chat', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })

  it('shows the server line and follows it as the pipeline moves on', async () => {
    taskPayload = runningTask('Writing the words')
    await openConversation()
    expect(await screen.findByText('Writing the words')).toBeInTheDocument()

    taskPayload = runningTask('Painting the slides (3 of 5 done)')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ACTIVE_TASK_FAST_POLL_MS + 50)
    })
    expect(await screen.findByText('Painting the slides (3 of 5 done)')).toBeInTheDocument()
  })

  it('asks every few seconds while the task works', async () => {
    taskPayload = runningTask(null)
    await openConversation()
    const before = activeTaskCalls
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ACTIVE_TASK_FAST_POLL_MS * 3 + 100)
    })
    // At the old 15 s cadence this window would hold no poll at all.
    expect(activeTaskCalls - before).toBeGreaterThanOrEqual(2)
  })
})

describe('ENG-848 poll cadence decisions', () => {
  it('is fast only while the task is working and the tab is visible', () => {
    expect(activeTaskPollDelayMs({ status: 'running' }, false)).toBe(ACTIVE_TASK_FAST_POLL_MS)
    expect(activeTaskPollDelayMs({ status: 'queued' }, false)).toBe(ACTIVE_TASK_FAST_POLL_MS)
    expect(activeTaskPollDelayMs({ status: 'waiting' }, false)).toBe(ACTIVE_TASK_POLL_MS)
    expect(activeTaskPollDelayMs({ status: 'running' }, true)).toBe(ACTIVE_TASK_POLL_MS)
    expect(activeTaskPollDelayMs(null, false)).toBe(ACTIVE_TASK_POLL_MS)
  })

  it('polls /active-runs faster only while a piece is being made', () => {
    const run = (status: string) => ({ id: 'r', status, createdAt: '2026-09-26T00:00:00Z' })
    expect(activeRunsPollDelayMs([run('generating')], false)).toBe(ACTIVE_RUNS_FAST_POLL_MS)
    // A queued graphic drains on the render queue's minute clock — no fast polling for it.
    expect(activeRunsPollDelayMs([run('awaiting_image')], false)).toBe(ACTIVE_RUNS_POLL_MS)
    expect(activeRunsPollDelayMs([], false)).toBe(ACTIVE_RUNS_POLL_MS)
    expect(activeRunsPollDelayMs([run('generating')], true)).toBe(ACTIVE_RUNS_POLL_MS)
  })

  it('joins the progress line and the clock on the running step', () => {
    expect(runningStepProgressLabel('Writing the words', '1m 5s elapsed')).toBe('Writing the words · 1m 5s elapsed')
    expect(runningStepProgressLabel(null, '20s elapsed')).toBe('20s elapsed')
    expect(runningStepProgressLabel('  ', null)).toBeNull()
  })
})
