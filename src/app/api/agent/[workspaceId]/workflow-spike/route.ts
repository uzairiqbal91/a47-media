import { createUIMessageStreamResponse } from 'ai'
import { createModelCallToUIChunkTransform } from '@ai-sdk/workflow'
import { start } from 'workflow/api'

import { parseWorkflowChatRequest } from '@/lib/agent/durable/chat-request'
import {
  isAgentWorkflowSpikeEnabled,
  workflowSpikeDisabledResponse,
} from '@/lib/agent/durable/feature-flag'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { runAgentTurnSpike } from '@/workflows/agent-turn-spike'

export const maxDuration = 300
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function jsonError(error: string, status: number): Response {
  return Response.json({ error }, { status })
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  if (!isAgentWorkflowSpikeEnabled()) return workflowSpikeDisabledResponse()

  const { workspaceId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return jsonError('Unauthorized', 401)

  let chatRequest: ReturnType<typeof parseWorkflowChatRequest>
  try {
    chatRequest = parseWorkflowChatRequest(await request.json())
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid request'
    return jsonError(message, 400)
  }

  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, {
    requireOnboarded: true,
  })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  const service = await createServiceClient()
  const { count: activeTasks, error: activeTaskError } = await service
    .from('agent_tasks')
    .select('*', { count: 'exact', head: true })
    .eq('workspace_id', workspaceId)
    .in('status', ['pending', 'processing', 'executing'])
  if (activeTaskError) return jsonError('Failed to check active tasks', 500)
  if ((activeTasks ?? 0) >= 3) {
    return jsonError('Too many active tasks (max 3). Wait for current tasks to complete.', 429)
  }

  let conversationId = chatRequest.conversationId
  if (conversationId) {
    const { data: conversation, error } = await service
      .from('agent_conversations')
      .select('id, started_by')
      .eq('id', conversationId)
      .eq('workspace_id', workspaceId)
      .maybeSingle()
    if (error || !conversation) return jsonError('Conversation not found', 404)
    if (actor.via === 'staff' && conversation.started_by && conversation.started_by !== user.id) {
      return jsonError('This conversation was started by someone else — start a new chat to reply.', 403)
    }
  } else {
    const { data: conversation, error } = await service
      .from('agent_conversations')
      .insert({ workspace_id: workspaceId, started_by: user.id })
      .select('id')
      .single()
    if (error || !conversation) return jsonError('Failed to create conversation', 500)
    conversationId = conversation.id
  }
  if (!conversationId) return jsonError('Failed to resolve conversation', 500)
  const resolvedConversationId = conversationId

  const { data: task, error: taskError } = await service
    .from('agent_tasks')
    .insert({
      workspace_id: workspaceId,
      triggered_by: user.id,
      trigger_type: 'chat',
      conversation_id: resolvedConversationId,
      status: 'processing',
      task_type: 'chat_response',
      input: { message: chatRequest.instruction, workflowSpike: true },
    })
    .select('id')
    .single()
  if (taskError || !task) return jsonError('Failed to create task', 500)

  try {
    const run = await start(runAgentTurnSpike, [{
      workspaceId,
      actorUserId: user.id,
      conversationId: resolvedConversationId,
      taskId: task.id,
      instruction: chatRequest.instruction,
    }])

    const { error: mappingError } = await service
      .from('agent_tasks')
      .update({ external_run_id: run.runId })
      .eq('id', task.id)
      .is('external_run_id', null)
    if (mappingError) throw new Error(`Failed to bind workflow run: ${mappingError.message}`)

    return createUIMessageStreamResponse({
      stream: run.readable.pipeThrough(createModelCallToUIChunkTransform()),
      headers: {
        'x-workflow-run-id': run.runId,
        'x-a47-conversation-id': resolvedConversationId,
        'x-a47-task-id': task.id,
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to start workflow'
    await service
      .from('agent_tasks')
      .update({ status: 'failed', error: message.slice(0, 2_000) })
      .eq('id', task.id)
      .eq('status', 'processing')
    return jsonError('Failed to start durable agent', 500)
  }
}
