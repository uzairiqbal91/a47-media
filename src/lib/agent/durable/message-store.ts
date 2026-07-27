import { createServiceClient } from '@/lib/supabase/service'
import { z } from 'zod'

export type AgentMessageRole = 'user' | 'agent' | 'system'
export type AgentMessageStoreClient = Pick<Awaited<ReturnType<typeof createServiceClient>>, 'from'>

export type UpsertTaskMessageInput = Readonly<{
  taskId: string
  workspaceId: string
  conversationId: string
  eventKey: string
  role: AgentMessageRole
  content: string
  metadata: Record<string, unknown>
  messageType?: 'text' | 'status' | 'content_preview' | 'structured_choice' | 'error' | 'tool_call'
  toolCallId?: string
  senderId?: string
}>

const MAX_CONTENT_LENGTH = 100_000
const MAX_METADATA_BYTES = 16 * 1024

const sourceSchema = z.strictObject({
  url: z.string().url().max(2048),
  title: z.string().max(500),
  source_name: z.string().max(200).optional(),
  published_date: z.string().max(100).optional(),
})

const safeResultSchema = z.strictObject({
  sources: z.array(sourceSchema).max(20).optional(),
  summary: z.string().max(4000).optional(),
  outputId: z.string().uuid().optional(),
  status: z.string().max(100).optional(),
  url: z.string().url().max(2048).optional(),
})

/** Every key here is browser-readable through agent_messages RLS. */
export const agentMessageMetadataSchema = z.strictObject({
  clientRequestId: z.string().uuid().optional(),
  taskId: z.string().uuid().optional(),
  iteration: z.number().int().min(0).max(15).optional(),
  loop: z.number().int().min(0).max(15).optional(),
  toolName: z.string().trim().min(1).max(100).optional(),
  toolCallId: z.string().trim().min(1).max(200).optional(),
  stepNumber: z.number().int().min(0).max(15).optional(),
  finishReason: z.string().trim().min(1).max(100).optional(),
  modelProvider: z.string().trim().min(1).max(100).optional(),
  modelId: z.string().trim().min(1).max(200).optional(),
  inputTokens: z.number().int().min(0).max(5_000_000).optional(),
  outputTokens: z.number().int().min(0).max(5_000_000).optional(),
  totalTokens: z.number().int().min(0).max(10_000_000).optional(),
  approvalId: z.string().uuid().optional(),
  actionType: z.string().trim().min(1).max(100).optional(),
  safeSummary: z.string().max(1000).optional(),
  expiresAt: z.string().datetime({ offset: true }).optional(),
  success: z.boolean().optional(),
  done: z.boolean().optional(),
  recoverable: z.boolean().optional(),
  errorCode: z.string().max(128).optional(),
  message: z.string().max(4000).optional(),
  sources: z.array(sourceSchema).max(20).optional(),
  result: safeResultSchema.optional(),
})

const nonBlankString = (max: number) => z.string().min(1).max(max)
  .refine((value) => value.trim().length > 0, 'value cannot be blank')

const messageInputSchema = z.strictObject({
  taskId: z.string().uuid(),
  workspaceId: z.string().uuid(),
  conversationId: z.string().uuid(),
  eventKey: nonBlankString(200),
  role: z.enum(['user', 'agent', 'system']),
  content: nonBlankString(MAX_CONTENT_LENGTH),
  metadata: agentMessageMetadataSchema,
  messageType: z.enum(['text', 'status', 'content_preview', 'structured_choice', 'error', 'tool_call']).optional(),
  toolCallId: nonBlankString(200).optional(),
  senderId: z.string().uuid().optional(),
})

function parseMessage(input: UpsertTaskMessageInput) {
  const parsed = messageInputSchema.parse(input)
  const serialized = JSON.stringify(parsed.metadata)
  if (Buffer.byteLength(serialized, 'utf8') > MAX_METADATA_BYTES) {
    throw new Error('metadata is too large')
  }
  return parsed
}

function assertResult<T>(result: { data: T | null; error: { code?: string; message: string } | null }): T {
  if (result.error) throw new Error(result.error.message)
  if (result.data === null) throw new Error('message store returned no row')
  return result.data
}

export function createMessageStore(client?: AgentMessageStoreClient) {
  async function service(): Promise<AgentMessageStoreClient> {
    return client ?? createServiceClient()
  }

  return {
    async upsertTaskMessage(input: UpsertTaskMessageInput): Promise<Record<string, unknown>> {
      const parsed = parseMessage(input)
      const db = await service()
      const inserted = await db.from('agent_messages').insert({
        task_id: parsed.taskId, workspace_id: parsed.workspaceId, conversation_id: parsed.conversationId,
        event_key: parsed.eventKey, role: parsed.role, content: parsed.content, metadata: parsed.metadata,
        message_type: parsed.messageType ?? 'text', tool_call_id: parsed.toolCallId ?? null,
        sender_id: parsed.senderId ?? null,
      }).select().single()
      if (!inserted.error) return assertResult(inserted) as Record<string, unknown>
      if (inserted.error.code !== '23505') throw new Error(inserted.error.message)
      const existing = await db.from('agent_messages').select('*')
        .eq('task_id', parsed.taskId).eq('event_key', parsed.eventKey).single()
      return assertResult(existing) as Record<string, unknown>
    },
  }
}

export async function upsertTaskMessage(input: UpsertTaskMessageInput): Promise<Record<string, unknown>> {
  return createMessageStore().upsertTaskMessage(input)
}
