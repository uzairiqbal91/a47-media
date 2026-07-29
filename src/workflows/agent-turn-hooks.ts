import { createHook } from 'workflow'
import { z } from 'zod'

export const approvalWakeResultSchema = z.discriminatedUnion('outcome', [
  z.strictObject({
    outcome: z.literal('approved'),
    approvalId: z.string().uuid(),
    actionHash: z.string().min(1).max(200),
  }),
  z.strictObject({
    outcome: z.enum(['rejected', 'expired']),
    approvalId: z.string().uuid(),
  }),
])

export const taskInputWakeResultSchema = z.strictObject({
  outcome: z.literal('received'),
  inputId: z.string().uuid(),
})

export type AgentApprovalWakeResult = z.infer<typeof approvalWakeResultSchema>
export type AgentTaskInputWakeResult = z.infer<typeof taskInputWakeResultSchema>

export function createApprovalWaitHook(token: string) {
  return createHook<AgentApprovalWakeResult>({ token })
}

export function createTaskInputWaitHook(token: string) {
  return createHook<AgentTaskInputWakeResult>({ token })
}
