import { AGENT_RUNTIME } from '@/lib/agent/durable/contracts'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const NONTERMINAL_STATUSES = [
  'queued',
  'dispatching',
  'running',
  'waiting',
  'cancelling',
  'needs_reconciliation',
]

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

type TaskRow = {
  id: string
  conversation_id: string | null
  status: string
  status_reason: string | null
  current_stage: string | null
  wait_sequence: number
  created_at: string | null
  updated_at: string | null
}

type EventRow = {
  id: string
  created_at: string
  event_key: string
  event_type: string
}

type ApprovalRow = {
  id: string
  tool_call_id: string | null
  action_type: string
  safe_summary: string
  quoted_max_credits: number
  expires_at: string
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ workspaceId: string; conversationId: string }> },
) {
  const { workspaceId, conversationId } = await params
  if (!isUuid(conversationId)) return Response.json({ error: 'Invalid conversation id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const actor = await resolveWorkspaceActor(workspaceId, user.id, service, {
    requireOnboarded: true,
  })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  const { data: task, error } = await service
    .from('agent_tasks')
    .select('id, conversation_id, status, status_reason, current_stage, wait_sequence, created_at, updated_at')
    .eq('workspace_id', workspaceId)
    .eq('conversation_id', conversationId)
    .eq('runtime', AGENT_RUNTIME)
    .in('status', NONTERMINAL_STATUSES)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) return Response.json({ error: 'Active task lookup failed' }, { status: 500 })
  if (!task) {
    // ENG-245 — `task: null` used to mean "nothing to resume", which is still true. The chat also
    // needs to know WHETHER the last turn died or finished, or a hung stream keeps Thinking after
    // a successful save. `latest` is that terminal row; absent means this conversation never ran.
    const { data: latest, error: latestError } = await service
      .from('agent_tasks')
      .select('id, status, last_error_code')
      .eq('workspace_id', workspaceId)
      .eq('conversation_id', conversationId)
      .eq('runtime', AGENT_RUNTIME)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (latestError) return Response.json({ error: 'Active task lookup failed' }, { status: 500 })
    const row = latest as { id: string; status: string; last_error_code: string | null } | null
    return Response.json({
      task: null,
      latest: row
        ? { id: row.id, status: row.status, errorCode: row.last_error_code }
        : null,
    })
  }

  const activeTask = task as TaskRow
  const { data: event, error: eventError } = await service
    .from('agent_task_events')
    .select('id, created_at, event_key, event_type')
    .eq('workspace_id', workspaceId)
    .eq('task_id', activeTask.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (eventError) return Response.json({ error: 'Task event lookup failed' }, { status: 500 })

  const { data: approvals, error: approvalsError } = await service
    .from('agent_approval_requests')
    .select('id, tool_call_id, action_type, safe_summary, quoted_max_credits, expires_at')
    .eq('workspace_id', workspaceId)
    .eq('task_id', activeTask.id)
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
    .limit(20)
  if (approvalsError) return Response.json({ error: 'Approval lookup failed' }, { status: 500 })

  return Response.json({
    task: {
      id: activeTask.id,
      conversationId: activeTask.conversation_id,
      status: activeTask.status,
      waitReason: activeTask.status_reason,
      currentStage: activeTask.current_stage,
      waitSequence: activeTask.wait_sequence,
      inputWaitSequence: activeTask.status === 'waiting' && activeTask.status_reason === 'user_input'
        ? activeTask.wait_sequence
        : null,
      createdAt: activeTask.created_at,
      updatedAt: activeTask.updated_at,
      latestEventCursor: event
        ? {
            id: (event as EventRow).id,
            createdAt: (event as EventRow).created_at,
            eventKey: (event as EventRow).event_key,
            eventType: (event as EventRow).event_type,
          }
        : null,
      pendingApprovals: ((approvals ?? []) as ApprovalRow[]).map((approval) => ({
        id: approval.id,
        toolCallId: approval.tool_call_id,
        actionType: approval.action_type,
        safeSummary: approval.safe_summary,
        quotedMaxCredits: approval.quoted_max_credits,
        expiresAt: approval.expires_at,
      })),
    },
  })
}
