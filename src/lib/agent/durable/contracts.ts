import { z } from 'zod'
import { MAX_CHAT_ATTACHMENTS_PER_TURN } from '@/lib/agent/chat-attachments'

export const AGENT_RUNTIME = 'workflow-agent-v1' as const

export type AgentTurnWorkflowInput = Readonly<{ taskId: string }>

/**
 * Every status an agent task can hold, as a VALUE the type is derived from — so a status can never
 * exist in the union without also being enumerable at runtime.
 *
 * ENG-427 is why this is a const and not just a type. `reap-stranded-tasks` filtered `agent_tasks`
 * on `['pending', 'processing', 'executing']` — statuses left over from the request-bound
 * `runAgentLoop` the durable runtime replaced. Nothing wrote them, nothing held them, and a query
 * matching zero rows never errors, so the sweep silently did nothing for weeks while its docblock
 * advertised a live backstop and the cron's `ok` flag was computed from it. Nothing could have
 * failed, because the list was a string array no type checked and no test enumerated.
 */
export const AGENT_TASK_STATUSES = [
  'queued',
  'dispatching',
  'running',
  'waiting',
  'cancelling',
  'completed',
  'failed',
  'cancelled',
  'needs_reconciliation',
] as const

export type AgentTaskStatus = typeof AGENT_TASK_STATUSES[number]

/** Statuses a task never leaves. Everything else is somebody's responsibility to settle. */
export const TERMINAL_AGENT_TASK_STATUSES = ['completed', 'failed', 'cancelled'] as const

export type TerminalAgentTaskStatus = typeof TERMINAL_AGENT_TASK_STATUSES[number]

export function isTerminalAgentTaskStatus(status: AgentTaskStatus): status is TerminalAgentTaskStatus {
  return (TERMINAL_AGENT_TASK_STATUSES as readonly string[]).includes(status)
}

export type AgentWaitReason = 'approval' | 'external_job' | 'user_input'

/**
 * ENG-1001 — a turn that found all of its workspace's compute slots busy (3, in
 * `acquire_agent_compute_slot`) waits in line instead of failing. It is parked as `waiting` with
 * reason `external_job` — the database allows only three wait reasons, and the slot is the external
 * thing it waits on — and THIS stage is what tells the chat to say "waiting for a free slot".
 */
export const WAITING_FOR_SLOT_STAGE = 'waiting_for_slot'

/** ENG-1001 — the task's `last_error_code` when the line did not move for the whole wait. */
export const COMPUTE_SLOT_TIMEOUT_ERROR_CODE = 'workspace_capacity_timeout'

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

/** Unattended turns persist a user row with the workspace owner's `sender_id`. They are not chat. */
export function isUnattendedAgentTrigger(
  triggerType: string | null | undefined,
): boolean {
  return triggerType === 'automation' || triggerType === 'cron'
}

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
