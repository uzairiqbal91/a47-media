import 'server-only'
import { z } from 'zod'
import { createServiceClient } from '@/lib/supabase/service'
import { PREVIEW_CLIENT_SLUGS } from './types'

const PREVIEW_DAILY_MESSAGE_LIMIT = 100

const inputSchema = z.strictObject({
  workspaceId: z.uuid(), sessionId: z.uuid(), actorUserId: z.uuid(), clientRequestId: z.uuid(),
  clientSlug: z.enum(PREVIEW_CLIENT_SLUGS), conversationId: z.uuid().nullable().optional(),
  instruction: z.string().trim().min(1).max(4000),
})
export type PreviewTurnInput = z.infer<typeof inputSchema>
export interface PreviewTurnReceipt {
  taskId: string
  conversationId: string
  messageId: string
  created: boolean
}

export class PreviewDailyLimitError extends Error {
  constructor() { super('Preview daily message limit reached'); this.name = 'PreviewDailyLimitError' }
}
export class PreviewTurnActiveError extends Error {
  constructor() { super('A preview turn is already active'); this.name = 'PreviewTurnActiveError' }
}
export class PreviewSessionExpiredError extends Error {
  constructor() { super('Preview session expired'); this.name = 'PreviewSessionExpiredError' }
}

const count = z.number().int().min(0).max(PREVIEW_DAILY_MESSAGE_LIMIT)
const receiptSchema = z.array(z.strictObject({
  task_id: z.uuid(), conversation_id: z.uuid(), message_id: z.uuid(), created: z.boolean(),
  accepted_messages: count, remaining_messages: count,
  resets_at: z.iso.datetime({ offset: true }).refine((value) => {
    const date = new Date(value)
    return date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0
  }),
}).refine((row) => [10, PREVIEW_DAILY_MESSAGE_LIMIT].includes(row.accepted_messages + row.remaining_messages))).length(1)

export async function createMissionControlPreviewTurn(input: PreviewTurnInput): Promise<PreviewTurnReceipt> {
  const args = inputSchema.parse(input)
  const client = await createServiceClient()
  const { data, error } = await client.rpc('create_mission_control_preview_turn', {
    p_workspace_id: args.workspaceId, p_session_id: args.sessionId, p_actor_user_id: args.actorUserId,
    p_client_request_id: args.clientRequestId, p_client_slug: args.clientSlug,
    p_conversation_id: args.conversationId ?? null, p_instruction: args.instruction,
  })
  if (error) {
    if (error.code === 'PM001') throw new PreviewDailyLimitError()
    if (error.code === 'PM002') throw new PreviewTurnActiveError()
    if (error.code === 'PM003') throw new PreviewSessionExpiredError()
    throw new Error('Unable to create preview turn')
  }
  const [row] = receiptSchema.parse(data)
  if (args.conversationId && row.conversation_id !== args.conversationId) throw new Error('Invalid preview conversation receipt')
  return {
    taskId: row.task_id, conversationId: row.conversation_id, messageId: row.message_id, created: row.created,
  }
}
