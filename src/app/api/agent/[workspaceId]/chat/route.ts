import { createModelCallToUIChunkTransform } from '@ai-sdk/workflow'
import { createUIMessageStreamResponse } from 'ai'
import { getRun } from 'workflow/api'
import { z, ZodError } from 'zod'

import { AGENT_BUSY_CODE } from '@/lib/agent/client/chat-send-errors'
import { dispatchAgentTask } from '@/lib/agent/durable/dispatcher'
import { createAgentTurn } from '@/lib/agent/durable/task-store'
import {
  MAX_CHAT_ATTACHMENTS_PER_TURN,
  type ChatAttachmentRef,
} from '@/lib/agent/chat-attachments'
import { stampFinishReason } from '@/lib/agent/durable/ui-stream-finish'
import { createClient } from '@/lib/supabase/server'
import { resolveChatAttachmentReference } from '@/lib/workspace/workspace-references'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'

export const maxDuration = 300
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const textPartSchema = z.object({
  type: z.literal('text'),
  text: z.string(),
})

const messageSchema = z.object({
  role: z.string(),
  parts: z.array(z.unknown()),
})

const attachmentSchema = z.strictObject({
  path: z.string().min(1).max(2_000),
  name: z.string().max(120).optional(),
})

const workflowChatRequestSchema = z.object({
  clientRequestId: z.string().uuid().optional(),
  conversation_id: z.string().uuid().optional(),
  message: z.string().optional(),
  messages: z.array(messageSchema).min(1).optional(),
  attachments: z.array(attachmentSchema).max(MAX_CHAT_ATTACHMENTS_PER_TURN).optional(),
})

function parseWorkflowChatRequest(value: unknown): {
  conversationId: string | undefined
  clientRequestId: string
  instruction: string
  attachments: ChatAttachmentRef[]
} {
  const body = workflowChatRequestSchema.parse(value)
  const latestUserMessage = [...(body.messages ?? [])]
    .reverse()
    .find((message) => message.role === 'user')
  const instruction = (
    latestUserMessage
      ? (latestUserMessage.parts ?? [])
        .map((part) => textPartSchema.safeParse(part))
        .filter((part) => part.success)
        .map((part) => part.data.text)
        .join('')
      : body.message ?? ''
  ).trim()

  const attachments = body.attachments ?? []
  if (!instruction && attachments.length === 0) throw new Error('Instruction is required')
  if (instruction.length > 10_000) {
    throw new Error('Instruction is too long (max 10,000 characters)')
  }

  return {
    conversationId: body.conversation_id,
    clientRequestId: body.clientRequestId ?? crypto.randomUUID(),
    instruction: instruction || `Attached ${attachments.length} reference image${attachments.length === 1 ? '' : 's'}.`,
    attachments,
  }
}

function errorStatus(error: unknown): number {
  const message = error instanceof Error ? error.message : String(error)
  if (error instanceof ZodError) return 400
  if (/too long|required|invalid|uuid/i.test(message)) return 400
  if (/started by someone else|conversation starter/i.test(message)) return 403
  if (/archived/i.test(message)) return 409
  if (/too many|active task|nonterminal|already has/i.test(message)) return 429
  if (/not found/i.test(message)) return 404
  return 500
}

const AGENT_BUSY_MESSAGE
  = 'The agent is still finishing the previous message in this conversation.'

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

  const attachments: ChatAttachmentRef[] = []
  for (const attachment of parsed.attachments) {
    const checked = resolveChatAttachmentReference(attachment.path, workspaceId)
    if (!checked.ok) {
      return Response.json(
        { error: 'An attachment is not one of this workspace’s uploads — re-attach it and try again.' },
        { status: 400 },
      )
    }
    attachments.push({
      path: `${checked.ref.bucket}/${checked.ref.path}`,
      ...(attachment.name ? { name: attachment.name } : {}),
    })
  }

  if (parsed.conversationId && actor.client) {
    const { data: conversation } = await actor.client
      .from('agent_conversations')
      .select('archived_at')
      .eq('id', parsed.conversationId)
      .eq('workspace_id', workspaceId)
      .maybeSingle()
    if (conversation?.archived_at) {
      return Response.json(
        { error: 'This conversation is archived. Restore it before replying.' },
        { status: 409 },
      )
    }
  }

  try {
    const task = await createAgentTurn({
      workspaceId,
      actorUserId: user.id,
      conversationId: parsed.conversationId,
      clientRequestId: parsed.clientRequestId,
      instruction: parsed.instruction,
      ...(attachments.length > 0 ? { attachments } : {}),
    })
    const dispatch = await dispatchAgentTask(task.id)
    const readable = getRun(dispatch.runId).getReadable({ startIndex: -50 })

    return createUIMessageStreamResponse({
      // ENG-424: without this the closing chunk carries no `finishReason`, so the panel reads
      // every completed turn as one that was cut off and spends a reconnect on it.
      stream: readable
        .pipeThrough(createModelCallToUIChunkTransform())
        .pipeThrough(stampFinishReason()),
      headers: {
        'x-workflow-run-id': task.id,
        'x-a47-agent-task-id': task.id,
        'x-a47-task-id': task.id,
        'x-a47-conversation-id': task.conversationId,
        'x-a47-agent-task-created': String(task.created),
      },
    })
  } catch (error) {
    const status = errorStatus(error)
    // ENG-540 — this path logged nothing, so a refusal in production showed as a bare `429` in the
    // Vercel request log with no way to tell a busy conversation from anything else that maps here.
    console.error('[agent-chat] send failed', {
      workspaceId,
      conversationId: parsed.conversationId ?? null,
      status,
      reason: safeErrorMessage(error),
    })
    if (status === 429) {
      // A stable code and a sentence written for the operator. The raw text is a database phrase
      // ("conversation already has a nonterminal task") that names an index and tells them nothing
      // about what to do; the reason is logged above, where it is actually useful.
      return Response.json(
        { error: AGENT_BUSY_MESSAGE, code: AGENT_BUSY_CODE },
        { status },
      )
    }
    return Response.json({ error: safeErrorMessage(error) }, { status })
  }
}
