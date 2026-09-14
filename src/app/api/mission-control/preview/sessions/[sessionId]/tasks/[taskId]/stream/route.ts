import { z } from 'zod'
import { createDurableUIStreamResponse, parseStartIndex } from '@/lib/agent/durable/ui-stream-response'
import { previewActor, previewChatEnabled, previewError, previewErrorResponse, previewQuotaHeaders } from '@/lib/mission-control/preview/api'
import { getMissionControlPreviewQuota } from '@/lib/mission-control/preview/agent-task-store'
import { resolvePreviewSession } from '@/lib/mission-control/preview/session-store'
import { createServiceClient } from '@/lib/supabase/service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

export async function GET(request: Request, { params }: { params: Promise<{ sessionId: string; taskId: string }> }) {
  const actor = await previewActor()
  if (!actor) return previewError('UNAUTHORIZED', 'Unauthorized', 401)
  const ids = z.object({ sessionId: z.uuid(), taskId: z.uuid() }).safeParse(await params)
  if (!ids.success) return previewError('PREVIEW_INVALID_REQUEST', 'Invalid session or task id', 400)
  let startIndex: number | undefined
  try { startIndex = parseStartIndex(request) } catch { return previewError('PREVIEW_INVALID_REQUEST', 'Invalid startIndex', 400) }
  if (!previewChatEnabled()) return previewError('PREVIEW_CHAT_DISABLED', 'Preview chat is currently disabled', 503)
  try {
    const { sessionId, taskId } = ids.data
    const session = await resolvePreviewSession(sessionId, actor)
    const service = await createServiceClient()
    const { data: task, error } = await service.from('agent_tasks').select('id, conversation_id, external_run_id')
      .eq('id', taskId).eq('triggered_by', actor).eq('preview_session_id', sessionId)
      .eq('workspace_id', session.workspaceId).eq('execution_profile', 'mission_control_preview').maybeSingle()
    if (error) return previewError('PREVIEW_REQUEST_FAILED', 'Task lookup failed', 500)
    if (!task) return previewError('PREVIEW_TASK_NOT_FOUND', 'Task not found', 404)
    if (!task.external_run_id) return previewError('PREVIEW_TASK_NOT_STARTED', 'Task workflow has not started', 409)
    const quota = await getMissionControlPreviewQuota(actor)
    return await createDurableUIStreamResponse({
      mode: 'resume', runId: task.external_run_id, taskId: task.id,
      conversationId: task.conversation_id, startIndex, headers: previewQuotaHeaders(quota),
    })
  } catch (error) {
    return previewErrorResponse(error)
  }
}
