import { WorkflowChatTransport } from '@ai-sdk/workflow'
import type { UIMessage } from 'ai'

import type { AgentTaskStatus, AgentWaitReason } from '@/lib/agent/durable/contracts'
import type { ChatAttachmentRef } from '@/lib/agent/chat-attachments'
import type { ClarifyingQuestion } from '@/lib/agent/clarifying-questions'

export const A47_AGENT_TASK_STORAGE_PREFIX = 'a47-agent-task:v1'

export interface SafeApprovalSummary {
  id: string
  toolCallId?: string | null
  actionType: string
  safeSummary: string
  quotedMaxCredits?: number
  expiresAt?: string
}

export interface ActiveAgentTaskSnapshot {
  taskId: string
  /** Server task creation time. Used for progress that survives reloads and reconnects. */
  createdAt?: string | null
  status: AgentTaskStatus
  currentStage: string | null
  statusReason: AgentWaitReason | null
  waitSequence: number
  streamTailIndex: number | null
  approvals: readonly SafeApprovalSummary[]
  inputWaitSequence?: number | null
  /**
   * ENG-478. Present only when the task is waiting on `user_input` AND the set's wait sequence
   * matches the task's — the route will not hand back a set from an earlier wait, because posting
   * answers against a superseded sequence 409s and leaves a dead card on screen.
   */
  pendingQuestions?: PendingClarifyingQuestions | null
  /**
   * ENG-848 — one plain-English line about the running pipeline ("Writing the words", "Painting
   * the slides (3 of 5 done)"), derived on the server from the effect ledger and render record.
   * Null when nothing is running or nothing is known.
   */
  progress?: string | null
}

export interface PendingClarifyingQuestions {
  id: string
  waitSequence: number
  questions: readonly ClarifyingQuestion[]
  expiresAt: string
  /** False when someone other than the task's originator is looking at it. */
  canAnswer: boolean
}

export interface A47WorkflowChatTransportOptions {
  workspaceId: string
  api?: string
  streamApi?: (taskId: string) => string
  taskPersistence?: 'session' | 'none'
  onResponse?: (response: Response) => void
  /**
   * ENG-214 — accepts a getter because `useChat` holds ONE transport for the life of a chat while
   * the conversation id can arrive mid-turn (the server mints it and returns it in a header on the
   * first send). A value captured at construction would leave the second message of a brand-new
   * chat with `conversationId: null`, which the route reads as "start another conversation".
   */
  conversationId?: string | null | (() => string | null | undefined)
  initialStartIndex?: number
  /** Getter form for the same reason: attachments belong to a turn, the transport outlives it. */
  attachments?: readonly ChatAttachmentRef[] | (() => readonly ChatAttachmentRef[] | undefined)
  /**
   * The durable task to reconnect to, when it is not the chat id.
   *
   * `useChat().resumeStream()` calls `reconnectToStream({ chatId: <the chat's id> })`, and our chat
   * is keyed by CONVERSATION — the stream endpoint is addressed by TASK. Without this the reconnect
   * would be aimed at `/tasks/<conversationId>/stream`.
   */
  taskId?: () => string | null | undefined
  /**
   * Abort signal for streams the SDK does not own.
   *
   * `resumeStream()` passes no `abortSignal` to `reconnectToStream`, so `chat.stop()` cannot reach a
   * reconnected stream — it flips the status but leaves the fetch open. Injecting the caller's own
   * signal here is what still lets a conversation switch or an unmount tear that stream down.
   */
  reconnectSignal?: () => AbortSignal | undefined
  clientRequestId?: () => string
  /**
   * ENG-1144 — true for the ONE re-send where staff chose "Run on A47" after the server said the
   * client is out of usage. The server re-checks that the sender is staff.
   */
  runOnA47?: () => boolean
  fetch?: typeof fetch
  onTaskId?: (taskId: string) => void
  onConversationId?: (conversationId: string) => void
  onStreamTailIndex?: (index: number) => void
  onChatEnd?: () => void
}

export function a47AgentTaskStorageKeys(workspaceId: string) {
  const prefix = `${A47_AGENT_TASK_STORAGE_PREFIX}:${workspaceId}`
  return {
    taskId: `${prefix}:task-id`,
    conversationId: `${prefix}:conversation-id`,
    streamTailIndex: `${prefix}:stream-tail-index`,
  }
}

