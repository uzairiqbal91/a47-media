import { z, ZodError } from 'zod'

import {
  AGENT_BUSY_CODE,
  CLIENT_OUT_OF_USAGE_CODE,
  CLIENT_OUT_OF_USAGE_QUESTION,
  CUSTOMER_BRAND_OUT_OF_USAGE_CODE,
  CUSTOMER_BRAND_OUT_OF_USAGE_NOTICE,
  OUT_OF_USAGE_CODE,
  OUT_OF_USAGE_NOTICE,
} from '@/lib/agent/client/chat-send-errors'
import { dispatchAgentTask } from '@/lib/agent/durable/dispatcher'
import { createAgentTurn, markTaskTerminal } from '@/lib/agent/durable/task-store'
import {
  MAX_CHAT_ATTACHMENTS_PER_TURN,
  attachmentOnlyMessage,
  type ChatAttachmentRef,
} from '@/lib/agent/chat-attachments'
import { createDurableUIStreamResponse } from '@/lib/agent/durable/ui-stream-response'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveChatAttachmentReference } from '@/lib/workspace/workspace-references'
import { durableDisplayLinks } from '@/lib/storage/durable-display-links'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'
import {
  noteWorkspaceOutOfUsageSafely,
  recordStaffConfirmedTurn,
  resolveWorkspaceBilling,
  staffMayRunOnA47,
  workspaceCanPay,
  type WorkspaceBilling,
} from '@/lib/usage/workspace-billing'

/**
 * ENG-1016 — 800 (the Fluid ceiling, as `api/internal/agent-effects`), so a five-minute carousel
 * turn is served by this ONE response. `STREAM_WINDOW_MS` in `ui-stream-response.ts` ends the
 * response cleanly just before it, and the reconnect route has the same ceiling.
 */
export const maxDuration = 800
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
  /** ENG-1144 — staff chose "Run on A47" after a client-out-of-usage refusal. Staff-checked below. */
  runOnA47: z.boolean().optional(),
})

function parseWorkflowChatRequest(value: unknown): {
  conversationId: string | undefined
  clientRequestId: string
  instruction: string
  attachments: ChatAttachmentRef[]
  runOnA47: boolean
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
    instruction: instruction || attachmentOnlyMessage(attachments),
    attachments,
    runOnA47: body.runOnA47 === true,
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

  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, {
    requireOnboarded: true,
  })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  // External Mission Control users cannot chat. Regular creators and staff can.
  {
    const capabilityDenial = await assertCanGenerate(await createServiceClient(), user.id)
    if (capabilityDenial) return capabilityDenial
  }

  let parsed
  try {
    // ENG-588 — a signed picture link pasted into chat is kept as its stored pointer, never a token.
    parsed = parseWorkflowChatRequest(durableDisplayLinks(await request.json().catch(() => null)))
  } catch (error) {
    return Response.json({ error: safeErrorMessage(error) }, { status: 400 })
  }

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

  // ENG-1144 — the workspace's client account pays for this turn. When it is out of usage, nothing
  // starts: staff are asked "run anyway on A47?" (the re-send carries runOnA47), anyone else is told.
  // A failed billing read does not block the chat; the turn's charge settles after it.
  let billing: WorkspaceBilling | null = null
  let runOnA47 = false
  try {
    const service = await createServiceClient()
    billing = await resolveWorkspaceBilling(service, { workspaceId, actorUserId: user.id })
    if (billing.paidBy === 'client' && !(await workspaceCanPay(service, billing))) {
      await noteWorkspaceOutOfUsageSafely(service, billing)
      if (!billing.actorIsStaff) {
        return Response.json({ error: OUT_OF_USAGE_NOTICE, code: OUT_OF_USAGE_CODE }, { status: 402 })
      }
      // ENG-2107: A47 never covers a customer's own brand, so staff are told, not asked.
      if (!staffMayRunOnA47(billing)) {
        return Response.json({ error: CUSTOMER_BRAND_OUT_OF_USAGE_NOTICE, code: CUSTOMER_BRAND_OUT_OF_USAGE_CODE }, { status: 402 })
      }
      if (!parsed.runOnA47) {
        return Response.json(
          { error: CLIENT_OUT_OF_USAGE_QUESTION, code: CLIENT_OUT_OF_USAGE_CODE, canRunOnA47: true },
          { status: 402 },
        )
      }
      runOnA47 = true
    }
  } catch (error) {
    console.error('[agent-chat] billing check failed — sending anyway', {
      workspaceId,
      reason: safeErrorMessage(error),
    })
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
    if (runOnA47 && billing) {
      // Written BEFORE dispatch, so every charge inside the turn sees that A47 pays for it. If it
      // cannot be written the turn must not run: its tools would refuse one after another.
      try {
        await recordStaffConfirmedTurn(await createServiceClient(), {
          workspaceId,
          taskId: task.id,
          actorUserId: user.id,
          billingPublisherId: billing.billingPublisherId,
        })
      } catch (error) {
        console.error('[agent-chat] run-on-A47 choice not recorded', { workspaceId, taskId: task.id, reason: safeErrorMessage(error) })
        await markTaskTerminal({
          taskId: task.id,
          status: 'failed',
          errorCode: 'run_on_a47_not_recorded',
          errorMessage: 'Could not record that A47 pays for this message.',
        }).catch(() => false)
        return Response.json(
          { error: 'Could not start this on A47. Please try again.' },
          { status: 503 },
        )
      }
    }
    const dispatch = await dispatchAgentTask(task.id)
    return await createDurableUIStreamResponse({
      mode: 'initial', runId: dispatch.runId, taskId: task.id,
      conversationId: task.conversationId, created: task.created,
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
