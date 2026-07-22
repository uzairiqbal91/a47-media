import { createServiceClient } from '@/lib/supabase/server'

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

function assertMetadata(metadata: Record<string, unknown>): void {
  let serialized: string | undefined
  try { serialized = JSON.stringify(metadata) } catch { throw new Error('metadata must be serializable') }
  if (!serialized || Buffer.byteLength(serialized, 'utf8') > MAX_METADATA_BYTES) {
    throw new Error('metadata is too large')
  }
}

function assertMessage(input: UpsertTaskMessageInput): void {
  if (!['user', 'agent', 'system'].includes(input.role)) throw new Error('Invalid message role')
  if (!input.eventKey.trim() || input.eventKey.length > 200) throw new Error('eventKey is invalid')
  if (!input.content.trim() || input.content.length > MAX_CONTENT_LENGTH) throw new Error('content is invalid')
  assertMetadata(input.metadata)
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
      assertMessage(input)
      const db = await service()
      const inserted = await db.from('agent_messages').insert({
        task_id: input.taskId, workspace_id: input.workspaceId, conversation_id: input.conversationId,
        event_key: input.eventKey, role: input.role, content: input.content, metadata: input.metadata,
        message_type: input.messageType ?? 'text', tool_call_id: input.toolCallId ?? null,
        sender_id: input.senderId ?? null,
      }).select().single()
      if (!inserted.error) return assertResult(inserted) as Record<string, unknown>
      if (inserted.error.code !== '23505') throw new Error(inserted.error.message)
      const existing = await db.from('agent_messages').select('*')
        .eq('task_id', input.taskId).eq('event_key', input.eventKey).single()
      return assertResult(existing) as Record<string, unknown>
    },
  }
}

export async function upsertTaskMessage(input: UpsertTaskMessageInput): Promise<Record<string, unknown>> {
  return createMessageStore().upsertTaskMessage(input)
}
