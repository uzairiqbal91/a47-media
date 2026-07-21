import { z } from 'zod'

import {
  authorizeWorkflowApproval,
  WorkflowApprovalError,
} from '@/lib/agent/durable/approval'
import {
  isAgentWorkflowSpikeEnabled,
  workflowSpikeDisabledResponse,
} from '@/lib/agent/durable/feature-flag'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { workflowApprovalHook, workflowApprovalToken } from '@/workflows/agent-turn-spike-hooks'

const approvalRequestSchema = z.strictObject({
  taskId: z.string().uuid(),
  toolCallId: z.string().min(1).max(300),
  approved: z.boolean(),
  comment: z.string().trim().max(1_000).optional(),
})

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  if (!isAgentWorkflowSpikeEnabled()) return workflowSpikeDisabledResponse()

  const { workspaceId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = approvalRequestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'Invalid approval request' }, { status: 400 })

  const service = await createServiceClient()
  try {
    const identity = await authorizeWorkflowApproval(
      { workspaceId, taskId: parsed.data.taskId, approverUserId: user.id },
      {
        loadTask: async (taskId) => {
          const { data } = await service
            .from('agent_tasks')
            .select('workspace_id, triggered_by')
            .eq('id', taskId)
            .maybeSingle()
          return data
            ? { workspaceId: data.workspace_id, triggeredBy: data.triggered_by }
            : null
        },
        hasWorkspaceAccess: async (candidateWorkspaceId, candidateUserId) => {
          const actor = await resolveWorkspaceActor(
            candidateWorkspaceId,
            candidateUserId,
            service,
            { requireOnboarded: true },
          )
          return actor.ok
        },
        isActiveApprover: async (candidateWorkspaceId, candidateUserId) => {
          const { data } = await service
            .from('compliance_workspace_approvers')
            .select('id')
            .eq('client_workspace_id', candidateWorkspaceId)
            .eq('approver_id', candidateUserId)
            .is('revoked_at', null)
            .maybeSingle()
          return Boolean(data)
        },
      },
    )

    const hook = await workflowApprovalHook.resume(
      workflowApprovalToken(parsed.data.taskId, parsed.data.toolCallId),
      {
        approved: parsed.data.approved,
        approvedBy: identity.approvedBy,
        comment: parsed.data.comment,
      },
    )
    if (!hook) return Response.json({ error: 'Approval request not found' }, { status: 404 })

    return Response.json({ success: true })
  } catch (error) {
    if (error instanceof WorkflowApprovalError) {
      const status = error.code === 'task_not_found' ? 404 : 403
      return Response.json({ error: error.message }, { status })
    }
    const message = error instanceof Error ? error.message : 'Failed to submit approval'
    if (/hook.*not found/i.test(message)) {
      return Response.json({ error: 'Approval request not found' }, { status: 404 })
    }
    return Response.json({ error: 'Failed to submit approval' }, { status: 500 })
  }
}
