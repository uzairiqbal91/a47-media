import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UIMessage } from 'ai'

import {
  A47_AGENT_TASK_STORAGE_PREFIX,
  a47AgentTaskStorageKeys,
  createA47WorkflowChatTransport,
} from '../a47-workflow-chat-transport'

const workspaceId = '11111111-1111-4111-8111-111111111111'
const conversationId = '22222222-2222-4222-8222-222222222222'
const taskId = '33333333-3333-4333-8333-333333333333'

function sseStream(chunks: unknown[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`))
      }
      controller.close()
    },
  })
}

async function readAll(stream: ReadableStream<unknown> | null): Promise<unknown[]> {
  if (!stream) return []
  const reader = stream.getReader()
  const chunks: unknown[] = []
  while (true) {
    const { done, value } = await reader.read()
    if (done) return chunks
    chunks.push(value)
  }
}

describe('A47 WorkflowChatTransport wrapper', () => {
  it('supports preview URLs and response observation without touching task storage', async () => {
    const read = vi.spyOn(Storage.prototype, 'getItem')
    const write = vi.spyOn(Storage.prototype, 'setItem')
    const observed = vi.fn()
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(sseStream([{ type: 'finish', finishReason: 'stop' }]), {
      headers: { 'x-workflow-run-id': taskId, 'x-a47-agent-task-id': taskId, 'x-a47-conversation-id': conversationId, 'x-workflow-stream-tail-index': '0' },
    }))
    try {
      const transport = createA47WorkflowChatTransport({ workspaceId, api: '/preview/chat', streamApi: id => `/preview/tasks/${id}`, taskPersistence: 'none', onResponse: observed, fetch: fetchImpl })
      await readAll(await transport.sendMessages({ chatId: 'chat', messages: [{ id: 'u', role: 'user', parts: [{ type: 'text', text: 'hello' }] }], trigger: 'submit-message', messageId: undefined, abortSignal: undefined }))
      await readAll(await transport.reconnectToStream({ chatId: taskId }))
      expect(fetchImpl.mock.calls[0][0]).toBe('/preview/chat')
      expect(String(fetchImpl.mock.calls[1][0])).toContain(`/preview/tasks/${taskId}`)
      expect(observed).toHaveBeenCalledTimes(2)
      expect(read).not.toHaveBeenCalled()
      expect(write).not.toHaveBeenCalled()
      const fresh = createA47WorkflowChatTransport({ workspaceId, taskPersistence: 'none', fetch: fetchImpl })
      await expect(readAll(await fresh.reconnectToStream({ chatId: '' }))).rejects.toThrow('No active A47 agent task id')
    } finally { read.mockRestore(); write.mockRestore() }
  })
  beforeEach(() => {
    sessionStorage.clear()
    vi.clearAllMocks()
  })

  it('can be constructed during server rendering without sessionStorage', () => {
    const originalWindow = globalThis.window
    // @ts-expect-error Exercise the server-rendering environment deliberately.
    delete globalThis.window
    try {
      expect(() => createA47WorkflowChatTransport({ workspaceId })).not.toThrow()
    } finally {
      globalThis.window = originalWindow
    }
  })

  it('captures the A47 task id from start headers and never stores a vendor workflow run id', async () => {
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(
      sseStream([{ type: 'finish', finishReason: 'stop' }]),
      {
        headers: {
          'x-workflow-run-id': taskId,
          'x-a47-agent-task-id': taskId,
          'x-a47-conversation-id': conversationId,
          'x-vendor-workflow-run-id': 'vendor-run-private',
        },
      },
    ))
    const transport = createA47WorkflowChatTransport({ workspaceId, conversationId, fetch: fetchImpl })

    await readAll(await transport.sendMessages({
      chatId: conversationId,
      messages: [{
        id: 'user-1',
        role: 'user',
        parts: [{ type: 'text', text: 'hello' }],
      }] as UIMessage[],
      trigger: 'submit-message',
      messageId: undefined,
      abortSignal: undefined,
    }))

    const keys = a47AgentTaskStorageKeys(workspaceId)
    expect(fetchImpl).toHaveBeenCalledWith(`/api/agent/${workspaceId}/chat`, expect.objectContaining({
      method: 'POST',
    }))
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toMatchObject({
      conversation_id: conversationId,
      messages: [{ role: 'user' }],
    })
    expect(sessionStorage.getItem(keys.taskId)).toBe(taskId)
    expect(sessionStorage.getItem(keys.conversationId)).toBe(conversationId)
    expect(JSON.stringify(sessionStorage)).not.toContain('vendor-run-private')
    expect(Object.keys(sessionStorage).every((key) => key.startsWith(A47_AGENT_TASK_STORAGE_PREFIX))).toBe(true)
  })

  it('does not reuse a stored conversation when explicit null requests a new chat', async () => {
    const keys = a47AgentTaskStorageKeys(workspaceId)
    sessionStorage.setItem(keys.conversationId, conversationId)
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(
      sseStream([{ type: 'finish', finishReason: 'stop' }]),
      { headers: { 'x-workflow-run-id': taskId } },
    ))
    const transport = createA47WorkflowChatTransport({
      workspaceId,
      conversationId: null,
      fetch: fetchImpl,
    })

    await readAll(await transport.sendMessages({
      chatId: 'new-request',
      messages: [{
        id: 'user-new',
        role: 'user',
        parts: [{ type: 'text', text: 'start fresh' }],
      }] as UIMessage[],
      trigger: 'submit-message',
      messageId: undefined,
      abortSignal: undefined,
    }))

    const body = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))
    expect(body).not.toHaveProperty('conversation_id')
  })

  /**
   * ENG-214 — `useChat` builds ONE transport per chat, but a brand-new chat has no conversation id
   * until the server mints one and returns it in a header MID-TURN. A value captured at construction
   * would leave the second message with `conversation_id: undefined`, which the route reads as
   * "start another conversation" — the same thread would split in two.
   */
  it('resolves the conversation-id getter per request, not once at construction', async () => {
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(
      sseStream([{ type: 'finish', finishReason: 'stop' }]),
      { headers: { 'x-workflow-run-id': taskId } },
    ))
    let current: string | null = null
    const transport = createA47WorkflowChatTransport({
      workspaceId,
      conversationId: () => current,
      fetch: fetchImpl,
    })
    const send = async () => readAll(await transport.sendMessages({
      chatId: 'chat-1',
      messages: [{ id: 'u', role: 'user', parts: [{ type: 'text', text: 'hi' }] }] as UIMessage[],
      trigger: 'submit-message',
      messageId: undefined,
      abortSignal: undefined,
    }))

    await send()
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body)))
      .not.toHaveProperty('conversation_id')

    current = conversationId // the server answered the first turn with a header
    await send()
    expect(JSON.parse(String(fetchImpl.mock.calls[1][1]?.body)))
      .toMatchObject({ conversation_id: conversationId })
  })

  /**
   * ENG-214 — the reconnect is addressed by TASK while the chat is keyed by CONVERSATION, so the
   * `chatId` the SDK passes is the wrong id; and `resumeStream()` supplies no abort signal, so
   * without an injected one nothing can tear a reconnected stream down.
   */
  it('aims a resume at the caller-supplied task and adopts its abort signal', async () => {
    const controller = new AbortController()
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(
      sseStream([{ type: 'finish', finishReason: 'stop' }]),
      { headers: { 'x-workflow-run-id': taskId } },
    ))
    const transport = createA47WorkflowChatTransport({
      workspaceId,
      initialStartIndex: -50,
      taskId: () => taskId,
      reconnectSignal: () => controller.signal,
      fetch: fetchImpl,
    })

    await readAll(await transport.reconnectToStream({
      chatId: conversationId, // what `useChat` passes: the CHAT id, not the task
      abortSignal: undefined,
    }))

    expect(String(fetchImpl.mock.calls[0][0])).toBe(
      `/api/agent/${workspaceId}/tasks/${taskId}/stream?startIndex=-50`,
    )
    expect(fetchImpl.mock.calls[0][1]?.signal).toBe(controller.signal)
  })

  it('forwards pending attachment references with the durable turn request', async () => {
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(
      sseStream([{ type: 'finish', finishReason: 'stop' }]),
      { headers: { 'x-workflow-run-id': taskId } },
    ))
    const transport = createA47WorkflowChatTransport({
      workspaceId,
      conversationId,
      attachments: [{
        path: `${workspaceId}/uploads/reference.png`,
        name: 'reference.png',
      }],
      fetch: fetchImpl,
    })

    await readAll(await transport.sendMessages({
      chatId: conversationId,
      messages: [{
        id: 'user-attachment',
        role: 'user',
        parts: [{ type: 'text', text: 'use this image' }],
      }] as UIMessage[],
      trigger: 'submit-message',
      messageId: undefined,
      abortSignal: undefined,
    }))

    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toMatchObject({
      attachments: [{
        path: `${workspaceId}/uploads/reference.png`,
        name: 'reference.png',
      }],
    })
  })

  it('reconnects through the task-addressed stream endpoint using the stored tail index', async () => {
    const keys = a47AgentTaskStorageKeys(workspaceId)
    sessionStorage.setItem(keys.taskId, taskId)
    sessionStorage.setItem(keys.streamTailIndex, '42')
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(
      sseStream([{ type: 'finish', finishReason: 'stop' }]),
      { headers: { 'x-workflow-stream-tail-index': '77', 'x-workflow-run-id': taskId } },
    ))
    const transport = createA47WorkflowChatTransport({ workspaceId, fetch: fetchImpl })

    await readAll(await transport.reconnectToStream({
      chatId: taskId,
      abortSignal: undefined,
    }))

    expect(String(fetchImpl.mock.calls[0][0])).toBe(
      `/api/agent/${workspaceId}/tasks/${taskId}/stream?startIndex=42`,
    )
    expect(sessionStorage.getItem(keys.streamTailIndex)).toBe('77')
  })

  it('ignores another conversation stored in the workspace when given an explicit start index', async () => {
    const keys = a47AgentTaskStorageKeys(workspaceId)
    sessionStorage.setItem(keys.taskId, taskId)
    sessionStorage.setItem(keys.streamTailIndex, '42')
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(
      sseStream([{ type: 'finish', finishReason: 'stop' }]),
      { headers: { 'x-workflow-run-id': taskId } },
    ))
    const transport = createA47WorkflowChatTransport({
      workspaceId,
      initialStartIndex: -50,
      fetch: fetchImpl,
    })

    await readAll(await transport.reconnectToStream({
      chatId: taskId,
      abortSignal: undefined,
    }))

    expect(String(fetchImpl.mock.calls[0][0])).toBe(
      `/api/agent/${workspaceId}/tasks/${taskId}/stream?startIndex=-50`,
    )
  })

  it('does not log an intentional reconnect body abort as an error', async () => {
    const keys = a47AgentTaskStorageKeys(workspaceId)
    sessionStorage.setItem(keys.taskId, taskId)
    const controller = new AbortController()
    const encoder = new TextEncoder()
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.signal?.aborted) throw init.signal.reason
      return new Response(new ReadableStream<Uint8Array>({
        start(streamController) {
          streamController.enqueue(encoder.encode(
            `data: ${JSON.stringify({ type: 'text-start', id: 'text-1' })}\n\n`,
          ))
          init?.signal?.addEventListener('abort', () => {
            streamController.error(new DOMException(
              'BodyStreamBuffer was aborted',
              'AbortError',
            ))
          }, { once: true })
        },
      }), {
        headers: {
          'x-workflow-run-id': taskId,
          'x-workflow-stream-tail-index': '0',
        },
      })
    })
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const transport = createA47WorkflowChatTransport({ workspaceId, fetch: fetchImpl })

    try {
      const stream = await transport.reconnectToStream({
        chatId: taskId,
        abortSignal: controller.signal,
      })
      const reader = stream!.getReader()
      await expect(reader.read()).resolves.toMatchObject({
        done: false,
        value: { type: 'text-start', id: 'text-1' },
      })

      const pendingRead = reader.read()
      controller.abort()

      await expect(pendingRead).rejects.toMatchObject({ name: 'AbortError' })
      expect(consoleError).not.toHaveBeenCalled()
    } finally {
      consoleError.mockRestore()
    }
  })
})
