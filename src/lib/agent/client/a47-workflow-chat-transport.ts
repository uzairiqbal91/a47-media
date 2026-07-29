import { WorkflowChatTransport } from '@ai-sdk/workflow'
import type { UIMessage } from 'ai'

import type { AgentTaskStatus, AgentWaitReason } from '@/lib/agent/durable/contracts'
import type { ChatAttachmentRef } from '@/lib/agent/chat-attachments'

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
  status: AgentTaskStatus
  currentStage: string | null
  statusReason: AgentWaitReason | null
  waitSequence: number
  streamTailIndex: number | null
  approvals: readonly SafeApprovalSummary[]
  inputWaitSequence?: number | null
}

export interface A47WorkflowChatTransportOptions {
  workspaceId: string
  conversationId?: string | null
  initialStartIndex?: number
  attachments?: readonly ChatAttachmentRef[]
  clientRequestId?: () => string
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

  const captureHeaders: typeof fetch = async (input, init) => {
    const response = await fetchImpl(input, init)
    const taskId = response.headers.get('x-a47-agent-task-id')
      ?? response.headers.get('x-workflow-run-id')
    const conversationId = response.headers.get('x-a47-conversation-id')
    const streamTailIndex = numericHeader(response, 'x-workflow-stream-tail-index')

    if (taskId) {
      sessionStorage.setItem(keys.taskId, taskId)
      options.onTaskId?.(taskId)
    }
    if (conversationId) {
      sessionStorage.setItem(keys.conversationId, conversationId)
      options.onConversationId?.(conversationId)
    }
    if (streamTailIndex !== null) {
      sessionStorage.setItem(keys.streamTailIndex, String(streamTailIndex))
      options.onStreamTailIndex?.(streamTailIndex)
    }
    return closeResponseBodyOnAbort(response, init?.signal)
  }

  const storedTail = Number(sessionStorage.getItem(keys.streamTailIndex))
  const initialStartIndex = options.initialStartIndex === undefined
    ? storedTail
    : options.initialStartIndex
  return new WorkflowChatTransport<UIMessage>({
    api: `/api/agent/${options.workspaceId}/chat`,
    fetch: captureHeaders,
    initialStartIndex: Number.isInteger(initialStartIndex) ? initialStartIndex : -50,
    onChatEnd: () => {
      options.onChatEnd?.()
    },
    prepareSendMessagesRequest: ({ messages, headers, credentials }) => ({
      body: {
        messages,
        message: latestText(messages),
        conversation_id: options.conversationId === undefined
          ? sessionStorage.getItem(keys.conversationId) ?? undefined
          : options.conversationId ?? undefined,
        clientRequestId: options.clientRequestId?.() ?? crypto.randomUUID(),
        ...(options.attachments?.length
          ? { attachments: options.attachments }
          : {}),
      },
      headers,
      credentials,
    }),
    prepareReconnectToStreamRequest: ({ id, headers, credentials }) => {
      const taskId = id || sessionStorage.getItem(keys.taskId)
      if (!taskId) throw new Error('No active A47 agent task id')
      return {
        api: `/api/agent/${options.workspaceId}/tasks/${encodeURIComponent(taskId)}/stream`,
        headers,
        credentials,
      }
    },
  })
}
