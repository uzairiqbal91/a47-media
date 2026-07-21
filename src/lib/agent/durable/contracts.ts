import { z } from 'zod'

const durableAgentTurnInputSchema = z.strictObject({
  workspaceId: z.string().uuid(),
  actorUserId: z.string().uuid(),
  conversationId: z.string().uuid(),
  taskId: z.string().uuid(),
  instruction: z
    .string()
    .trim()
    .min(1, 'Instruction is required')
    .max(10_000, 'Instruction is too long (max 10,000 characters)'),
})

export type DurableAgentTurnInput = z.infer<typeof durableAgentTurnInputSchema>

/**
 * The durable runtime accepts data, never live clients or request objects. Keeping this boundary
 * strict makes a workflow replay independent of the process that accepted the HTTP request.
 */
export function parseDurableAgentTurnInput(value: unknown): DurableAgentTurnInput {
  return durableAgentTurnInputSchema.parse(value)
}
