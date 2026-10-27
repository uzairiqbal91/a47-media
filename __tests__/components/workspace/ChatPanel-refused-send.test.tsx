import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

/**
 * ENG-540 — a send the server refuses with 429 told the operator "Connection to agent lost. Please
 * try again." and dropped the text they had written.
 *
 * Both halves were wrong. The connection was fine; the conversation already had a turn running, so
 * retrying was the one action that could not succeed — and the refused message never reaches the
 * database, so once the composer cleared it existed nowhere at all.
 *
 * Layer 1 said the right words and handed the text back. This file covers Layer 2: holding the send
 * and re-issuing it, under the SAME `clientRequestId`, until the conversation frees up.
 *
 * How long it holds is decided by the server. An earlier version stopped at a flat two minutes and
 * so gave up on healthy work — an article turn outlives that easily — so the panel now keeps waiting
 * for as long as it can see a live turn on the conversation, and gives up in seconds when it cannot.
 */

const mocks = vi.hoisted(() => ({
  uploadChatAttachment: vi.fn(),
  sendMessages: vi.fn(),
  reconnectToStream: vi.fn(),
  createTransport: vi.fn(),
  bumpFeedRefresh: vi.fn(),
  setPendingGeneration: vi.fn(),
  setActiveConversationId: vi.fn(),
}))

