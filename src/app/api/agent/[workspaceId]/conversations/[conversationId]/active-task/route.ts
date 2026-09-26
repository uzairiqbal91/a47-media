import { AGENT_RUNTIME } from '@/lib/agent/durable/contracts'
import { loadPipelineProgress } from '@/lib/agent/pipeline-progress'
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
  /** ENG-478 — only this person may answer the task's questions (`input/route.ts` 403s otherwise). */
  triggered_by: string | null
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

type QuestionSetRow = {
  id: string
  wait_sequence: number
  questions: unknown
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
    .select('id, conversation_id, status, status_reason, current_stage, wait_sequence, triggered_by, created_at, updated_at')
    .eq('workspace_id', workspaceId)
    .eq('conversation_id', conversationId)
    .eq('runtime', AGENT_RUNTIME)
    .in('status', NONTERMINAL_STATUSES)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) return Response.json({ error: 'Active task lookup failed' }, { status: 500 })
  if (!task) {
    // `task: null` still means nothing to resume. `latest` is the terminal row so a hung stream
    // can tell a finished save from a death.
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

  // ENG-478. Beside `pendingApprovals` on purpose — same wait machinery, same shape of read. At
  // most one set is pending per task (one row per `wait_sequence`, and a task waits on one thing).
  const { data: questionSet, error: questionsError } = await service
    .from('agent_task_questions')
    .select('id, wait_sequence, questions, expires_at')
    .eq('workspace_id', workspaceId)
    .eq('task_id', activeTask.id)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (questionsError) return Response.json({ error: 'Question lookup failed' }, { status: 500 })
  const pendingSet = questionSet as QuestionSetRow | null

  // ENG-848 (C3) — "Writing the words", "Painting the slides (3 of 5 done)": read from the records
  // the pipeline run leaves while the task runs. Null (no line) on any miss; never an error.
  const progress = activeTask.status === 'running'
    ? await loadPipelineProgress(service, {
        taskId: activeTask.id,
        workspaceId,
        conversationId,
        since: activeTask.created_at,
      })
    : null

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
      // Only when the wait sequences agree. A set from an EARLIER wait on the same task would
      // otherwise render over the reply box and post answers against a sequence the server has
      // moved past — the input route 409s on that, so the operator would see a dead card.
      pendingQuestions: pendingSet
        && activeTask.status === 'waiting'
        && activeTask.status_reason === 'user_input'
        && pendingSet.wait_sequence === activeTask.wait_sequence
        ? {
            id: pendingSet.id,
            waitSequence: pendingSet.wait_sequence,
            questions: pendingSet.questions,
            expiresAt: pendingSet.expires_at,
            // Told to the client so a colleague sees a disabled card with a reason, instead of
            // clicking through every question and only THEN meeting the input route's 403.
            canAnswer: activeTask.triggered_by === user.id,
          }
        : null,
      createdAt: activeTask.created_at,
      updatedAt: activeTask.updated_at,
      progress,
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
