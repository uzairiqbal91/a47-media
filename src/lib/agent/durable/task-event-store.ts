import { createServiceClient } from '@/lib/supabase/server'

export type AgentTaskEventStoreClient = Pick<Awaited<ReturnType<typeof createServiceClient>>, 'from'>

export type AppendTaskEventInput = Readonly<{
  taskId: string
  workspaceId: string
  eventKey: string
  eventType: string
  metadata: Record<string, unknown>
  toolCallId?: string
  approvalId?: string
  effectId?: string
  providerExternalId?: string
}>

function assertEvent(input: AppendTaskEventInput): void {
  if (!input.eventKey.trim() || input.eventKey.length > 200) throw new Error('eventKey is invalid')
  if (!input.eventType.trim() || input.eventType.length > 100) throw new Error('eventType is invalid')
  let serialized: string | undefined
  try { serialized = JSON.stringify(input.metadata) } catch { throw new Error('metadata must be serializable') }
  if (!serialized || Buffer.byteLength(serialized, 'utf8') > 16 * 1024) throw new Error('metadata is too large')
}

function assertResult<T>(result: { data: T | null; error: { code?: string; message: string } | null }): T {
  if (result.error) throw new Error(result.error.message)
  if (result.data === null) throw new Error('task event store returned no row')
  return result.data
}

export function createTaskEventStore(client?: AgentTaskEventStoreClient) {
  async function service(): Promise<AgentTaskEventStoreClient> {
    return client ?? createServiceClient()
  }

  return {
    async appendTaskEvent(input: AppendTaskEventInput): Promise<Record<string, unknown>> {
      assertEvent(input)
      const db = await service()
      const inserted = await db.from('agent_task_events').insert({
        task_id: input.taskId, workspace_id: input.workspaceId, event_key: input.eventKey,
        event_type: input.eventType, metadata: input.metadata, tool_call_id: input.toolCallId ?? null,
        approval_id: input.approvalId ?? null, effect_id: input.effectId ?? null,
        provider_external_id: input.providerExternalId ?? null,
      }).select().single()
      if (!inserted.error) return assertResult(inserted) as Record<string, unknown>
      if (inserted.error.code !== '23505') throw new Error(inserted.error.message)
      const existing = await db.from('agent_task_events').select('*')
        .eq('task_id', input.taskId).eq('event_key', input.eventKey).single()
      return assertResult(existing) as Record<string, unknown>
    },
  }
}

export async function appendTaskEvent(input: AppendTaskEventInput): Promise<Record<string, unknown>> {
  return createTaskEventStore().appendTaskEvent(input)
}
