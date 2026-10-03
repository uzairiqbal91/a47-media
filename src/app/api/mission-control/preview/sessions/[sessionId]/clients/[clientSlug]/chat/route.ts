import { z } from 'zod'
import { dispatchAgentTask } from '@/lib/agent/durable/dispatcher'
import { createDurableUIStreamResponse } from '@/lib/agent/durable/ui-stream-response'
import { previewActor, previewChatEnabled, previewError, previewErrorResponse } from '@/lib/mission-control/preview/api'
import { createMissionControlPreviewTurn } from '@/lib/mission-control/preview/agent-task-store'
import { resolvePreviewSession } from '@/lib/mission-control/preview/session-store'
import { PREVIEW_CLIENT_SLUGS } from '@/lib/mission-control/preview/types'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 800 // ENG-1016 — matches the chat route; see `STREAM_WINDOW_MS`.

const chatRequest = z.strictObject({
  clientRequestId: z.uuid(),
  conversationId: z.uuid().optional(),
  message: z.string().trim().min(1).max(4000).refine(value => !/\b(?:data|file):/i.test(value)),
})

export async function POST(request: Request, { params }: { params: Promise<{ sessionId: string; clientSlug: string }> }) {
  const actor = await previewActor()
  if (!actor) return previewError('UNAUTHORIZED', 'Unauthorized', 401)
  const externalDenial = await forbidExternalUser(actor)
  if (externalDenial) return externalDenial
  const { sessionId, clientSlug } = await params
  if (!z.uuid().safeParse(sessionId).success) return previewError('PREVIEW_INVALID_REQUEST', 'Invalid session id', 400)
  if (!previewChatEnabled()) return previewError('PREVIEW_CHAT_DISABLED', 'Preview chat is currently disabled', 503)
  try {
    const session = await resolvePreviewSession(sessionId, actor)
    const client = z.enum(PREVIEW_CLIENT_SLUGS).safeParse(clientSlug)
    if (!client.success || !session.state.clients[client.data]) return previewError('PREVIEW_CLIENT_NOT_FOUND', 'Preview client not found', 404)
    const parsed = chatRequest.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return previewError('PREVIEW_INVALID_REQUEST', 'Send a text message of 1–4,000 characters with valid request and conversation IDs', 400)
    const task = await createMissionControlPreviewTurn({
      sessionId, workspaceId: session.workspaceId, actorUserId: actor, clientSlug: client.data,
      clientRequestId: parsed.data.clientRequestId, conversationId: parsed.data.conversationId,
      instruction: parsed.data.message,
    })
    const dispatch = await dispatchAgentTask(task.taskId)
    return await createDurableUIStreamResponse({
      mode: 'initial', runId: dispatch.runId, taskId: task.taskId, conversationId: task.conversationId,
      created: task.created,
    })
  } catch (error) {
    return previewErrorResponse(error)
  }
}
