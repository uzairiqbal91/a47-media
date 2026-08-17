import { createModelCallToUIChunkTransform } from '@ai-sdk/workflow'
import { createUIMessageStreamResponse } from 'ai'
import { getRun } from 'workflow/api'

import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
/**
 * MUST MATCH the chat route's ceiling (`../../../chat/route.ts`, also 300).
 *
 * This is the RECONNECT stream: the panel reattaches here after a navigation, a lost connection, or
 * simply a turn that outlives the original request. Without an explicit value the route took the
 * platform default while its sibling declared 300, so on a long turn the reconnect could end before
 * the turn did — and the client then never receives the finish event.
 *
 * The symptom is not an error. Everything server-side completes correctly: the task settles, the
 * final message is stored with `done: true`, the last step reports `finishReason: 'stop'`. Only the
 * browser is left holding a spinner, and a refresh — which reads the database rather than the
 * stream — shows the article finished all along. Observed on turns of 222s, 251s and 257s.
 *
 * A reconnect that cannot outlast the thing it reconnects to is not a reconnect. If the chat route's
 * ceiling moves, this moves with it.
 */
export const maxDuration = 300

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

function parseStartIndex(request: Request): number | undefined {
  const value = new URL(request.url).searchParams.get('startIndex')
  if (value === null) return undefined
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || Math.abs(parsed) > 1_000_000) {
    throw new Error('Invalid startIndex')
  }
  return parsed
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; taskId: string }> },
) {
  const { workspaceId, taskId } = await params
  if (!isUuid(taskId)) return Response.json({ error: 'Invalid task id' }, { status: 400 })

  let startIndex: number | undefined
  try {
    startIndex = parseStartIndex(request)
  } catch {
    return Response.json({ error: 'Invalid startIndex' }, { status: 400 })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, {
    requireOnboarded: true,
  })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  const service = await createServiceClient()
  const { data: task, error } = await service
    .from('agent_tasks')
    .select('id, conversation_id, external_run_id')
    .eq('id', taskId)
    .eq('workspace_id', workspaceId)
    .maybeSingle()
  if (error) return Response.json({ error: 'Task lookup failed' }, { status: 500 })
  if (!task) return Response.json({ error: 'Task not found' }, { status: 404 })
  if (!task.external_run_id) {
    return Response.json({ error: 'Task workflow has not started' }, { status: 409 })
  }

  const run = getRun(task.external_run_id)
  const readable = run.getReadable({ startIndex })
  const tailIndex = await readable.getTailIndex()

  return createUIMessageStreamResponse({
    stream: readable.pipeThrough(createModelCallToUIChunkTransform()),
    headers: {
      'x-workflow-run-id': task.id,
      'x-a47-agent-task-id': task.id,
      'x-a47-task-id': task.id,
      'x-workflow-stream-tail-index': String(tailIndex),
      ...(task.conversation_id ? { 'x-a47-conversation-id': task.conversation_id } : {}),
    },
  })
}
