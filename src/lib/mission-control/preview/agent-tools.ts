import 'server-only'
import { createServiceClient } from '@/lib/supabase/service'
import type { AgentExecutionProfile } from '@/lib/agent/execution-profile'
import { PREVIEW_AGENT_TOOL_REGISTRATIONS } from './agent-tool-registrations'
import { PREVIEW_AGENT_BRAND_CONTEXT } from './fixtures'
import { commitPreviewPatch, resolvePreviewSession } from './session-store'
import { PREVIEW_CLIENT_SLUGS, PreviewSessionPatchSchema, type PreviewClientSlug } from './types'

export interface PreviewAgentTask {
  id: string
  executionProfile?: AgentExecutionProfile
  previewSessionId?: string | null
  previewClientSlug?: string | null
  workspaceId: string
  actorUserId: string
  conversationId: string | null
}

export async function validatePreviewTask(expected: PreviewAgentTask) {
  if (process.env.MISSION_CONTROL_PREVIEW_AGENT_ENABLED !== 'true') throw new Error('PREVIEW_AGENT_DISABLED')
  if (expected.executionProfile !== 'mission_control_preview' || !expected.previewSessionId || !expected.conversationId || !PREVIEW_CLIENT_SLUGS.includes(expected.previewClientSlug as PreviewClientSlug)) throw new Error('INVALID_PREVIEW_TASK')
  const service = await createServiceClient()
  const { data: task, error } = await service.from('agent_tasks')
    .select('id, execution_profile, preview_session_id, preview_client_slug, workspace_id, triggered_by, conversation_id, status')
    .eq('id', expected.id).maybeSingle()
  if (error || !task || task.id !== expected.id || task.execution_profile !== 'mission_control_preview'
    || task.preview_session_id !== expected.previewSessionId || task.preview_client_slug !== expected.previewClientSlug
    || task.workspace_id !== expected.workspaceId || task.triggered_by !== expected.actorUserId || task.conversation_id !== expected.conversationId
    || !['dispatching', 'running'].includes(task.status)) throw new Error('INVALID_PREVIEW_TASK')
  const [workspace, conversation, snapshot] = await Promise.all([
    service.from('client_workspaces').select('id, created_by, workspace_kind, archived_at').eq('id', expected.workspaceId).maybeSingle(),
    service.from('agent_conversations').select('id, workspace_id, started_by, execution_profile, preview_session_id, preview_client_slug').eq('id', expected.conversationId).maybeSingle(),
    resolvePreviewSession(expected.previewSessionId, expected.actorUserId),
  ])
  if (workspace.error || !workspace.data || workspace.data.id !== expected.workspaceId || workspace.data.created_by !== expected.actorUserId || workspace.data.workspace_kind !== 'mission_control_preview' || workspace.data.archived_at !== null
    || conversation.error || !conversation.data || conversation.data.id !== expected.conversationId || conversation.data.workspace_id !== expected.workspaceId || conversation.data.started_by !== expected.actorUserId
    || conversation.data.execution_profile !== 'mission_control_preview' || conversation.data.preview_session_id !== expected.previewSessionId || conversation.data.preview_client_slug !== expected.previewClientSlug
    || snapshot.id !== expected.previewSessionId || snapshot.workspaceId !== expected.workspaceId) throw new Error('INVALID_PREVIEW_LINKAGE')
  const clientSlug = expected.previewClientSlug as PreviewClientSlug
  return { snapshot, clientSlug, client: snapshot.state.clients[clientSlug] }
}

export async function executePreviewAgentTool(task: PreviewAgentTask, toolName: string, input: Record<string, unknown>, toolCallId: string) {
  const registration = PREVIEW_AGENT_TOOL_REGISTRATIONS.find((tool) => tool.name === toolName)
  if (!registration) throw new Error('UNKNOWN_PREVIEW_TOOL')
  const args = registration.inputSchema.parse(input)
  if (!toolCallId.trim() || `${task.id}:${toolCallId}`.length > 200) throw new Error('INVALID_PREVIEW_TOOL_CALL')
  const { snapshot, clientSlug, client } = await validatePreviewTask(task)
  const read = (data: unknown) => ({ success: true as const, data, sessionUpdate: { revision: snapshot.revision, patch: null } })
  switch (toolName) {
    case 'preview_get_status': return read({ name: client.name, health: client.health, contentCount: client.content.length, needsReview: client.content.filter((item) => ['needs_edits', 'ready_for_review'].includes(item.status)).length })
    case 'preview_get_brand': return read(PREVIEW_AGENT_BRAND_CONTEXT[clientSlug])
    case 'preview_list_content': return read(client.content)
    case 'preview_get_calendar': return read(client.content.filter((item) => item.status === 'scheduled'))
    case 'preview_list_operations': return read({ automations: client.automations, connectors: client.connectors })
  }
  let candidate: unknown
  if (toolName === 'preview_save_content' && 'id' in args) {
    candidate = { type: 'content.saved', clientSlug, content: { ...args, clientSlug, scheduledFor: null } }
  } else if (toolName === 'preview_move_content' && 'contentId' in args) {
    candidate = { type: 'content.status.set', clientSlug, ...args, scheduledFor: null }
  } else if (toolName === 'preview_set_automation' && 'automationId' in args) {
    candidate = { type: 'automation.enabled.set', clientSlug, ...args }
  } else if (toolName === 'preview_set_connector' && 'platform' in args) {
    candidate = { type: 'connector.connection.set', clientSlug, ...args }
  } else throw new Error('INVALID_PREVIEW_TOOL_ARGUMENTS')
  const patch = PreviewSessionPatchSchema.parse(candidate)
  const receipt = await commitPreviewPatch({ sessionId: snapshot.id, actorUserId: task.actorUserId, mutationKey: `${task.id}:${toolCallId}`, expectedRevision: snapshot.revision, patch })
  return { success: true as const, data: receipt.appliedPatch, sessionUpdate: { revision: receipt.snapshot.revision, patch: receipt.appliedPatch } }
}
