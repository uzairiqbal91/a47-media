import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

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
// ENG-477 U7 — `ChatPanel` reads the URL now, to consume `?prompt=first-piece` (the param the
// onboarding receipt had been emitting to nobody). An app-router client component rendered outside
// a router throws "invariant expected app router to be mounted". Empty search params here means the
// first-article path stays dormant, which is what these workflow cases want.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

import {
  ChatPanel,
  ACTIVE_TASK_POLL_MS,
  ACTIVE_TASK_FAST_POLL_MS,
  ACTIVE_TASK_GONE_POLLS,
  PARK_RECHECK_DELAYS,
  shouldAdoptPolledTaskAfterStop,
} from '@/components/workspace/ChatPanel'

let activeTaskPayload: unknown
let cancelStatus: 'cancelling' | 'failed'
let pendingCancelResponse: Promise<Response> | null

function chunkStream(chunks: unknown[]): ReadableStream<unknown> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
}

interface TransportOptions {
  conversationId?: () => string | null | undefined
  taskId?: () => string | null | undefined
  reconnectSignal?: () => AbortSignal | undefined
  attachments?: () => readonly { path: string; name: string }[] | undefined
  initialStartIndex?: number
  onTaskId?: (taskId: string) => void
  onConversationId?: (conversationId: string) => void
}

/** The single transport `useChat` holds for the life of the current chat instance. */
function transportOptions(): TransportOptions {
  return mocks.createTransport.mock.calls.at(-1)?.[0] as TransportOptions
}

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
}

/**
 * ENG-2474 — the active-task poll runs one read at a time and measures its cadence on the clock, so
 * a test fakes `setInterval` and `Date` and moves them one tick at a time, letting each poll's read
 * settle before the next tick (a single big jump fires every tick while the first read is in flight).
 */
async function advancePollTicks(ms: number) {
  await act(async () => {
    for (let elapsed = 0; elapsed < ms; elapsed += ACTIVE_TASK_FAST_POLL_MS) {
      await vi.advanceTimersByTimeAsync(ACTIVE_TASK_FAST_POLL_MS)
    }
  })
}

