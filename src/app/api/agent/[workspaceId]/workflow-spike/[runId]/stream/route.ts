import { createModelCallToUIChunkTransform } from '@ai-sdk/workflow'
import { createUIMessageStreamResponse } from 'ai'
import { getRun } from 'workflow/api'

import {
  isAgentWorkflowSpikeEnabled,
  workflowSpikeDisabledResponse,
} from '@/lib/agent/durable/feature-flag'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; runId: string }> },
) {
  if (!isAgentWorkflowSpikeEnabled()) return workflowSpikeDisabledResponse()

  const { workspaceId, runId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, {
    requireOnboarded: true,
  })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  if (!runId || runId.length > 200 || !/^[A-Za-z0-9_-]+$/.test(runId)) {
    return Response.json({ error: 'Invalid run id' }, { status: 400 })
  }
  const startIndexParam = new URL(request.url).searchParams.get('startIndex')
  let startIndex: number | undefined
  if (startIndexParam !== null) {
    startIndex = Number(startIndexParam)
    if (!Number.isInteger(startIndex) || Math.abs(startIndex) > 1_000_000) {
      return Response.json({ error: 'Invalid startIndex' }, { status: 400 })
    }
  }

  const service = await createServiceClient()
  const { data: task, error } = await service
    .from('agent_tasks')
    .select('id, conversation_id')
    .eq('workspace_id', workspaceId)
    .eq('external_run_id', runId)
    .maybeSingle()
  if (error || !task) return Response.json({ error: 'Workflow run not found' }, { status: 404 })

  const run = getRun(runId)
  const readable = run.getReadable({ startIndex })
  const tailIndex = await readable.getTailIndex()

  return createUIMessageStreamResponse({
    stream: readable.pipeThrough(createModelCallToUIChunkTransform()),
    headers: {
      'x-workflow-stream-tail-index': String(tailIndex),
      'x-workflow-run-id': runId,
      'x-a47-task-id': task.id,
      ...(task.conversation_id
        ? { 'x-a47-conversation-id': task.conversation_id }
        : {}),
    },
  })
}
