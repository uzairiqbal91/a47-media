import { createModelCallToUIChunkTransform } from '@ai-sdk/workflow'
import { createUIMessageStreamResponse } from 'ai'
import { getRun } from 'workflow/api'
import { ZodError } from 'zod'

import { parseWorkflowChatRequest } from '@/lib/agent/durable/chat-request'
import { dispatchAgentTask } from '@/lib/agent/durable/dispatcher'
import { createAgentTurn } from '@/lib/agent/durable/task-store'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'

export const maxDuration = 300
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function errorStatus(error: unknown): number {
  const message = error instanceof Error ? error.message : String(error)
  if (error instanceof ZodError) return 400
  if (/too long|required|invalid|uuid/i.test(message)) return 400
  if (/started by someone else|conversation starter/i.test(message)) return 403
  if (/too many|active task|nonterminal|already has/i.test(message)) return 429
  if (/not found/i.test(message)) return 404
  return 500
}

function safeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message || 'Agent chat failed'
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  let parsed
  try {
    parsed = parseWorkflowChatRequest(await request.json().catch(() => null))
  } catch (error) {
    return Response.json({ error: safeErrorMessage(error) }, { status: 400 })
  }

  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, {
    requireOnboarded: true,
  })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  try {
    const task = await createAgentTurn({
      workspaceId,
      actorUserId: user.id,
      conversationId: parsed.conversationId,
      clientRequestId: parsed.clientRequestId,
      instruction: parsed.instruction,
    })
    const dispatch = await dispatchAgentTask(task.id)
    const readable = getRun(dispatch.runId).getReadable({ startIndex: -50 })

    return createUIMessageStreamResponse({
      stream: readable.pipeThrough(createModelCallToUIChunkTransform()),
      headers: {
        'x-workflow-run-id': task.id,
        'x-a47-agent-task-id': task.id,
        'x-a47-task-id': task.id,
        'x-a47-conversation-id': task.conversationId,
        'x-a47-agent-task-created': String(task.created),
      },
    })
  } catch (error) {
    return Response.json(
      { error: safeErrorMessage(error) },
      { status: errorStatus(error) },
    )
  }
}
