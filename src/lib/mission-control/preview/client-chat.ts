import { Chat } from '@ai-sdk/react'
import { isToolUIPart, type UIMessage } from 'ai'
import { z } from 'zod'
import { createA47WorkflowChatTransport } from '@/lib/agent/client/a47-workflow-chat-transport'
import { uiMessagesToChatMessages } from '@/components/workspace/chat-ui-messages'
import { PREVIEW_SEED_VERSION, PreviewSessionStateSchema, type PreviewClientSlug } from './types'

const quotaSchema = z.object({ limit: z.literal(10), used: z.number().int().min(0).max(10), remaining: z.number().int().min(0).max(10), resetAt: z.iso.datetime({ offset: true }) })
export type PreviewClientQuota = z.infer<typeof quotaSchema>
export const PreviewClientSnapshotSchema = z.object({
  sessionId: z.uuid(), seedVersion: z.literal(PREVIEW_SEED_VERSION), revision: z.number().int().nonnegative(),
  expiresAt: z.iso.datetime({ offset: true }), state: PreviewSessionStateSchema, quota: quotaSchema, chatEnabled: z.boolean(),
})
export type PreviewClientSnapshot = z.infer<typeof PreviewClientSnapshotSchema>
export type PreviewSessionUpdate = { revision: number }
export type PreviewChatIssue = 'unavailable' | 'expired' | 'active' | 'limit' | 'interrupted' | null

export function previewQuotaFromResponse(response: Response): PreviewClientQuota | null {
  const remaining = response.headers.get('x-a47-preview-remaining')
  const result = quotaSchema.safeParse({ limit: Number(response.headers.get('x-a47-preview-limit')), remaining: Number(remaining), used: 10 - Number(remaining), resetAt: response.headers.get('x-a47-preview-resets-at') })
  return remaining !== null && result.success ? result.data : null
}

export function previewSessionUpdates(messages: readonly UIMessage[]): PreviewSessionUpdate[] {
  return messages.flatMap(message => message.parts.flatMap(part => {
    if (!isToolUIPart(part) || part.state !== 'output-available') return []
    const parsed = z.object({ sessionUpdate: z.object({ revision: z.number().int().nonnegative() }) }).safeParse(part.output)
    return parsed.success ? [parsed.data.sessionUpdate] : []
  }))
}

const activityLabels: Record<string, string> = {
  preview_get_status: 'Checking client status', preview_get_brand: 'Reading brand guidance',
  preview_list_content: 'Reading content', preview_get_calendar: 'Checking the calendar',
  preview_list_operations: 'Checking automations and connections', preview_save_content: 'Saving content',
  preview_move_content: 'Updating content status', preview_set_automation: 'Updating automation', preview_set_connector: 'Updating connection',
}

export function previewChatMessages(messages: readonly UIMessage[]) {
  return uiMessagesToChatMessages(messages).map(row => {
    const name = row.metadata?.toolName
    if (row.messageType !== 'tool_call' || typeof name !== 'string' || !activityLabels[name]) return row
    return { ...row, content: row.content.replace(name, activityLabels[name]) }
  })
}

export function createPreviewClientChat(options: {
  sessionId: string; clientSlug: PreviewClientSlug; fetch?: typeof fetch
  reconcile: () => Promise<void>; onQuota: (quota: PreviewClientQuota) => void
  onActive: (active: boolean) => void; onIssue: (issue: PreviewChatIssue) => void
}) {
  const base = `/api/mission-control/preview/sessions/${encodeURIComponent(options.sessionId)}`
  let conversationId: string | null = null
  let taskId: string | null = null
  let requestId: string | null = null
  let settled = false
  let running = false
  let reconnectController = new AbortController()
  const fetchImpl = options.fetch ?? fetch.bind(globalThis)
  const previewFetch: typeof fetch = async (input, init) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body))
      init = { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), 'content-type': 'application/json' }, body: JSON.stringify({ message: body.message, clientRequestId: body.clientRequestId, ...(body.conversation_id ? { conversationId: body.conversation_id } : {}) }) }
    }
    const response = await fetchImpl(input, init)
    if (!response.ok) {
      const body = await response.clone().json().catch(() => ({}))
      const code = body.code
      const issue = code === 'PREVIEW_DAILY_LIMIT' ? 'limit' : code === 'PREVIEW_TURN_ACTIVE' ? 'active'
        : code === 'PREVIEW_SESSION_UNAVAILABLE' || code === 'PREVIEW_SESSION_RESET_REQUIRED' ? 'expired' : 'unavailable'
      options.onIssue(issue)
    }
    if (response.status === 204) settled = true
    return response
  }
  const chat = new Chat<UIMessage>({
    id: `${options.sessionId}:${options.clientSlug}`,
    transport: createA47WorkflowChatTransport({
      workspaceId: options.sessionId, api: `${base}/clients/${options.clientSlug}/chat`,
      streamApi: id => `${base}/tasks/${encodeURIComponent(id)}/stream`, taskPersistence: 'none', initialStartIndex: -50,
      conversationId: () => conversationId, taskId: () => taskId, clientRequestId: () => requestId ??= crypto.randomUUID(),
      reconnectSignal: () => reconnectController.signal, fetch: previewFetch,
      onTaskId: id => { taskId = id }, onConversationId: id => { conversationId = id },
      onResponse: response => { const quota = previewQuotaFromResponse(response); if (quota) options.onQuota(quota) },
    }),
    onFinish: result => { if (!result.isAbort && !result.isError && !result.isDisconnect && result.finishReason) settled = true },
  })
  async function run(action: () => Promise<unknown>) {
    if (running) return
    running = true
    settled = false
    reconnectController = new AbortController()
    options.onActive(true)
    options.onIssue(null)
    try { await action() }
    finally {
      await options.reconcile()
      if (settled) { requestId = null; taskId = null }
      else options.onIssue('interrupted')
      running = false
      options.onActive(false)
    }
  }
  return {
    chat,
    get pending() { return requestId !== null },
    send: (text: string) => run(async () => {
      if (requestId) return
      requestId = crypto.randomUUID()
      await chat.sendMessage({ text })
    }),
    resume: () => run(() => taskId ? chat.resumeStream() : requestId ? chat.regenerate() : chat.resumeStream()),
    stop: async () => { reconnectController.abort(); await chat.stop() },
  }
}
export type PreviewClientChat = ReturnType<typeof createPreviewClientChat>
