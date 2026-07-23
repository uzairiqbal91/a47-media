import { z } from 'zod'

const textPartSchema = z.object({
  type: z.literal('text'),
  text: z.string(),
})

const messageSchema = z.object({
  role: z.string(),
  parts: z.array(z.unknown()),
})

const workflowChatRequestSchema = z.object({
  clientRequestId: z.string().uuid().optional(),
  conversation_id: z.string().uuid().optional(),
  message: z.string().optional(),
  messages: z.array(messageSchema).min(1).optional(),
})

export interface WorkflowChatRequest {
  conversationId: string | undefined
  clientRequestId: string
  instruction: string
}

/** Parse only the client fields the authenticated start route is willing to trust. */
export function parseWorkflowChatRequest(value: unknown): WorkflowChatRequest {
  const body = workflowChatRequestSchema.parse(value)
  const latestUserMessage = [...(body.messages ?? [])].reverse().find((message) => message.role === 'user')
  const instruction = (
    latestUserMessage
      ? (latestUserMessage.parts ?? [])
        .map((part) => textPartSchema.safeParse(part))
        .filter((part) => part.success)
        .map((part) => part.data.text)
        .join('')
      : body.message ?? ''
  ).trim()

  if (!instruction) throw new Error('Instruction is required')
  if (instruction.length > 10_000) {
    throw new Error('Instruction is too long (max 10,000 characters)')
  }

  return {
    conversationId: body.conversation_id,
    clientRequestId: body.clientRequestId ?? crypto.randomUUID(),
    instruction,
  }
}
