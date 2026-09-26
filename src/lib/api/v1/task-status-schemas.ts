import { z } from 'zod'
import { AGENT_RUNTIME, AGENT_TASK_STATUSES } from '@/lib/agent/durable/contracts'
import { v1IdParamSchema } from '@/lib/api/v1/desk-read-schemas'

/** Path ids plus the human actor. The Bearer token is not a person. */
export const taskStatusRequestSchema = z.object({
  workspaceId: v1IdParamSchema,
  taskId: v1IdParamSchema,
  actorId: v1IdParamSchema,
})

export type TaskStatusRequest = z.infer<typeof taskStatusRequestSchema>

/**
 * Durable task status only. No chat body, wait token, stream cursor, or effect row.
 */
export const agentTaskStatusReadSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  status: z.enum(AGENT_TASK_STATUSES),
  status_reason: z.string().nullable(),
  current_stage: z.string().nullable(),
  trigger_type: z.enum(['chat', 'automation', 'cron']),
  triggered_by: z.string().uuid(),
  conversation_id: z.string().uuid().nullable(),
  runtime: z.literal(AGENT_RUNTIME),
  created_at: z.string().nullable(),
  updated_at: z.string().nullable(),
  started_at: z.string().nullable(),
  finished_at: z.string().nullable(),
  waiting_at: z.string().nullable(),
  last_error_code: z.string().nullable(),
})

export type AgentTaskStatusRead = z.infer<typeof agentTaskStatusReadSchema>
