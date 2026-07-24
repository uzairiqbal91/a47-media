import { z } from 'zod'
import { MAX_CHAT_ATTACHMENTS_PER_TURN } from '@/lib/agent/chat-attachments'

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
  attachments?: ReadonlyArray<Readonly<{ path: string; name?: string }>>
  triggerType?: 'chat' | 'automation' | 'cron'
  forbiddenTools?: readonly string[]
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
  attachments: z.array(z.strictObject({
    path: z.string().min(1).max(2_000),
    name: z.string().max(120).optional(),
  })).max(MAX_CHAT_ATTACHMENTS_PER_TURN).optional(),
  triggerType: z.enum(['chat', 'automation', 'cron']).optional(),
  forbiddenTools: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
})

export function parseCreateAgentTurnInput(value: unknown): CreateAgentTurnInput {
  return createAgentTurnInputSchema.parse(value)
}
