/**
 * ENG-491 — what the panel does when a turn's STREAM ends.
 *
 * The stream ending and the task ending are different events, and the panel has to tell them
 * apart from one `/active-task` read. Both directions are load-bearing and neither was covered
 * until review pointed it out:
 *
 * R5 — a turn that PARKED keeps its task (so the question card can render) and must NOT reconcile
 *      against the database, because the loop has not written that turn's rows yet.
 * R6 — a turn that FINISHED must not adopt the task, even though the endpoint still answers
 *      `running` for several seconds afterwards. `src/workflows/agent-turn.ts` emits the UI finish
 *      chunk, then persists, then generates a conversation title with an LLM call, and only THEN
 *      calls `markTaskTerminal`. Adopting inside that window puts a progress spinner back on a
 *      finished turn, which the 8s poll then needs two missed ticks to clear — a regression on
 *      every ordinary turn, traded for the bug this ticket is about.
 *
 * `@ai-sdk/react` is mocked here so the test can invoke `onFinish` directly. The rest of the suite
 * (`eng491-live-view-truth`) runs the real hook; driving a genuine stream finish through it in
 * jsdom is not something this repo is set up for.
 *
 * R7 — answering a parked question reconnects to the same task. Without this the server keeps
 * writing and the transcript freezes until a reload.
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

const chatSpies = vi.hoisted(() => ({
  resumeStream: vi.fn(() => Promise.resolve()),
  setMessages: vi.fn(),
}))

/** The panel's `onFinish`, captured so a test can end a turn on demand. */
let capturedOnFinish: ((a: { isAbort: boolean; finishReason?: string }) => unknown) | null = null

vi.mock('@ai-sdk/react', () => ({
  useChat: (options: { onFinish?: (a: { isAbort: boolean; finishReason?: string }) => unknown }) => {
    capturedOnFinish = options.onFinish ?? null
    return {
      messages: [],
      status: 'ready',
      sendMessage: vi.fn(),
      setMessages: chatSpies.setMessages,
      stop: vi.fn(),
      resumeStream: chatSpies.resumeStream,
    }
  },
}))

import { ChatPanel } from '../ChatPanel'

/**
 * ENG-477 — ChatPanel now reads the router.
 *
 * `useFirstPiece` (the consumer of `/w/{id}?prompt=first-piece`) calls `useRouter` and
 * `useSearchParams` to disarm the URL before it auto-sends the first-article brief. Without this
 * mock every render of ChatPanel throws "invariant expected app router to be mounted".
 *
 * `useSearchParams` returns EMPTY on purpose: these files are about the live-view and turn-finish
 * behaviour, and a `prompt=first-piece` param would fire an unrelated agent turn inside them.
 */
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/w/ws-1',
  useSearchParams: () => new URLSearchParams(),
}))


const CONV = '11111111-2222-4333-8444-555555555555'
const TASK = 'task-1'

let taskPayload: Record<string, unknown> | null = null
let fetchMock: ReturnType<typeof vi.fn>

const messageFetches = () =>
  fetchMock.mock.calls.filter(([u]) => String(u).includes('/messages')).length

/** The window after a finish chunk and before `markTaskTerminal` — the row still reads running. */
function stillRunning() {
  return {
    id: TASK,
    status: 'running',
    currentStage: 'writing',
    waitReason: null,
    waitSequence: 0,
    pendingApprovals: [],
  }
}

