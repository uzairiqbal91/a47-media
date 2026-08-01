import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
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

import { ChatPanel } from '@/components/workspace/ChatPanel'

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
    expect(await screen.findByText(/Resumed text/)).toBeInTheDocument()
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
    expect(await screen.findByText(/Durable hello/)).toBeInTheDocument()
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
    expect(screen.getByText('running')).toBeInTheDocument()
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

    const input = await screen.findByPlaceholderText(/Reply to continue this task/)
    fireEvent.change(input, { target: { value: 'Here is the missing context' } })
    fireEvent.click(screen.getByTitle('Send input'))

    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      '/api/agent/workspace-1/tasks/task-1/input',
      expect.objectContaining({ method: 'POST' }),
    ))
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

  /**
   * ENG-214 — `useChat` owns the live turn and the panel owns the persisted rows, so end-of-turn has
   * to hand the turn over: adopt the DB rows, then clear the SDK's copy. Getting this wrong renders
   * the reply twice.
   */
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
    expect(screen.getAllByText('Ada').length).toBeGreaterThan(0)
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
})