function numericHeader(response: Response, name: string): number | null {
  const value = response.headers.get(name)
  if (value === null) return null
  const parsed = Number(value)
  return Number.isInteger(parsed) ? parsed : null
}

function latestText(messages: UIMessage[]): string {
  const latestUser = [...messages].reverse().find((message) => message.role === 'user')
  return (latestUser?.parts ?? [])
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('')
}

function isExpectedAbort(error: unknown, signal?: AbortSignal | null): boolean {
  return signal?.aborted === true
    || (
      typeof error === 'object'
      && error !== null
      && 'name' in error
      && error.name === 'AbortError'
    )
}

function closeResponseBodyOnAbort(
  response: Response,
  signal?: AbortSignal | null,
): Response {
  if (!response.body) return response

  const reader = response.body.getReader()
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) controller.close()
        else controller.enqueue(value)
      } catch (error) {
        if (isExpectedAbort(error, signal)) controller.close()
        else controller.error(error)
      }
    },
    async cancel(reason) {
      try {
        await reader.cancel(reason)
      } catch (error) {
        if (!isExpectedAbort(error, signal)) throw error
      }
    },
  })

  return new Response(body, {
    headers: response.headers,
    status: response.status,
    statusText: response.statusText,
  })
}

export function createA47WorkflowChatTransport(
  options: A47WorkflowChatTransportOptions,
): WorkflowChatTransport<UIMessage> {
  const keys = a47AgentTaskStorageKeys(options.workspaceId)
  const fetchImpl = options.fetch ?? fetch.bind(globalThis)
  const storage = options.taskPersistence === 'none' || typeof window === 'undefined' ? null : window.sessionStorage

  const captureHeaders: typeof fetch = async (input, init) => {
    // The send path already carries the SDK's own signal; only an unsignalled (reconnect) fetch
    // adopts the caller's.
    const signal = init?.signal ?? options.reconnectSignal?.()
    const response = await fetchImpl(input, { ...init, signal })
    options.onResponse?.(response)
    const taskId = response.headers.get('x-a47-agent-task-id')
      ?? response.headers.get('x-workflow-run-id')
    const conversationId = response.headers.get('x-a47-conversation-id')
    const streamTailIndex = numericHeader(response, 'x-workflow-stream-tail-index')

    if (taskId) {
      storage?.setItem(keys.taskId, taskId)
      options.onTaskId?.(taskId)
    }
    if (conversationId) {
      storage?.setItem(keys.conversationId, conversationId)
      options.onConversationId?.(conversationId)
    }
    if (streamTailIndex !== null) {
      storage?.setItem(keys.streamTailIndex, String(streamTailIndex))
      options.onStreamTailIndex?.(streamTailIndex)
    }
    return closeResponseBodyOnAbort(response, signal)
  }

  const storedTail = Number(storage?.getItem(keys.streamTailIndex))
  const initialStartIndex = options.initialStartIndex === undefined
    ? storedTail
    : options.initialStartIndex
  return new WorkflowChatTransport<UIMessage>({
    api: options.api ?? `/api/agent/${options.workspaceId}/chat`,
    fetch: captureHeaders,
    initialStartIndex: Number.isInteger(initialStartIndex) ? initialStartIndex : -50,
    onChatEnd: () => {
      options.onChatEnd?.()
    },
    prepareSendMessagesRequest: ({ messages, headers, credentials }) => {
      const conversation = typeof options.conversationId === 'function'
        ? options.conversationId()
        : options.conversationId
      const attachments = typeof options.attachments === 'function'
        ? options.attachments()
        : options.attachments
      return {
        body: {
          messages,
          message: latestText(messages),
          conversation_id: conversation === undefined
            ? storage?.getItem(keys.conversationId) ?? undefined
            : conversation ?? undefined,
          clientRequestId: options.clientRequestId?.() ?? crypto.randomUUID(),
          ...(attachments?.length ? { attachments } : {}),
          ...(options.runOnA47?.() ? { runOnA47: true } : {}),
        },
        headers,
        credentials,
      }
    },
    prepareReconnectToStreamRequest: ({ id, headers, credentials }) => {
      const taskId = options.taskId?.() || id || storage?.getItem(keys.taskId)
      if (!taskId) throw new Error('No active A47 agent task id')
      return {
        api: options.streamApi?.(taskId) ?? `/api/agent/${options.workspaceId}/tasks/${encodeURIComponent(taskId)}/stream`,
        headers,
        credentials,
      }
    },
  })
}
