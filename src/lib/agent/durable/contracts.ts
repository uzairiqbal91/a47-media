import { z } from 'zod'

export const AGENT_RUNTIME = 'workflow-agent-v1' as const

export type AgentTurnWorkflowInput = Readonly<{ taskId: string }>

export type AgentTaskStatus =
  | 'queued'
  | 'dispatching'
  | 'running'
  | 'waiting'
  | 'cancelling'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'needs_reconciliation'

export type AgentWaitReason = 'approval' | 'external_job' | 'user_input'

export type CreateAgentTurnInput = Readonly<{
  workspaceId: string
  actorUserId: string
  conversationId?: string
  clientRequestId: string
  instruction: string
}>

export type BindWorkflowRunResult = Readonly<{
  won: boolean
  runId: string
}>

const createAgentTurnInputSchema = z.strictObject({
  workspaceId: z.string().uuid(),
  actorUserId: z.string().uuid(),
  conversationId: z.string().uuid().optional(),
  clientRequestId: z.string().uuid(),
  instruction: z.string().trim().min(1, 'Instruction is required')
    .max(10_000, 'Instruction is too long (max 10,000 characters)'),
})

export function parseCreateAgentTurnInput(value: unknown): CreateAgentTurnInput {
  return createAgentTurnInputSchema.parse(value)
}

/** @deprecated The request-bound spike still imports this shape until Task 10 replaces it. */
export type DurableAgentTurnInput = Readonly<{
  workspaceId: string
  actorUserId: string
  conversationId: string
  taskId: string
  instruction: string
}>

const durableAgentTurnInputSchema = z.strictObject({
  workspaceId: z.string().uuid(),
  actorUserId: z.string().uuid(),
  conversationId: z.string().uuid(),
  taskId: z.string().uuid(),
  instruction: z.string().trim().min(1, 'Instruction is required')
    .max(10_000, 'Instruction is too long (max 10,000 characters)'),
})

/** @deprecated Compatibility boundary for the request-bound spike only. */
export function parseDurableAgentTurnInput(value: unknown): DurableAgentTurnInput {
  return durableAgentTurnInputSchema.parse(value)
}