function parkedOnQuestion() {
  return {
    id: TASK,
    status: 'waiting',
    currentStage: 'waiting',
    waitReason: 'user_input',
    waitSequence: 1,
    inputWaitSequence: 1,
    pendingQuestions: {
      id: 'qs-1',
      waitSequence: 1,
      expiresAt: '2026-09-02T00:00:00Z',
      canAnswer: true,
      questions: [{ question: 'What format works best for you?', options: ['Carousel', 'Article'] }],
    },
    pendingApprovals: [],
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  capturedOnFinish = null
  taskPayload = null
  Element.prototype.scrollIntoView = vi.fn()
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/active-task')) {
      return new Response(JSON.stringify({ task: taskPayload, latest: null }), { status: 200 })
    }
    if (url.includes('/messages')) {
      return new Response(JSON.stringify({ messages: [] }), { status: 200 })
    }
    if (url.includes('/input')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    if (url.includes('/conversations')) {
      return new Response(
        JSON.stringify({
          conversations: [
            { id: CONV, title: 'Tariffs explainer', updated_at: '2026-09-01T00:00:00Z', canReply: true },
          ],
        }),
        { status: 200 },
      )
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function openConversation() {
  render(<ChatPanel />)
  fireEvent.click(await screen.findByRole('button', { name: /Online/ }))
  fireEvent.click(await screen.findByText('Tariffs explainer'))
  await waitFor(() => expect(capturedOnFinish).not.toBeNull())
}

describe('ENG-491 R5 — a stream that ends on a PARKED task', () => {
  it('keeps the task, renders the question, and does not reconcile the turn away', async () => {
    taskPayload = null
    await openConversation()
    const before = messageFetches()
    // Opening a conversation legitimately clears the SDK copy; only the FINISH is under test here.
    chatSpies.setMessages.mockClear()

    taskPayload = parkedOnQuestion()
    await act(async () => {
      await capturedOnFinish?.({ isAbort: false, finishReason: 'stop' })
    })

    expect(await screen.findByText('What format works best for you?')).toBeInTheDocument()
    // The turn is NOT over, so its rows must not be swapped for database state that does not have
    // them yet — that swap is what blanked the transcript in the audit.
    expect(messageFetches()).toBe(before)
    expect(chatSpies.setMessages).not.toHaveBeenCalledWith([])
  })
})

describe('ENG-491 R6 — a stream that ends on a task the server has not marked terminal yet', () => {
  it('does NOT adopt a running task, and hands the turn over to the database as before', async () => {
    taskPayload = null
    await openConversation()
    const before = messageFetches()
    chatSpies.setMessages.mockClear()

    // The endpoint answers `running` for seconds after a perfectly ordinary turn ends.
    taskPayload = stillRunning()
    await act(async () => {
      await capturedOnFinish?.({ isAbort: false, finishReason: 'stop' })
    })

    // No progress chip: adopting here would spin on a finished turn until the poll missed twice.
    expect(screen.queryByText(/Writing/)).not.toBeInTheDocument()
    // And the normal end-of-turn handover still happens.
    await waitFor(() => expect(messageFetches()).toBeGreaterThan(before))
    expect(chatSpies.setMessages).toHaveBeenCalledWith([])
  })
})

describe('ENG-491 R7 — answering a parked question reconnects to the run', () => {
  it('calls resumeStream after the answer POST so the next words are not stuck behind a reload', async () => {
    taskPayload = parkedOnQuestion()
    await openConversation()
    chatSpies.resumeStream.mockClear()

    fireEvent.click(await screen.findByText('Article'))
    await waitFor(() => expect(chatSpies.resumeStream).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Article' })).not.toBeInTheDocument()
    // The interview stays in the transcript after the card unmounts.
    expect(screen.getByText(/What format works best for you\?/)).toBeInTheDocument()
    expect(screen.getByText('Article')).toBeInTheDocument()
  })
})

describe('ENG-491 R8 — a later finish after answering still hands over', () => {
  it('does not treat answeredWaitRef as a standing resume after the first reconnect', async () => {
    taskPayload = parkedOnQuestion()
    await openConversation()
    fireEvent.click(await screen.findByText('Article'))
    await waitFor(() => expect(chatSpies.resumeStream).toHaveBeenCalled())
    chatSpies.resumeStream.mockClear()
    chatSpies.setMessages.mockClear()
    const before = messageFetches()

    // Generation finished. The answered-wait ref is still set (it lasts until a switch), but this
    // finish must hand the turn to the database — not reconnect again.
    taskPayload = stillRunning()
    await act(async () => {
      await capturedOnFinish?.({ isAbort: false, finishReason: 'stop' })
    })

    await waitFor(() => expect(messageFetches()).toBeGreaterThan(before))
    expect(chatSpies.resumeStream).not.toHaveBeenCalled()
    expect(chatSpies.setMessages).toHaveBeenCalledWith([])
  })
})
