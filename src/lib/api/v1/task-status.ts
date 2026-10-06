import { AGENT_RUNTIME } from '@/lib/agent/durable/contracts'
import type { DeskReadResult } from '@/lib/api/v1/desk-read-schemas'
import {
  agentTaskStatusReadSchema,
  type AgentTaskStatusRead,
  type TaskStatusRequest,
} from '@/lib/api/v1/task-status-schemas'
import type { createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

const TASK_STATUS_COLUMNS = [
  'id',
  'workspace_id',
  'status',
  'status_reason',
  'current_stage',
  'trigger_type',
  'triggered_by',
  'conversation_id',
  'runtime',
  'created_at',
  'updated_at',
  'started_at',
  'finished_at',
  'waiting_at',
  'last_error_code',
].join(', ')

function denied(): DeskReadResult<AgentTaskStatusRead> {
  return { ok: false, reason: 'not_found' }
}

/**
 * Read one durable agent task. Authorization is `resolveWorkspaceActor`
 * (owner, staff, or an allowlisted email). A miss and a denial share `not_found`.
 */
export async function readAgentTaskStatus(
  supabase: ServiceClient,
  request: TaskStatusRequest,
): Promise<DeskReadResult<AgentTaskStatusRead>> {
  const actor = await resolveWorkspaceActor(request.workspaceId, request.actorId, supabase)
  if (!actor.ok) {
    switch (actor.reason) {
      case 'not_authorized':
      case 'workspace_not_found':
      case 'not_onboarded':
        return denied()
      case 'infra_error':
        console.error('[api/v1] task status workspace access failed', actor.error)
        return { ok: false, reason: 'server_error' }
      default: {
        const _exhaustive: never = actor
        console.error('[api/v1] task status workspace access failed', _exhaustive)
        return { ok: false, reason: 'server_error' }
      }
    }
  }

  const { data, error } = await actor.client
    .from('agent_tasks')
    .select(TASK_STATUS_COLUMNS)
    .eq('id', request.taskId)
    .eq('workspace_id', request.workspaceId)
    .eq('runtime', AGENT_RUNTIME)
    .maybeSingle()

  if (error) {
    console.error('[api/v1] task status lookup failed', error)
    return { ok: false, reason: 'server_error' }
  }
  if (!data) return denied()

  const parsed = agentTaskStatusReadSchema.safeParse(data)
  if (!parsed.success) {
    console.error('[api/v1] task status failed output schema', parsed.error)
    return { ok: false, reason: 'server_error' }
  }
  return { ok: true, data: parsed.data }
}