describe('ChatPanel durable workflow integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // jsdom has no object URLs (attachment thumbnails).
    URL.createObjectURL = vi.fn(() => 'blob:local-preview')
    URL.revokeObjectURL = vi.fn()
    cancelStatus = 'cancelling'
    pendingCancelResponse = null
    activeTaskPayload = {
      task: {
        id: 'task-1',
        status: 'waiting',
        waitReason: 'approval',
        currentStage: 'publish_content',
        waitSequence: 4,
        pendingApprovals: [{
          id: 'approval-1',
          actionType: 'publish_content',
          safeSummary: 'Publish approved draft',
          quotedMaxCredits: 0,
          expiresAt: '2026-07-24T00:00:00.000Z',
        }],
      },
    }
    mocks.createTransport.mockReturnValue({
      sendMessages: mocks.sendMessages,
      reconnectToStream: mocks.reconnectToStream,
    })
    mocks.sendMessages.mockResolvedValue(chunkStream([
      { type: 'text-start', id: 'text-1' },
      { type: 'text-delta', id: 'text-1', delta: 'Durable hello' },
      { type: 'finish', finishReason: 'stop' },
    ]))
    mocks.reconnectToStream.mockResolvedValue(chunkStream([
      { type: 'text-start', id: 'text-resume' },
      { type: 'text-delta', id: 'text-resume', delta: 'Resumed text' },
    ]))
    global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/conversations?limit=20')) {
        return jsonResponse({ conversations: [{
          id: 'conversation-1',
          title: 'Morning brief',
          created_at: '2026-07-23T00:00:00.000Z',
          canReply: true,
        }] })
      }
      if (url.endsWith('/conversations/conversation-1/messages')) {
        return jsonResponse({ messages: [{
          id: 'db-user-1',
          role: 'user',
          message_type: 'text',
          content: 'Existing',
          metadata: null,
          senderName: 'Ada',
          isOwn: true,
        }] })
      }
      if (url.endsWith('/conversations/conversation-1/active-task')) {
        return jsonResponse(activeTaskPayload)
      }
      if (url.endsWith('/approvals/approval-1/decision')) {
        expect(JSON.parse(String(init?.body))).toEqual({ decision: 'approved' })
        return jsonResponse({ success: true })
      }
      if (url.endsWith('/tasks/task-1/input')) {
        const body = JSON.parse(String(init?.body))
        expect(body).toEqual({
          clientRequestId: expect.any(String),
          waitSequence: 5,
          message: 'Here is the missing context',
        })
        expect(body.hookToken).toBeUndefined()
        return jsonResponse({ success: true })
      }
      if (url.endsWith('/tasks/task-1/cancel')) {
        if (pendingCancelResponse) return pendingCancelResponse
        return jsonResponse({
          taskId: 'task-1',
          status: cancelStatus,
          workflowCancelDelivered: true,
        }, { status: 202 })
      }
      return jsonResponse({ error: `Unhandled ${url}` }, { status: 404 })
    }) as never
  })

  async function openExistingConversation() {
    fireEvent.click(screen.getByRole('button', { name: /Online/ }))
    fireEvent.click(await screen.findByText('Morning brief'))
  }

  it('discovers an active task when its conversation is opened and reconnects through the durable transport', async () => {
    render(<ChatPanel />)
    await openExistingConversation()

    expect(await screen.findByText(/Publish approved draft/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getAllByText(/publish_content/).length).toBeGreaterThan(0))
    await waitFor(() => expect(mocks.reconnectToStream).toHaveBeenCalled())

    // ENG-214: `useChat().resumeStream()` addresses the reconnect by CHAT id, which is the
    // conversation — the transport is what redirects it at the durable TASK, and what pins the tail
    // index. Both are now read through the options rather than passed per call.
    const options = transportOptions()
    expect(options.taskId?.()).toBe('task-1')
    expect(options.conversationId?.()).toBe('conversation-1')
    expect(options.initialStartIndex).toBe(-50)
    // ENG-507 — the hidden live region repeats the reply for screen readers; read the visible transcript.
    expect(await within(screen.getByTestId('chat-transcript')).findByText(/Resumed text/)).toBeInTheDocument()
  })

  it('sends new turns through WorkflowChatTransport instead of posting custom SSE by hand', async () => {
    render(<ChatPanel />)
    fireEvent.click(await screen.findByTitle('New Chat'))
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Draft a post' } })
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(mocks.sendMessages).toHaveBeenCalledWith(expect.objectContaining({
      chatId: expect.stringMatching(/^new-/),
      trigger: 'submit-message',
    })))
    // ENG-507 — the hidden live region repeats the reply for screen readers; read the visible transcript.
    expect(await within(screen.getByTestId('chat-transcript')).findByText(/Durable hello/)).toBeInTheDocument()
    // … and the one live region reads the finished reply out once (a repeat would add the no-break space).
    const announcements = await screen.findAllByText(/^Agent replied:/)
    expect(announcements).toHaveLength(1)
    expect(announcements[0]).toHaveAttribute('aria-live', 'polite')
    expect(announcements[0].textContent).toBe('Agent replied: Durable hello')
    expect(vi.mocked(fetch)).not.toHaveBeenCalledWith(
      '/api/agent/workspace-1/chat',
      expect.anything(),
    )
  })

  it('promotes a dispatching task to running when agent text starts streaming', async () => {
    mocks.sendMessages.mockImplementation(async () => {
      const options = mocks.createTransport.mock.calls.at(-1)?.[0] as {
        onTaskId?: (taskId: string) => void
      }
      options.onTaskId?.('task-streaming')
      return chunkStream([
        { type: 'text-start', id: 'text-streaming' },
        { type: 'text-delta', id: 'text-streaming', delta: 'Work has started' },
      ])
    })

    render(<ChatPanel />)
    fireEvent.click(await screen.findByTitle('New Chat'))
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Start the work' } })
    fireEvent.click(screen.getByTitle('Send'))

    expect(await screen.findByText('Work has started')).toBeInTheDocument()
    expect(screen.getByText('Working')).toBeInTheDocument()
    expect(document.querySelector('[data-message-id="task-status-task-streaming"]')).toBeTruthy()
    expect(screen.queryByText('running')).not.toBeInTheDocument()
    expect(screen.queryByText('dispatching')).not.toBeInTheDocument()
  })

  it('starts a new chat while the previous durable task keeps running', async () => {
    const firstStream: {
      controller?: ReadableStreamDefaultController<unknown>
    } = {}
    mocks.reconnectToStream.mockResolvedValue(new ReadableStream({
      start(controller) {
        firstStream.controller = controller
        controller.enqueue({ type: 'text-start', id: 'first' })
        controller.enqueue({ type: 'text-delta', id: 'first', delta: 'First task output' })
      },
    }))

    render(<ChatPanel />)
    await openExistingConversation()
    expect(await screen.findByText('First task output')).toBeInTheDocument()

    try {
      fireEvent.click(screen.getByTitle('New Chat'))
      const input = await screen.findByPlaceholderText(/Message Acme agent/)
      expect(input).toBeEnabled()

      await act(async () => {
        firstStream.controller?.enqueue({
          type: 'text-delta',
          id: 'first',
          delta: 'stale background output',
        })
        await Promise.resolve()
      })
      expect(screen.queryByText(/stale background output/)).not.toBeInTheDocument()

      fireEvent.change(input, { target: { value: 'Run a second task' } })
      fireEvent.click(screen.getByTitle('Send'))

      await waitFor(() => expect(mocks.sendMessages).toHaveBeenCalled())
      expect(vi.mocked(fetch)).not.toHaveBeenCalledWith(
        '/api/agent/workspace-1/tasks/task-1/cancel',
        expect.anything(),
      )
    } finally {
      firstStream.controller?.close()
    }
  })

  it('refreshes the conversation list as soon as a new running chat is bound', async () => {
    const runningStream: {
      controller?: ReadableStreamDefaultController<unknown>
    } = {}
    mocks.sendMessages.mockImplementation(async () => {
      const options = mocks.createTransport.mock.calls.at(-1)?.[0] as {
        onConversationId?: (conversationId: string) => void
      }
      options.onConversationId?.('conversation-new')
      return new ReadableStream({
        start(controller) {
          runningStream.controller = controller
          controller.enqueue({ type: 'text-start', id: 'new-running' })
          controller.enqueue({
            type: 'text-delta',
            id: 'new-running',
            delta: 'Still working in the new chat',
          })
        },
      })
    })

    render(<ChatPanel />)
    fireEvent.click(await screen.findByTitle('New Chat'))
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Start background work' } })
    fireEvent.click(screen.getByTitle('Send'))
    expect(await screen.findByText('Still working in the new chat')).toBeInTheDocument()

    try {
      await waitFor(() => {
        const listCalls = vi.mocked(fetch).mock.calls.filter(([request]) => (
          String(request).endsWith('/conversations?limit=20')
        ))
        expect(listCalls).toHaveLength(2)
      })
    } finally {
      runningStream.controller?.close()
    }
  })

  it('renders one tool row when start and available chunks share a tool call id', async () => {
    mocks.sendMessages.mockResolvedValue(chunkStream([
      {
        type: 'tool-input-start',
        toolCallId: 'tool-call-1',
        toolName: 'research_topic',
      },
      {
        type: 'tool-input-available',
        toolCallId: 'tool-call-1',
        toolName: 'research_topic',
        input: { topic: 'markets' },
      },
      {
        type: 'tool-output-available',
        toolCallId: 'tool-call-1',
        output: { sources: [] },
      },
    ]))
    render(<ChatPanel />)
    fireEvent.click(await screen.findByTitle('New Chat'))
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Research markets' } })
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => {
      expect(screen.getAllByText('Researching the topic')).toHaveLength(1)
    })
    // The raw call is a toggle, not the step itself — the step line stays readable.
    expect(screen.queryByText('Parameters')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('Show details'))
    expect(await screen.findByText('Parameters')).toBeInTheDocument()
    expect(screen.getByText('Result')).toBeInTheDocument()
  })

  it('shows one active tool indicator with its step number and elapsed time', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date('2026-09-04T12:00:00.000Z'))
    const runningStream: { controller?: ReadableStreamDefaultController<unknown> } = {}
    mocks.sendMessages.mockImplementation(async () => {
      transportOptions().onTaskId?.('task-progress')
      return new ReadableStream({
        start(controller) {
          runningStream.controller = controller
          controller.enqueue({
            type: 'tool-input-start',
            toolCallId: 'tool-call-research',
            toolName: 'research_topic',
          })
          controller.enqueue({
            type: 'tool-output-available',
            toolCallId: 'tool-call-research',
            output: { success: true, data: { sources: [] } },
          })
          controller.enqueue({
            type: 'tool-input-start',
            toolCallId: 'tool-call-progress',
            toolName: 'generate_full_pipeline',
          })
        },
      })
    })

    render(<ChatPanel />)
    fireEvent.click(await screen.findByTitle('New Chat'))
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Research markets' } })
    fireEvent.click(screen.getByTitle('Send'))

    try {
      await waitFor(() => {
        expect(screen.getAllByText('Creating the content')).toHaveLength(1)
      })
      expect(screen.queryByText(/elapsed/)).not.toBeInTheDocument()

      await act(async () => { await vi.advanceTimersByTimeAsync(16_000) })

      expect(await screen.findByText('Step 2 · 16s elapsed')).toBeInTheDocument()
    } finally {
      runningStream.controller?.close()
      vi.useRealTimers()
    }
  })

  it('uses the server task start time after reopening a running chat', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date('2026-09-04T12:00:20.000Z'))
    activeTaskPayload = {
      task: {
        id: 'task-1',
        createdAt: '2026-09-04T12:00:00.000Z',
        status: 'running',
        waitReason: null,
        currentStage: 'research_topic',
        waitSequence: 0,
        pendingApprovals: [],
      },
    }
    const runningStream: { controller?: ReadableStreamDefaultController<unknown> } = {}
    mocks.reconnectToStream.mockResolvedValue(new ReadableStream({
      start(controller) { runningStream.controller = controller },
    }))

    render(<ChatPanel />)
    await openExistingConversation()

    try {
      expect(await screen.findByText('· 20s elapsed')).toBeInTheDocument()
    } finally {
      runningStream.controller?.close()
      vi.useRealTimers()
    }
  })

  /**
   * A scrollable list, planted at a known geometry. `scrollTop` is the assertion target because it
   * is what the operator actually sees move — `scrollIntoView` was mocked here for three rounds and
   * reported "called" every time while the real browser sat still.
   */
  const plantScroller = (container: HTMLElement, scrollTop: number) => {
    const list = container.querySelector('.flex-1.min-h-0.overflow-y-auto') as HTMLDivElement
    Object.defineProperties(list, {
      scrollHeight: { configurable: true, value: 1_000, writable: true },
      clientHeight: { configurable: true, value: 200, writable: true },
      scrollTop: { configurable: true, value: scrollTop, writable: true },
    })
    return list
  }

  const streamOneDelta = async (
    stream: { controller?: ReadableStreamDefaultController<unknown> },
    delta: string,
  ) => {
    await act(async () => {
      stream.controller?.enqueue({ type: 'text-delta', id: 'growing-text', delta })
    })
  }

  const startStreamingReply = async () => {
    const runningStream: { controller?: ReadableStreamDefaultController<unknown> } = {}
    mocks.sendMessages.mockImplementation(async () => new ReadableStream({
      start(controller) {
        runningStream.controller = controller
        controller.enqueue({ type: 'text-start', id: 'growing-text' })
        controller.enqueue({ type: 'text-delta', id: 'growing-text', delta: 'First line' })
      },
    }))
    const { container } = render(<ChatPanel />)
    fireEvent.click(await screen.findByTitle('New Chat'))
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Write a long answer' } })
    fireEvent.click(screen.getByTitle('Send'))
    expect(await screen.findByText('First line')).toBeInTheDocument()
    return { container, runningStream }
  }

  it('follows a growing streamed reply until the user scrolls away', async () => {
    const { container, runningStream } = await startStreamingReply()
    const list = plantScroller(container, 800)
    fireEvent.scroll(list)

    await streamOneDelta(runningStream, ' continues')
    expect(await screen.findByText('First line continues')).toBeInTheDocument()
    // Moved to the bottom of the content, not merely "scrollIntoView was called".
    expect(list.scrollTop).toBe(1_000)

    list.scrollTop = 100
    fireEvent.scroll(list)
    await streamOneDelta(runningStream, ' without interruption')
    expect(await screen.findByText('First line continues without interruption')).toBeInTheDocument()
    expect(list.scrollTop).toBe(100)
    runningStream.controller?.close()
  })

  it('keeps following the stream after the send jump, whose own animation fires scroll events', async () => {
    // Reported live: "not scrolling nor in streaming neither when comple", from a build whose send
    // jump demonstrably worked. Both facts are the same bug.
    //
    // A smooth scroll ANIMATES, and the browser fires `scroll` the whole way down. Read mid-flight,
    // the distance from the bottom is large - identical to the operator scrolling away - so the
    // send disarmed the follow it had just armed, one frame after arming it. Nothing re-armed it,
    // and the entire reply then streamed in below the fold.
    //
    // The test above cannot catch this: it plants `scrollTop` AT the bottom before streaming, which
    // is where the animation ENDS, never where it passes through.
    const { container, runningStream } = await startStreamingReply()
    const list = plantScroller(container, 0)

    // The send animation, mid-flight: moving DOWN, still far from the bottom.
    list.scrollTop = 300
    fireEvent.scroll(list)
    list.scrollTop = 550
    fireEvent.scroll(list)

    await streamOneDelta(runningStream, ' continues')
    expect(await screen.findByText('First line continues')).toBeInTheDocument()
    // Nobody touched the wheel. The stream must still be followed.
    expect(list.scrollTop).toBe(1_000)

    // And the operator moving UP still stops it, which is the half that must not regress.
    list.scrollTop = 100
    fireEvent.scroll(list)
    await streamOneDelta(runningStream, ' until you look away')
    expect(await screen.findByText('First line continues until you look away')).toBeInTheDocument()
    expect(list.scrollTop).toBe(100)
    runningStream.controller?.close()
  })

  it('does not read content vanishing ABOVE the viewport as the operator scrolling away', async () => {
    // The panel removes rows mid-turn — the jump note is cleared, the task card is suppressed once
    // the running step row can say the same thing. When that happens above the viewport the browser
    // keeps the visible content still by decrementing `scrollTop` itself (scroll anchoring, on by
    // default). Nobody touched the wheel, but by offset alone it is a move upward, and reading it
    // as one kills the follow partway through a reply for a reason nobody can reproduce on demand.
    //
    // A shorter page is the tell: the operator's wheel never makes the content shrink.
    const { container, runningStream } = await startStreamingReply()
    const list = plantScroller(container, 700)
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 2_000, writable: true })
    fireEvent.scroll(list)

    // A row above the fold disappears; the browser pulls the offset with it, still far from the end.
    ;(list as unknown as { scrollHeight: number }).scrollHeight = 1_800
    list.scrollTop = 500
    fireEvent.scroll(list)

    await streamOneDelta(runningStream, ' continues')
    expect(await screen.findByText('First line continues')).toBeInTheDocument()
    expect(list.scrollTop).toBe(1_800)
    runningStream.controller?.close()
  })

  it('re-arms autoscroll when the operator SENDS, so a follow-up is never left off-screen', async () => {
    // ENG-499, reported live: read a long reply from the top, ask a follow-up, and the panel stays
    // pinned to the old text with your own message and the whole answer below the fold. Scrolling
    // away disarms autoscroll (correctly), and nothing re-armed it except switching conversations.
    Element.prototype.scrollIntoView = vi.fn()

    const { container } = render(<ChatPanel />)
    fireEvent.click(await screen.findByTitle('New Chat'))
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'first question' } })
    fireEvent.click(screen.getByTitle('Send'))
    expect(await screen.findByText('Durable hello')).toBeInTheDocument()

    // The operator scrolls up to re-read the answer from the beginning.
    const messageList = plantScroller(container, 0)
    const scrollTo = vi.fn()
    messageList.scrollTo = scrollTo
    fireEvent.scroll(messageList)
    await waitFor(() => expect(mocks.sendMessages).toHaveBeenCalledTimes(1))

    fireEvent.change(input, { target: { value: 'second question' } })
    fireEvent.click(screen.getByTitle('Send'))

    expect(await screen.findByText('second question')).toBeInTheDocument()
    // And it ANIMATES. The jump after a send can cross a whole conversation at once, which reads as
    // the page snapping away; the streamed reply that follows stays instant, or `smooth` would queue
    // an animation per chunk and crawl behind the text.
    //
    // ONE animated scroll, and it is the one that lands on the new message. `handleSend` clears the
    // notes and the task card first, and that earlier render reaches the scroll effect with nothing
    // new to show — animating THERE spends the intent on an invisible scroll and leaves the real
    // jump instant, which is what the operator reported as "still sudden".
    await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(1))
    expect(scrollTo).toHaveBeenCalledWith({ top: 1_000, behavior: 'smooth' })
    // The renders before it still moved the view — instantly, by offset, not by animation.
    expect(messageList.scrollTop).toBe(1_000)
  })

  it('leaves a step with nothing recorded as a plain row, not an empty control', async () => {
    // A row restored from history carries only its label — no args, no result. A chevron there would
    // open onto nothing, so the group has to stay the plain row it was before ENG-212.
    const base = global.fetch as typeof fetch
    global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/conversations/conversation-1/messages')) {
        return jsonResponse({ messages: [{
          id: 'db-tool-1',
          role: 'agent',
          message_type: 'tool_call',
          content: 'research_topic: Done',
          metadata: { toolName: 'research_topic', toolCallId: 'c1', done: true },
        }] })
      }
      return base(input, init)
    }) as never

    render(<ChatPanel />)
    await openExistingConversation()

    const stepLabel = await screen.findByText('Researching the topic')
    const stepRow = stepLabel.closest('li')
    expect(stepRow).not.toBeNull()
    expect(within(stepRow as HTMLElement).queryByRole('button', { expanded: false })).not.toBeInTheDocument()
  })

  it('collapses a multi-tool turn into one accordion that expands to its steps', async () => {
    mocks.sendMessages.mockResolvedValue(chunkStream([
      { type: 'tool-input-start', toolCallId: 'tool-call-1', toolName: 'research_topic' },
      { type: 'tool-output-available', toolCallId: 'tool-call-1', output: { sources: [] } },
      { type: 'tool-input-start', toolCallId: 'tool-call-2', toolName: 'generate_full_pipeline' },
      { type: 'tool-output-available', toolCallId: 'tool-call-2', output: { sources: [] } },
    ]))
    render(<ChatPanel />)
    fireEvent.click(await screen.findByTitle('New Chat'))
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Write me a piece on markets' } })
    fireEvent.click(screen.getByTitle('Send'))

    // Both steps read as sentences on one timeline. They were folded behind a "Worked through 2
    // steps" header while a row was a raw function name; now that a row is readable, folding it
    // hides the only thing the operator opened the group for.
    expect(await screen.findByText('Researching the topic')).toBeInTheDocument()
    expect(screen.getByText('Creating the content')).toBeInTheDocument()
    expect(screen.queryByText('Worked through 2 steps')).not.toBeInTheDocument()

    // One timeline, not two bubbles — the steps are list items of a single ordered list.
    expect(screen.getAllByRole('list')).toHaveLength(1)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  it('cites a source shared by two steps of one group only once', async () => {
    const source = { url: 'https://reuters.com/a', title: 'Markets move' }
    mocks.sendMessages.mockResolvedValue(chunkStream([
      // `search_articles` has no bespoke renderer, so this exercises the chip fallback — with the
      // executor envelope exactly as `agent-tools.ts` returns it. Asserting the unwrapped shape
      // here is what hid that the chips read one level too shallow and never rendered at all.
      { type: 'tool-input-start', toolCallId: 'tool-call-1', toolName: 'search_articles' },
      { type: 'tool-output-available', toolCallId: 'tool-call-1', output: { success: true, data: { sources: [source] } } },
      { type: 'tool-input-start', toolCallId: 'tool-call-2', toolName: 'search_articles' },
      { type: 'tool-output-available', toolCallId: 'tool-call-2', output: { success: true, data: { sources: [source] } } },
    ]))
    render(<ChatPanel />)
    fireEvent.click(await screen.findByTitle('New Chat'))
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Research markets twice' } })
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(screen.getAllByText('Searching the library')).toHaveLength(2))
    // Two steps, same article — one chip. Citations renders at most 8, so a duplicate would push a
    // real source out of view rather than merely repeating.
    expect(screen.getAllByTitle('Markets move')).toHaveLength(1)
  })

  it('renders a research result for the operator, with the raw JSON one click further back', async () => {
    mocks.sendMessages.mockResolvedValue(chunkStream([
      { type: 'tool-input-start', toolCallId: 'tool-call-1', toolName: 'research_topic' },
      {
        type: 'tool-output-available',
        toolCallId: 'tool-call-1',
        output: {
          success: true,
          data: {
            article_id: 'a4890aef-6ae1-4691-8960-b41dd3c84c38',
            title: 'Global AI Regulation Enters Active Enforcement Phase',
            summary: 'Regulation moved from debate to enforcement in 2026.',
            source_count: 1,
            sources: [{ url: 'https://reuters.com/a', title: 'EU AI Act applies', source_name: 'Reuters' }],
          },
        },
      },
    ]))
    render(<ChatPanel />)
    fireEvent.click(await screen.findByTitle('New Chat'))
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Research AI regulation' } })
    fireEvent.click(screen.getByTitle('Send'))

    // Inline, with no click: "where did this come from?" is the question the operator opened the
    // chat with, and behind a disclosure it goes unread. They read the outlets, NOT `article_id`.
    expect(await screen.findByText('EU AI Act applies')).toBeInTheDocument()
    expect(screen.getByText('Reuters')).toBeInTheDocument()
    expect(screen.getByText('Global AI Regulation Enters Active Enforcement Phase')).toBeInTheDocument()
    expect(screen.queryByText('Result')).not.toBeInTheDocument()

    // The dump stays reachable — it is the debugging view, not the default one.
    fireEvent.click(screen.getByText('Show raw'))
    expect(screen.getByText('Result')).toBeInTheDocument()
    expect(screen.getByText(/a4890aef-6ae1-4691-8960-b41dd3c84c38/)).toBeInTheDocument()
  })

  it('surfaces a publish-blocking research verdict instead of burying it in the dump', async () => {
    // `unverified_note` and `unread_urls` decide whether this piece can ship at all. Inside a JSON
    // blob an operator never sees either — which is the reason the rendered view exists.
    mocks.sendMessages.mockResolvedValue(chunkStream([
      { type: 'tool-input-start', toolCallId: 'tool-call-1', toolName: 'research_topic' },
      {
        type: 'tool-output-available',
        toolCallId: 'tool-call-1',
        output: {
          success: true,
          data: {
            title: 'A claim from a post',
            unverified_note: 'Every source for this piece is a social post. It is classified unverified and CANNOT be published until it carries a non-social source.',
            unread_urls: ['https://example.com/blocked'],
            sources: [],
          },
        },
      },
    ]))
    render(<ChatPanel />)
    fireEvent.click(await screen.findByTitle('New Chat'))
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Research this post' } })
    fireEvent.click(screen.getByTitle('Send'))

    // Inline and unmissable: a verdict that decides whether the piece can ship at all must not sit
    // behind a disclosure the operator has no reason to open.
    expect(await screen.findByText(/CANNOT be published/)).toBeInTheDocument()
    expect(screen.getByText(/Could not read: https:\/\/example\.com\/blocked/)).toBeInTheDocument()
  })

  it('names the running tool in the header badge instead of a generic label', async () => {
    const runningStream: { controller?: ReadableStreamDefaultController<unknown> } = {}
    mocks.sendMessages.mockImplementation(async () => new ReadableStream({
      start(controller) {
        runningStream.controller = controller
        // Left open: a tool with no output yet is exactly the state the badge describes.
        controller.enqueue({
          type: 'tool-input-start',
          toolCallId: 'tool-call-1',
          toolName: 'research_topic',
        })
      },
    }))

    render(<ChatPanel />)
    fireEvent.click(await screen.findByTitle('New Chat'))
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Research markets' } })
    fireEvent.click(screen.getByTitle('Send'))

    try {
      expect(await screen.findByText('Researching the topic...')).toBeInTheDocument()
      expect(screen.queryByText('Working...')).not.toBeInTheDocument()
      expect(screen.queryByText('Thinking...')).not.toBeInTheDocument()
    } finally {
      runningStream.controller?.close()
    }
  })

  it('shows Thinking… in the header before any tool starts (ENG-213)', async () => {
    const runningStream: { controller?: ReadableStreamDefaultController<unknown> } = {}
    mocks.sendMessages.mockImplementation(async () => new ReadableStream({
      start(controller) {
        runningStream.controller = controller
        // Stream open, no tool chunks yet — pre-text thinking state.
      },
    }))

    render(<ChatPanel />)
    fireEvent.click(await screen.findByTitle('New Chat'))
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Hello' } })
    fireEvent.click(screen.getByTitle('Send'))

    try {
      expect(await screen.findByText('Thinking...')).toBeInTheDocument()
      expect(screen.queryByText('Working...')).not.toBeInTheDocument()
    } finally {
      runningStream.controller?.close()
    }
  })

  it('submits approvals without hook tokens and Stop immediately aborts the browser stream', async () => {
    mocks.reconnectToStream.mockResolvedValue(new ReadableStream({
      start(controller) {
        controller.enqueue({ type: 'text-start', id: 'text-resume' })
        controller.enqueue({ type: 'text-delta', id: 'text-resume', delta: 'Still streaming' })
      },
    }))
    render(<ChatPanel />)
    await openExistingConversation()
    fireEvent.click(await screen.findByRole('button', { name: /approve/i }))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      '/api/agent/workspace-1/approvals/approval-1/decision',
      expect.objectContaining({ method: 'POST' }),
    ))

    // Captured before the click: Stop releases the controller once it has fired it.
    const reconnectSignal = transportOptions().reconnectSignal?.()

    fireEvent.click(screen.getByTitle('Stop'))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      '/api/agent/workspace-1/tasks/task-1/cancel',
      expect.objectContaining({ method: 'POST' }),
    ))
    await new Promise((resolve) => setTimeout(resolve, 0))
    // `chat.stop()` cannot reach a RESUMED stream — `resumeStream()` hands the transport no abort
    // signal — so the panel owns this one and the transport injects it into the reconnect fetch.
    expect(reconnectSignal?.aborted).toBe(true)
  })

  it('continues user-input waits with a client request id and wait sequence only', async () => {
    activeTaskPayload = {
      task: {
        id: 'task-1',
        status: 'waiting',
        waitReason: 'user_input',
        currentStage: 'clarify',
        waitSequence: 5,
        inputWaitSequence: 5,
        pendingApprovals: [],
      },
    }
    render(<ChatPanel />)
    await openExistingConversation()

    const input = await screen.findByPlaceholderText(/Reply to continue this task/, undefined, {
      timeout: 3_000,
    })
    fireEvent.change(input, { target: { value: 'Here is the missing context' } })
    fireEvent.click(screen.getByTitle('Send input'))

    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      '/api/agent/workspace-1/tasks/task-1/input',
      expect.objectContaining({ method: 'POST' }),
    ))
  })

  it('does not flash Reply to continue while an ask_operator question card is still landing', async () => {
    activeTaskPayload = {
      task: {
        id: 'task-1',
        status: 'waiting',
        waitReason: 'user_input',
        currentStage: 'ask_operator',
        waitSequence: 5,
        inputWaitSequence: 5,
        pendingApprovals: [],
      },
    }
    render(<ChatPanel />)
    await openExistingConversation()

    expect(await screen.findByTestId('questions-ready-hold')).toHaveTextContent(
      'Getting the questions ready…',
    )
    expect(screen.queryByPlaceholderText(/Reply to continue this task/)).toBeNull()
    expect(screen.queryByText('Reply to continue')).toBeNull()
  })

  it('clears a task when Stop discovers that its workflow already failed', async () => {
    cancelStatus = 'failed'
    // Mirrors the real transport: the reconnect fetch carries the panel's signal, so aborting it
    // ends the stream — which is what returns the SDK to `ready` and puts Send back.
    mocks.reconnectToStream.mockImplementation(async () => {
      const signal = transportOptions().reconnectSignal?.()
      return new ReadableStream({
        start(controller) {
          controller.enqueue({ type: 'text-start', id: 'text-resume' })
          signal?.addEventListener(
            'abort',
            () => controller.error(new DOMException('aborted', 'AbortError')),
            { once: true },
          )
        },
      })
    })
    render(<ChatPanel />)
    await openExistingConversation()

    fireEvent.click(await screen.findByTitle('Stop'))

    await waitFor(() => expect(screen.queryByTitle('Stop')).not.toBeInTheDocument())
    expect(screen.getByTitle('Send')).toBeInTheDocument()
  })

  it('leaves Stopping after a 202 cancel ack so header, chip, and composer agree (ENG-495)', async () => {
    cancelStatus = 'cancelling'
    activeTaskPayload = {
      task: {
        id: 'task-1',
        status: 'running',
        waitReason: null,
        currentStage: 'ask_operator',
        waitSequence: 0,
        pendingApprovals: [],
      },
    }
    mocks.reconnectToStream.mockImplementation(async () => {
      const signal = transportOptions().reconnectSignal?.()
      return new ReadableStream({
        start(controller) {
          controller.enqueue({
            type: 'tool-input-start',
            toolCallId: 'ask-1',
            toolName: 'ask_operator',
          })
          controller.enqueue({
            type: 'tool-input-available',
            toolCallId: 'ask-1',
            toolName: 'ask_operator',
            input: { question: 'Need a source' },
          })
          signal?.addEventListener(
            'abort',
            () => controller.error(new DOMException('aborted', 'AbortError')),
            { once: true },
          )
        },
      })
    })

    render(<ChatPanel />)
    await openExistingConversation()

    expect(await screen.findByText('Asking you')).toBeInTheDocument()
    fireEvent.click(screen.getByTitle('Stop'))

    // Server still reports cancelling — the poll that used to keep the chip forever.
    activeTaskPayload = {
      task: {
        id: 'task-1',
        status: 'cancelling',
        waitReason: null,
        currentStage: 'cancelling',
        waitSequence: 0,
        pendingApprovals: [],
      },
    }

    await waitFor(() => expect(screen.queryByTitle('Stop')).not.toBeInTheDocument())
    expect(screen.getByTitle('Send')).toBeInTheDocument()
    expect(screen.queryByText('Stopping')).not.toBeInTheDocument()
    expect(screen.getByText('Online')).toBeInTheDocument()
    expect(screen.getByText('This step stopped before it finished.')).toBeInTheDocument()
  })

  it('does not re-adopt the stopped task from a later cancelling poll (ENG-495)', () => {
    expect(shouldAdoptPolledTaskAfterStop(true, 'task-1', { taskId: 'task-1' })).toBe(false)
    expect(shouldAdoptPolledTaskAfterStop(true, 'task-1', { taskId: 'task-2' })).toBe(true)
    expect(shouldAdoptPolledTaskAfterStop(false, 'task-1', { taskId: 'task-1' })).toBe(true)
    expect(shouldAdoptPolledTaskAfterStop(true, 'task-1', null)).toBe(false)
  })

  /**
   * ENG-214 — `useChat` owns the live turn and the panel owns the persisted rows, so end-of-turn has
   * to hand the turn over: adopt the DB rows, then clear the SDK's copy. Getting this wrong renders
   * the reply twice.
   */
  /**
   * ENG-1016 — a send whose response ends without `finish` is continued by the TRANSPORT itself: it
   * re-asks `/tasks/<taskId()>/stream`. `taskId()` was null on a new chat (so the chat id was used
   * and the reconnect failed) or still named the task the conversation was opened on.
   */
  it('points the transport reconnect at the task the send just started', async () => {
    mocks.sendMessages.mockImplementation(async () => {
      transportOptions().onConversationId?.('conversation-1')
      transportOptions().onTaskId?.('task-sent')
      return chunkStream([
        { type: 'text-start', id: 'text-1' },
        { type: 'text-delta', id: 'text-1', delta: 'Researching…' },
        { type: 'finish', finishReason: 'other' },
      ])
    })

    render(<ChatPanel />)
    fireEvent.click(await screen.findByTitle('New Chat'))
    expect(transportOptions().taskId?.()).toBeNull()
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Write an article' } })
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(mocks.sendMessages).toHaveBeenCalled())
    expect(transportOptions().taskId?.()).toBe('task-sent')
  })

  /**
   * A TURN THAT OUTLIVES ITS REQUEST.
   *
   * Both the chat route and the reconnect route cap at `maxDuration` (300 then, 800 since ENG-1016),
   * and a research-then-generate turn can run longer — 389s and 470s were measured on 2026-08-16.
   * At the ceiling the request simply ends: no error, no `finish` chunk, and `onFinish` fires with
   * no `finishReason`. Everything server-side completes normally; only the browser is left holding a
   * spinner, and a refresh (which reads the database, not the stream) shows the article was there
   * all along. `loadActiveTask` re-attaches, but it ran once per conversation, so nothing ever did.
   */
  it('re-attaches when the stream ends without finishing, instead of stranding a spinner', async () => {
    mocks.sendMessages.mockImplementation(async () => {
      transportOptions().onConversationId?.('conversation-1')
      // No `finish` chunk: this is the shape of a request that hit its ceiling mid-turn.
      return chunkStream([
        { type: 'text-start', id: 'text-1' },
        { type: 'text-delta', id: 'text-1', delta: 'Researching…' },
      ])
    })

    render(<ChatPanel />)
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Write an article' } })
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(mocks.sendMessages).toHaveBeenCalled())
    // The turn is still running server-side, so the panel must go back and listen again.
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      '/api/agent/workspace-1/conversations/conversation-1/active-task',
    ))
    await waitFor(() => expect(mocks.reconnectToStream).toHaveBeenCalled())
  })

  /**
   * ENG-424 — WHAT THIS SUITE USED TO MEASURE.
   *
   * The happy-path fixture above sends `{ type: 'finish', finishReason: 'stop' }`, and production
   * never sent that. `createModelCallToUIChunkTransform()` flushes a BARE `{ type: 'finish' }`, and
   * the AI SDK sets `state.finishReason` only inside `if (chunk.finishReason != null)` — so every
   * real turn reached `handleTurnFinish` with no reason and took the re-attach branch, healthy or
   * not. On a short turn that is invisible (the re-attach finds no active task and tidies up); on a
   * long one it spent the whole five-reconnect allowance and showed "This turn is taking too long"
   * on a turn that had already finished. The fixture was measuring itself.
   *
   * These two pin BOTH sides of that seam, so removing `stampFinishReason()` from the routes turns
   * one of them red rather than staying green on a shape production does not emit.
   */
  it('re-attaches on a BARE finish chunk, which is why the routes must stamp a reason', async () => {
    mocks.sendMessages.mockImplementation(async () => {
      transportOptions().onConversationId?.('conversation-1')
      return chunkStream([
        { type: 'text-start', id: 'text-1' },
        { type: 'text-delta', id: 'text-1', delta: 'Done, actually.' },
        // The pre-ENG-424 production shape: the stream closed, but said nothing about why.
        { type: 'finish' },
      ])
    })

    render(<ChatPanel />)
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Write an article' } })
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(mocks.sendMessages).toHaveBeenCalled())
    // A finished turn, read as a dropped one.
    await waitFor(() => expect(mocks.reconnectToStream).toHaveBeenCalled())
  })

  it('accepts the reason the routes actually stamp, and does not re-attach', async () => {
    mocks.sendMessages.mockImplementation(async () => {
      transportOptions().onConversationId?.('conversation-1')
      return chunkStream([
        { type: 'text-start', id: 'text-1' },
        { type: 'text-delta', id: 'text-1', delta: 'Done, actually.' },
        // Exactly what `stampFinishReason()` puts on the wire — not a friendlier stand-in.
        { type: 'finish', finishReason: 'other' },
      ])
    })

    render(<ChatPanel />)
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Write an article' } })
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(mocks.sendMessages).toHaveBeenCalled())
    // A reason present means the turn ENDED, so the panel hands over to the persisted rows
    // instead of going back to listen. (It does not keep the streamed copy — that handover is
    // what stops the reply rendering twice.)
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      '/api/agent/workspace-1/conversations/conversation-1/messages',
    ))
    expect(mocks.reconnectToStream).not.toHaveBeenCalled()
  })

  /**
   * The same drop, but the turn finished during the gap. There is nothing left to reconnect to, so
   * the panel owes the operator the messages the turn produced while nobody was listening — which
   * is precisely what the refresh was doing by hand.
   */
  it('pulls in the finished turn when the stream dropped before it ended', async () => {
    activeTaskPayload = { task: null }
    vi.mocked(fetch).mockImplementation((async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/conversations?limit=20')) return jsonResponse({ conversations: [] })
      if (url.endsWith('/conversations/conversation-1/active-task')) return jsonResponse({ task: null })
      if (url.endsWith('/conversations/conversation-1/messages')) {
        return jsonResponse({ messages: [
          { id: 'db-user-1', role: 'user', message_type: 'text', content: 'Write an article', metadata: null },
          { id: 'db-agent-1', role: 'agent', message_type: 'text', content: 'Your article is ready.', metadata: null },
        ] })
      }
      return jsonResponse({ error: `Unhandled ${url}` }, { status: 404 })
    }) as never)
    mocks.sendMessages.mockImplementation(async () => {
      transportOptions().onConversationId?.('conversation-1')
      return chunkStream([
        { type: 'text-start', id: 'text-1' },
        { type: 'text-delta', id: 'text-1', delta: 'Researching…' },
      ])
    })

    render(<ChatPanel />)
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Write an article' } })
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(mocks.sendMessages).toHaveBeenCalled())
    // No page refresh anywhere in this test.
    expect(await screen.findByText('Your article is ready.')).toBeInTheDocument()
    expect(mocks.reconnectToStream).not.toHaveBeenCalled()
  })

  it('hands the finished turn over to its persisted rows without doubling it', async () => {
    vi.mocked(fetch).mockImplementation((async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/conversations?limit=20')) return jsonResponse({ conversations: [] })
      if (url.endsWith('/conversations/conversation-1/messages')) {
        return jsonResponse({ messages: [
          { id: 'db-user-1', role: 'user', message_type: 'text', content: 'Draft a post', metadata: null },
          { id: 'db-agent-1', role: 'agent', message_type: 'text', content: 'Durable hello', metadata: null },
        ] })
      }
      return jsonResponse({ error: `Unhandled ${url}` }, { status: 404 })
    }) as never)
    mocks.sendMessages.mockImplementation(async () => {
      transportOptions().onConversationId?.('conversation-1')
      return chunkStream([
        { type: 'text-start', id: 'text-1' },
        { type: 'text-delta', id: 'text-1', delta: 'Durable hello' },
        { type: 'finish', finishReason: 'stop' },
      ])
    })

    render(<ChatPanel />)
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Draft a post' } })
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(mocks.sendMessages).toHaveBeenCalled())
    expect(await screen.findByText('Durable hello')).toBeInTheDocument()
    await waitFor(() => expect(mocks.bumpFeedRefresh).toHaveBeenCalled())
    // One bubble, not the streamed one plus its persisted twin.
    await waitFor(() => expect(screen.getAllByText('Durable hello')).toHaveLength(1))
    expect(screen.getAllByText('Draft a post')).toHaveLength(1)
  })

  /**
   * ENG-214 — the turn's attachments are pinned for the request (the live list is cleared the moment
   * Send is pressed, and the transport builds its body asynchronously), while the local thumbnail
   * and the sender's name ride the message metadata because the server never streams them back.
   */
  it('pins the turn attachments for the request and keeps the sender on the bubble', async () => {
    mocks.uploadChatAttachment.mockResolvedValue({
      ok: true,
      path: 'agent-chat-attachments/workspace-1/att-1.png',
      signedUrl: 'https://signed.example/att-1.png',
      name: 'ref.png',
      size: 1024,
    })
    render(<ChatPanel />)
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    await act(async () => {
      fireEvent.change(fileInput, {
        target: { files: [new File([new Uint8Array(1024)], 'ref.png', { type: 'image/png' })] },
      })
    })
    await waitFor(() => expect(screen.getByTitle('Send')).toBeEnabled())

    const textInput = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(textInput, { target: { value: 'Use this reference' } })
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(mocks.sendMessages).toHaveBeenCalled())
    // Read AFTER the send, when the visible attachment list has already been cleared.
    expect(transportOptions().attachments?.()).toEqual([
      { path: 'agent-chat-attachments/workspace-1/att-1.png', name: 'ref.png' },
    ])
    expect(await screen.findByText('Use this reference')).toBeInTheDocument()
    expect(screen.getAllByText('You').length).toBeGreaterThan(0)
    expect(screen.queryByText('Ada')).toBeNull()
  })

  it('does not let an old Stop response clear a newly opened task', async () => {
    let resolveCancel!: (response: Response) => void
    pendingCancelResponse = new Promise<Response>((resolve) => {
      resolveCancel = resolve
    })
    mocks.sendMessages.mockImplementation(async () => {
      const options = mocks.createTransport.mock.calls.at(-1)?.[0] as {
        onTaskId?: (taskId: string) => void
      }
      options.onTaskId?.('task-2')
      return chunkStream([
        { type: 'text-start', id: 'second-task' },
        { type: 'text-delta', id: 'second-task', delta: 'Second task is running' },
      ])
    })

    render(<ChatPanel />)
    await openExistingConversation()
    fireEvent.click(await screen.findByTitle('Stop'))
    fireEvent.click(screen.getByTitle('New Chat'))
    const input = await screen.findByPlaceholderText(/Message Acme agent/)
    fireEvent.change(input, { target: { value: 'Start the second task' } })
    fireEvent.click(screen.getByTitle('Send'))

    expect(await screen.findByText('Second task is running')).toBeInTheDocument()
    expect(screen.getByTitle('Stop')).toBeInTheDocument()

    await act(async () => {
      resolveCancel(jsonResponse({
        taskId: 'task-1',
        status: 'failed',
        workflowCancelDelivered: true,
      }, { status: 202 }))
      await Promise.resolve()
    })
    expect(screen.getByTitle('Stop')).toBeInTheDocument()
  })

  it('stops Thinking when the durable task dies under a hung stream', async () => {
    // Only fake setInterval and Date (the poll's clock, ENG-2474) — faking setTimeout/Promise timers hangs the chat SDK.
    vi.useFakeTimers({ toFake: ['setInterval', 'Date'] })
    try {
      mocks.sendMessages.mockImplementation(async () => {
        transportOptions().onConversationId?.('conversation-1')
        transportOptions().onTaskId?.('task-zombie')
        return new ReadableStream({
          start(controller) {
            controller.enqueue({ type: 'text-start', id: 'hang' })
            controller.enqueue({ type: 'text-delta', id: 'hang', delta: 'Creating the content' })
          },
        })
      })
      let polls = 0
      vi.mocked(fetch).mockImplementation((async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/conversations?limit=20')) return jsonResponse({ conversations: [] })
        if (url.endsWith('/conversations/conversation-1/messages')) {
          return jsonResponse({ messages: [] })
        }
        if (url.endsWith('/conversations/conversation-1/active-task')) {
          polls += 1
          if (polls === 1) {
            return jsonResponse({
              task: { id: 'task-zombie', status: 'running', currentStage: 'running', waitSequence: 0, pendingApprovals: [] },
            })
          }
          return jsonResponse({
            task: null,
            latest: { id: 'task-zombie', status: 'failed', errorCode: 'workflow_run_not_found' },
          })
        }
        return jsonResponse({ error: `Unhandled ${url}` }, { status: 404 })
      }) as never)

      render(<ChatPanel />)
      const input = await screen.findByPlaceholderText(/Message Acme agent/)
      fireEvent.change(input, { target: { value: 'Write an article' } })
      fireEvent.click(screen.getByTitle('Send'))

      expect(await screen.findByText('Creating the content')).toBeInTheDocument()

      await advancePollTicks(ACTIVE_TASK_POLL_MS * (2 + ACTIVE_TASK_GONE_POLLS))

      await waitFor(() => {
        expect(screen.getAllByText(/This turn stopped before it finished/).length).toBeGreaterThan(0)
      })
    } finally {
      vi.useRealTimers()
    }
  })

  // ENG-780 — the "Asking you" step showed "This step stopped before it finished" and the typed
  // reply queued behind a wait only a reload could reveal. Two guards, two tests.
  const PARKED_ON_QUESTION = {
    task: {
      id: 'task-zombie',
      status: 'waiting',
      waitReason: 'user_input',
      currentStage: 'clarify',
      waitSequence: 5,
      inputWaitSequence: 5,
      pendingApprovals: [],
      pendingQuestions: {
        id: 'q-1',
        waitSequence: 5,
        canAnswer: true,
        expiresAt: '2026-09-22T00:00:00.000Z',
        questions: [{ question: 'How many slides would you like?', options: ['5 slides', '7 slides'] }],
      },
    },
  }

  it('a task the poll lost sight of but the server says is PARKED on a question gets its card back, not a dead-turn stamp (ENG-780)', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'Date'] })
    try {
      mocks.sendMessages.mockImplementation(async () => {
        transportOptions().onConversationId?.('conversation-1')
        transportOptions().onTaskId?.('task-zombie')
        return new ReadableStream({
          start(controller) {
            controller.enqueue({ type: 'text-start', id: 'hang' })
            controller.enqueue({ type: 'text-delta', id: 'hang', delta: 'Creating the content' })
          },
        })
      })
      let polls = 0
      vi.mocked(fetch).mockImplementation((async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/conversations?limit=20')) return jsonResponse({ conversations: [] })
        if (url.endsWith('/conversations/conversation-1/messages')) return jsonResponse({ messages: [] })
        if (url.endsWith('/conversations/conversation-1/active-task')) {
          polls += 1
          if (polls === 1) {
            return jsonResponse({
              task: { id: 'task-zombie', status: 'running', currentStage: 'running', waitSequence: 0, pendingApprovals: [] },
            })
          }
          // Two misses: the poll decides the turn is dead and calls settleDeadTurn …
          if (polls <= 3) return jsonResponse({ task: null, latest: { id: 'task-zombie', status: 'running' } })
          // … which now asks once more, and the server says the task merely parked.
          return jsonResponse(PARKED_ON_QUESTION)
        }
        return jsonResponse({ error: `Unhandled ${url}` }, { status: 404 })
      }) as never)

      render(<ChatPanel />)
      const input = await screen.findByPlaceholderText(/Message Acme agent/)
      fireEvent.change(input, { target: { value: 'Make me a carousel' } })
      fireEvent.click(screen.getByTitle('Send'))
      expect(await screen.findByText('Creating the content')).toBeInTheDocument()

      await advancePollTicks(ACTIVE_TASK_POLL_MS * (2 + ACTIVE_TASK_GONE_POLLS))

      expect(await screen.findByText('How many slides would you like?')).toBeInTheDocument()
      expect(screen.queryByText(/This turn stopped before it finished/)).toBeNull()
      expect(screen.queryByText(/This step stopped before it finished/)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a question card on screen keeps the composer open while the stream is still running, and a typed reply answers it (ENG-780)', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'Date'] })
    try {
      mocks.sendMessages.mockImplementation(async () => {
        transportOptions().onConversationId?.('conversation-1')
        transportOptions().onTaskId?.('task-zombie')
        return new ReadableStream({
          start(controller) {
            controller.enqueue({ type: 'text-start', id: 'hang' })
            controller.enqueue({ type: 'text-delta', id: 'hang', delta: 'Let me check one thing' })
          },
        })
      })
      const answerPosts: unknown[] = []
      vi.mocked(fetch).mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/conversations?limit=20')) return jsonResponse({ conversations: [] })
        if (url.endsWith('/conversations/conversation-1/messages')) return jsonResponse({ messages: [] })
        if (url.endsWith('/conversations/conversation-1/active-task')) {
          // Parked on ONE question while the stream above is still open.
          return jsonResponse({
            task: {
              ...PARKED_ON_QUESTION.task,
              pendingQuestions: {
                ...PARKED_ON_QUESTION.task.pendingQuestions,
                questions: [{ question: 'Which angle should this carousel take?', options: ['The science', 'Why it matters'] }],
              },
            },
          })
        }
        if (url.endsWith('/tasks/task-zombie/input')) {
          answerPosts.push(JSON.parse(String(init?.body)))
          return jsonResponse({ success: true })
        }
        return jsonResponse({ error: `Unhandled ${url}` }, { status: 404 })
      }) as never)

      render(<ChatPanel />)
      const input = await screen.findByPlaceholderText(/Message Acme agent/)
      fireEvent.change(input, { target: { value: 'Make me a carousel' } })
      fireEvent.click(screen.getByTitle('Send'))
      expect(await screen.findByText('Let me check one thing')).toBeInTheDocument()

      await act(async () => {
        vi.advanceTimersByTime(ACTIVE_TASK_POLL_MS)
        await Promise.resolve()
      })
      expect(await screen.findByText('Which angle should this carousel take?')).toBeInTheDocument()

      // The stream is still open, yet the box is usable and the button is Send, not Stop.
      const composer = screen.getByPlaceholderText(/Message Acme agent/)
      expect(composer).not.toBeDisabled()
      expect(screen.queryByTitle('Stop')).toBeNull()
      fireEvent.change(composer, { target: { value: 'Why it matters, in plain words' } })
      fireEvent.click(screen.getByTitle('Send'))

      await waitFor(() => expect(answerPosts).toHaveLength(1))
      expect(answerPosts[0]).toMatchObject({
        waitSequence: 5,
        answers: [{ questionIndex: 0, source: 'free_text', answer: 'Why it matters, in plain words' }],
      })
      // Answered the card — never opened a second turn.
      expect(mocks.sendMessages).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a row that flips to waiting AFTER the first re-check still surfaces its card (ENG-780)', async () => {
    const saved = PARK_RECHECK_DELAYS.ms
    PARK_RECHECK_DELAYS.ms = [20, 20, 20]
    try {
      mocks.sendMessages.mockImplementation(async () => {
        transportOptions().onConversationId?.('conversation-1')
        transportOptions().onTaskId?.('task-zombie')
        return chunkStream([
          { type: 'text-start', id: 'text-1' },
          { type: 'text-delta', id: 'text-1', delta: 'Let me ask you something' },
          { type: 'finish', finishReason: 'stop' },
        ])
      })
      let reads = 0
      vi.mocked(fetch).mockImplementation((async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/conversations?limit=20')) return jsonResponse({ conversations: [] })
        if (url.endsWith('/conversations/conversation-1/messages')) return jsonResponse({ messages: [] })
        if (url.endsWith('/conversations/conversation-1/active-task')) {
          reads += 1
          // The finish read and the first re-check see nothing; the row flips before the second.
          if (reads <= 2) return jsonResponse({ task: null })
          return jsonResponse(PARKED_ON_QUESTION)
        }
        return jsonResponse({ error: `Unhandled ${url}` }, { status: 404 })
      }) as never)

      render(<ChatPanel />)
      const input = await screen.findByPlaceholderText(/Message Acme agent/)
      fireEvent.change(input, { target: { value: 'Make me a carousel' } })
      fireEvent.click(screen.getByTitle('Send'))
      expect(await screen.findByText('Let me ask you something')).toBeInTheDocument()

      expect(await screen.findByText('How many slides would you like?', undefined, { timeout: 3_000 })).toBeInTheDocument()
      expect(reads).toBeGreaterThanOrEqual(3)
    } finally {
      PARK_RECHECK_DELAYS.ms = saved
    }
  })
})
