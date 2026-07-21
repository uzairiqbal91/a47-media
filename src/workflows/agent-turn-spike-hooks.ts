import { defineHook } from 'workflow'
import { z } from 'zod'

export const workflowApprovalDecisionSchema = z.strictObject({
  approved: z.boolean(),
  approvedBy: z.string().uuid(),
  comment: z.string().trim().max(1_000).optional(),
})

export type WorkflowApprovalDecision = z.infer<typeof workflowApprovalDecisionSchema>

export const workflowApprovalHook = defineHook({
  schema: workflowApprovalDecisionSchema,
})

export function workflowApprovalToken(taskId: string, toolCallId: string): string {
  return `agent-turn:${taskId}:${toolCallId}`
}
