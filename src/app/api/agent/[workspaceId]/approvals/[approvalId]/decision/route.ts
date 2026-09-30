import { resumeHook } from 'workflow/api'
import { z } from 'zod'

import { createApprovalStore } from '@/lib/agent/durable/approval-store'
import { resumeApprovalAfterDecision } from '@/lib/agent/durable/waits'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { assertCanReview, forbidIfExternal } from '@/lib/workspace/mc-capability-gates'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * ENG-925 — approval action types an external (review-only) user may APPROVE. Deliberately empty:
 * every gated agent tool publishes or spends when approved (`publish_content` posts to the client's
 * channels; `resolve_partial_video.accept_partial` irreversibly stitches a partial video; see
 * `resolveAgentEffectApprovalAction`). A new approval type is refused for externals until someone
 * decides it is a pure review and lists it here. Rejecting is always allowed.
 */
const EXTERNAL_APPROVABLE_ACTION_TYPES: ReadonlySet<string> = new Set<string>()

export const approvalDecisionSchema = z
  .object({
    decision: z.enum(['approved', 'rejected']),
    comment: z.string().trim().max(1_000).optional(),
  })
  .strict()

export async function POST(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; approvalId: string }> },
) {
  const { workspaceId, approvalId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = approvalDecisionSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'Invalid approval decision' }, { status: 400 })

  const service = await createServiceClient()
  const actor = await resolveWorkspaceActor(workspaceId, user.id, service, { requireOnboarded: true })
  if (!actor.ok) return Response.json({ error: 'Workspace not found or access denied' }, { status: 404 })
  {
    const capabilityDenial = await assertCanReview(service, user.id, workspaceId)
    if (capabilityDenial) return capabilityDenial
  }

  // ENG-885: Approve/reject is open on the external user's own (allowlisted) workspace only.

  const { data: approval, error } = await service
    .from('agent_approval_requests')
    .select('id, workspace_id, task_id, tool_call_id, requested_by, action_hash, action_type')
    .eq('id', approvalId)
    .eq('workspace_id', workspaceId)
    .maybeSingle()
  if (error) return Response.json({ error: 'Approval lookup failed' }, { status: 500 })
  if (!approval) return Response.json({ error: 'Approval request not found' }, { status: 404 })
  if (approval.requested_by === user.id) {
    return Response.json({ error: 'Approval requires a different human approver' }, { status: 403 })
  }
  // The released action is read from the persisted approval row, never from the request.
  if (
    parsed.data.decision === 'approved'
    && !EXTERNAL_APPROVABLE_ACTION_TYPES.has(String(approval.action_type ?? ''))
  ) {
    const externalDenial = await forbidIfExternal(service, user.id)
    if (externalDenial) return externalDenial
  }
  const { data: task, error: taskError } = await service
    .from('agent_tasks')
    .select('wait_sequence')
    .eq('id', approval.task_id)
    .eq('workspace_id', workspaceId)
    .maybeSingle()
  if (taskError || !task) return Response.json({ error: 'Task lookup failed' }, { status: 500 })

  try {
    const result = await resumeApprovalAfterDecision({
      store: createApprovalStore(service),
      resumeHook,
      decision: {
        approvalId,
        workspaceId,
        taskId: approval.task_id,
        toolCallId: approval.tool_call_id,
        decidedBy: user.id,
        decision: parsed.data.decision,
        actionHash: approval.action_hash,
        comment: parsed.data.comment,
      },
      waitSequence: Number(task.wait_sequence),
    })
    return Response.json({ success: true, result })
  } catch (resumeError) {
    const message = resumeError instanceof Error ? resumeError.message : 'Approval decision failed'
    return Response.json({ error: message }, { status: 409 })
  }
}