vi.mock('@/components/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({
    workspace: { id: 'workspace-1', name: 'Acme' },
    viewerName: 'Ada',
    bumpFeedRefresh: mocks.bumpFeedRefresh,
    feedRefreshKey: 0,
    setPendingGeneration: mocks.setPendingGeneration,
    setActiveConversationId: mocks.setActiveConversationId,
  }),
}))
vi.mock('@/lib/agent/client/a47-workflow-chat-transport', () => ({
  createA47WorkflowChatTransport: mocks.createTransport,
}))
vi.mock('@/app/w/[workspaceId]/actions', () => ({
  uploadChatAttachment: mocks.uploadChatAttachment,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

import { ACTIVE_TASK_POLL_MS, ChatPanel } from '@/components/workspace/ChatPanel'
import { AGENT_BUSY_CODE } from '@/lib/agent/client/chat-send-errors'
import {
  QUEUE_MAX_WAIT_MS,
  QUEUE_RETRY_BASE_MS,
  QUEUE_RETRY_MAX_MS,
} from '@/lib/agent/client/chat-send-queue'

interface TransportOptions {
  clientRequestId: () => string
  onTaskId: (taskId: string) => void
  onConversationId: (conversationId: string) => void
}

const CONVERSATION = '77777777-7777-4777-8777-777777777777'

/**
 * What `/active-task` answers for this conversation — the other tab's turn, in the default case.
 * This is the signal the queue now waits on, so every test states it.
 */
let liveTask: Record<string, unknown> | null = null

/** The other tab's turn, parked on a question — nonterminal, so the conversation stays busy. */
function parkedOnQuestion(): Record<string, unknown> {
  return {
    id: 'task-other',
    status: 'waiting',
    waitReason: 'user_input',
    waitSequence: 1,
    inputWaitSequence: 1,
    pendingQuestions: {
      id: 'question-set-1',
      waitSequence: 1,
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      questions: [{ question: 'Which market should I lead with?', options: ['Pakistan', 'Saudi'] }],
      canAnswer: true,
    },
  }
}

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
}

/** Exactly what `WorkflowChatTransport` throws for a non-2xx send: status and body in one message. */
function refusedSend(): Error {
  return new Error(`Failed to fetch chat: 429 ${JSON.stringify({
    error: 'The agent is still finishing the previous message in this conversation.',
    code: AGENT_BUSY_CODE,
  })}`)
}

/** The options the panel handed the transport on its most recent build. */
function transportOptions(): TransportOptions {
  const calls = mocks.createTransport.mock.calls
  return calls[calls.length - 1][0] as TransportOptions
}

const TYPED = 'Summarise the fintech roundup'

describe('ChatPanel — a send the server refused', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Pinned so a delay under test is the backoff itself, not the backoff plus a random spread.
    vi.spyOn(Math, 'random').mockReturnValue(0)
    // The ordinary case this feature exists for: another tab is mid-turn on this conversation.
    liveTask = { id: 'task-other', status: 'running' }
    URL.createObjectURL = vi.fn(() => 'blob:local-preview')
    URL.revokeObjectURL = vi.fn()
    mocks.createTransport.mockReturnValue({
      sendMessages: mocks.sendMessages,
      reconnectToStream: mocks.reconnectToStream,
    })
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/conversations?limit=20')) return jsonResponse({ conversations: [] })
      if (url.includes('/active-task')) return jsonResponse({ task: liveTask })
      if (url.includes('/input')) return jsonResponse({ ok: true })
      return jsonResponse({ error: `Unhandled ${url}` }, { status: 404 })
    }) as never
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  /**
   * Fake timers only AFTER the panel has mounted and settled: Testing Library's `findBy*` waits on
   * timers itself, so switching earlier hangs the query rather than the code under test.
   */
  async function sendAndHold(): Promise<HTMLTextAreaElement> {
    mocks.sendMessages.mockRejectedValue(refusedSend())
    const input = await mountChat()
    vi.useFakeTimers()
    // After the switch on purpose: the panel's 8-second active-task poll is an interval, and one
    // created under real timers would never fire for a test that only advances the fake clock.
    await attachConversation()
    fireEvent.change(input, { target: { value: TYPED } })
    fireEvent.click(screen.getByTitle('Send'))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    return input
  }

  /**
   * Mounted and sitting on an existing conversation, which is where a refusal actually happens: the
   * operator opened the conversation another tab is already working in. Without an id there is no
   * conversation to ask about, and the queue treats a refusal as unexplained.
   */
  async function mountChat(): Promise<HTMLTextAreaElement> {
    render(<ChatPanel />)
    fireEvent.click(await screen.findByTitle('New Chat'))
    return await screen.findByPlaceholderText(/Message Acme agent/) as HTMLTextAreaElement
  }

  /** The server mints the conversation id mid-stream; without one there is nothing to ask about. */
  async function attachConversation() {
    await act(async () => { transportOptions().onConversationId(CONVERSATION) })
  }

  /**
   * A held send, and then the turn it is waiting for parks on a question.
   *
   * The park reaches this tab through the 8-second poll, which only runs while something is live —
   * so it is delivered during a retry that is still in flight.
   */
  async function holdThenPark(): Promise<HTMLTextAreaElement> {
    const input = await sendAndHold()
    await park()
    return input
  }

  /** The running turn stops on a question, and this tab hears about it during a retry. */
  async function park() {
    liveTask = parkedOnQuestion()
    // The poll only runs while a send is still in flight, and it first fires at
    // ACTIVE_TASK_POLL_MS. Keep this retry pending across that tick.
    mocks.sendMessages.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      setTimeout(() => reject(refusedSend()), ACTIVE_TASK_POLL_MS + 5_000)
    }))
    await act(async () => { await vi.advanceTimersByTimeAsync(ACTIVE_TASK_POLL_MS + 1_000) })
  }

  /**
   * The tab that STARTED the running turn, now holding a follow-up of its own — one operator typing
   * a second instruction before the first has finished. The question that follows is theirs.
   */
  async function ownThenPark(): Promise<HTMLTextAreaElement> {
    const input = await mountChat()
    vi.useFakeTimers()
    await attachConversation()
    // ENG-1719 — Enter during a turn the panel can SEE is now kept in the box, not sent. So this
    // tab's own turn is accepted (it owns `task-other`) and its stream finishes, while the server is
    // still wrapping it up and refuses the follow-up — the window a held send of one's own comes from.
    mocks.sendMessages.mockImplementationOnce(async () => {
      transportOptions().onTaskId('task-other')
      return new ReadableStream({
        start(controller) {
          controller.enqueue({ type: 'start' })
          controller.enqueue({ type: 'finish', finishReason: 'stop' })
          controller.close()
        },
      })
    })
    mocks.sendMessages.mockRejectedValue(refusedSend())
    fireEvent.change(input, { target: { value: 'Make a carousel' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    fireEvent.change(input, { target: { value: TYPED } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    await park()
    return input
  }

  /** `queryByText` also matches the composer, whose value is its text content. */
  function bubblesSaying(text: string): HTMLElement[] {
    return screen.queryAllByText(text).filter((el) => el.tagName !== 'TEXTAREA')
  }

  async function sendAndFail(error: Error) {
    mocks.sendMessages.mockRejectedValue(error)
    const input = await mountChat()
    await attachConversation()
    fireEvent.change(input, { target: { value: TYPED } })
    fireEvent.click(screen.getByTitle('Send'))
    await waitFor(() => expect(mocks.sendMessages).toHaveBeenCalled())
    return input
  }

  it('queues the send instead of reporting a lost connection', async () => {
    await sendAndFail(refusedSend())

    expect(await screen.findByText(/waiting for the current message to finish/i))
      .toBeInTheDocument()
    // The specific regression: one generic notice stood in for every failure.
    expect(screen.queryByText(/connection to agent lost/i)).not.toBeInTheDocument()
    // Layer 1's wording is a FALLBACK now. While the queue is holding, "send it again once that one
    // lands" is an instruction to do by hand what the panel is already doing.
    expect(screen.queryByText(/send it again once that one lands/i)).not.toBeInTheDocument()
  })

  it('locks the composer while the send is held', async () => {
    const input = await sendAndFail(refusedSend())

    // The words are already held. A composer that still accepts typing invites the operator to
    // retype and re-send the message the queue is about to deliver.
    await waitFor(() => expect(input).toBeDisabled())
    expect(screen.getByTitle('Send')).toBeDisabled()
  })

  it('re-issues the held send under the SAME client request id', async () => {
    await sendAndHold()

    const firstId = transportOptions().clientRequestId()
    expect(mocks.sendMessages).toHaveBeenCalledTimes(1)

    await act(async () => { await vi.advanceTimersByTimeAsync(QUEUE_RETRY_BASE_MS + 100) })

    expect(mocks.sendMessages).toHaveBeenCalledTimes(2)
    // THE invariant. `create_agent_turn` resolves a repeat of this id to the task it already made,
    // before it checks whether the conversation is busy — so a retry cannot open a second turn. A
    // fresh uuid per attempt would send the same instruction once per attempt instead.
    expect(transportOptions().clientRequestId()).toBe(firstId)
  })

  it('adds no second bubble for the retry', async () => {
    await sendAndHold()

    await act(async () => { await vi.advanceTimersByTimeAsync(QUEUE_RETRY_BASE_MS * 4) })

    expect(mocks.sendMessages.mock.calls.length).toBeGreaterThan(1)
    // `regenerate()` repeats the request and keeps the existing message; `sendMessage()` would push
    // another one, so the transcript would grow a copy of the instruction on every attempt.
    expect(bubblesSaying(TYPED)).toHaveLength(1)
  })

  it('clears the wait as soon as the server accepts the send', async () => {
    await sendAndFail(refusedSend())
    expect(await screen.findByText(/waiting for the current message to finish/i))
      .toBeInTheDocument()

    // A task id is the server saying it took the turn — the 429 carries no such header. Releasing
    // here rather than when the reply finishes is what keeps the banner off the whole turn.
    act(() => { transportOptions().onTaskId('task-1') })

    await waitFor(() => {
      expect(screen.queryByText(/waiting for the current message to finish/i))
        .not.toBeInTheDocument()
    })
  })

  it('gives the text back, once, when the operator cancels', async () => {
    const input = await sendAndFail(refusedSend())
    await screen.findByText(/waiting for the current message to finish/i)

    fireEvent.click(screen.getByText('Cancel'))

    await waitFor(() => expect(input.value).toBe(TYPED))
    expect(screen.queryByText(/waiting for the current message to finish/i)).not.toBeInTheDocument()
    // The refused bubble goes with it. Left in place, the operator sees their message twice: once
    // as something they apparently said, once as something they have not sent yet.
    expect(bubblesSaying(TYPED)).toHaveLength(0)
  })

  it('keeps waiting well past the old two-minute deadline while the turn is genuinely running', async () => {
    // THE regression. A flat two-minute clock gave the operator their text back mid-article, with
    // the turn it was waiting for still visibly working in the other tab.
    const input = await sendAndHold()

    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000) })

    expect(screen.getByText(/waiting for the current message to finish/i)).toBeInTheDocument()
    expect(screen.queryByText(/back in the box/i)).not.toBeInTheDocument()
    expect(input).toBeDisabled()
  })

  it('hands the text back in seconds when nothing running explains the refusal', async () => {
    // Refused, but the conversation shows no turn at all. There is nothing to wait for, so waiting
    // would just be silence — and ten minutes of it.
    liveTask = null
    const input = await sendAndHold()

    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })

    expect(screen.getByText(/nothing is running that explains it/i)).toBeInTheDocument()
    expect(input.value).toBe(TYPED)
    expect(input).not.toBeDisabled()
  })

  it('stops at the backstop, so a stuck turn cannot hold a message forever', async () => {
    const input = await sendAndHold()

    // Still "running" the whole way — this is the turn that never ends.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_MAX_WAIT_MS + QUEUE_RETRY_MAX_MS * 2)
    })

    expect(screen.getByText(/has been running for ten minutes/i)).toBeInTheDocument()
    expect(input.value).toBe(TYPED)
    expect(input).not.toBeDisabled()
  })

  it('leaves the composer open when the wait is on a question this tab raised', async () => {
    // Two rules meet here and the queue's must yield. It locks the box so the operator cannot
    // retype words it is already holding — but a pending question is answered BY typing in that
    // box, and answering is what ends the wait. Locked, the queue blocks its own release.
    const input = await ownThenPark()

    expect(screen.getByText(/which market should I lead with/i)).toBeInTheDocument()
    expect(input).not.toBeDisabled()
    // And it says so, instead of telling the operator to wait for themselves.
    expect(screen.getByText(/answer the question above/i)).toBeInTheDocument()
  })

  it('routes what is typed to the question, not into a second send', async () => {
    const input = await ownThenPark()
    const sendsBefore = mocks.sendMessages.mock.calls.length

    fireEvent.change(input, { target: { value: 'Pakistan' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })

    const posts = (global.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls
      .filter((call) => String(call[0]).includes('/input'))
    expect(posts).toHaveLength(1)
    // The held send is still held — this was an answer, not a second attempt at the message.
    expect(mocks.sendMessages.mock.calls.length).toBe(sendsBefore)
  })

  it('does not put another turn\u2019s question in front of a tab whose own send is held', async () => {
    // The complaint this comes from: one tab was asked which market to lead with while all it had
    // typed was "hi". It could not see the prompt behind the question, and answering would have
    // spoken for a turn somebody else's typing started.
    const input = await holdThenPark()

    expect(screen.queryByText(/which market should I lead with/i)).not.toBeInTheDocument()
    // So the queue's own rule stands again here: the box stays shut on the words it is holding.
    expect(input).toBeDisabled()
    expect(screen.getByText(/waiting for the current message to finish/i)).toBeInTheDocument()
  })

  it('keeps the connection wording, and the empty composer, for a genuine transport failure', async () => {
    // A failure we cannot identify may already have started a turn. Refilling the composer there
    // invites the operator to send the same instruction twice, and queueing it would re-send it
    // automatically — worse.
    const input = await sendAndFail(new Error('NetworkError when attempting to fetch resource'))

    expect(await screen.findByText(/connection to agent lost/i)).toBeInTheDocument()
    expect(screen.queryByText(/waiting for the current message to finish/i)).not.toBeInTheDocument()
    expect(input.value).toBe('')
  })
})
