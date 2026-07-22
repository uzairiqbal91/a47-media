import { createServiceClient } from '@/lib/supabase/server'

export type AgentApprovalStoreClient = Pick<Awaited<ReturnType<typeof createServiceClient>>, 'from'>

export type PendingApproval = Readonly<{
  status: string
  actionHash: string
  expiresAt: string
}>

export type UserInputWait = Readonly<{
  status: string
  statusReason: string | null
  waitSequence: number
}>

export function assertPendingApprovalHash(approval: PendingApproval, actionHash: string): void {
  if (approval.status !== 'pending') throw new Error('approval is no longer pending')
  if (new Date(approval.expiresAt).getTime() <= Date.now()) throw new Error('approval has expired')
  if (approval.actionHash !== actionHash) throw new Error('approval action hash does not match')
}

export function assertCurrentUserInputWait(wait: UserInputWait, waitSequence: number): void {
  if (wait.status !== 'waiting' || wait.statusReason !== 'user_input') {
    throw new Error('task is not waiting for user input')
  }
  if (wait.waitSequence !== waitSequence) throw new Error('input wait sequence is stale')
}

function assertResult<T>(result: { data: T | null; error: { code?: string; message: string } | null }): T {
  if (result.error) throw new Error(result.error.message)
  if (result.data === null) throw new Error('approval store returned no row')
  return result.data
}

export type CreateApprovalInput = Readonly<{
  workspaceId: string
  taskId: string
  toolCallId: string
  actionType: string
  safeSummary: string
  actionHash: string
  requestedBy: string
  expiresAt: string
  resourceVersions?: Record<string, unknown>
  platform?: string
  accountId?: string
  quotedMaxCredits?: number
}>

export type RecordTaskInput = Readonly<{
  workspaceId: string
  taskId: string
  actorUserId: string
  clientRequestId: string
  waitSequence: number
  content: Record<string, unknown>
}>

export type DecideApprovalInput = Readonly<{
  approvalId: string
  workspaceId: string
  decidedBy: string
  decision: 'approved' | 'rejected'
  actionHash: string
  comment?: string
}>

export function createApprovalStore(client?: AgentApprovalStoreClient) {
  async function service(): Promise<AgentApprovalStoreClient> {
    return client ?? createServiceClient()
  }

  return {
    async createApproval(input: CreateApprovalInput): Promise<Record<string, unknown>> {
      if (!input.toolCallId.trim() || !input.actionType.trim() || !input.safeSummary.trim()
        || !input.actionHash.trim()) throw new Error('approval identity is invalid')
      const db = await service()
      const row = await db.from('agent_approval_requests').insert({
        workspace_id: input.workspaceId, task_id: input.taskId, tool_call_id: input.toolCallId,
        action_type: input.actionType, safe_summary: input.safeSummary, action_hash: input.actionHash,
        requested_by: input.requestedBy, expires_at: input.expiresAt,
        resource_versions: input.resourceVersions ?? {}, platform: input.platform ?? null,
        account_id: input.accountId ?? null, quoted_max_credits: input.quotedMaxCredits ?? 0,
      }).select().single()
      if (!row.error) return assertResult(row) as Record<string, unknown>
      if (row.error.code !== '23505') throw new Error(row.error.message)
      const existing = await db.from('agent_approval_requests').select('*')
        .eq('task_id', input.taskId).eq('tool_call_id', input.toolCallId).single()
      return assertResult(existing) as Record<string, unknown>
    },

    async decideApproval(input: DecideApprovalInput): Promise<Record<string, unknown>> {
      if (input.comment && input.comment.length > 1000) throw new Error('approval comment is too long')
      const db = await service()
      const loaded = await db.from('agent_approval_requests')
        .select('id,workspace_id,status,action_hash,expires_at').eq('id', input.approvalId).single()
      const approval = assertResult(loaded) as {
        id: string
        workspace_id: string
        status: string
        action_hash: string
        expires_at: string
      }
      if (approval.workspace_id !== input.workspaceId) throw new Error('approval workspace does not match')
      assertPendingApprovalHash({
        status: approval.status, actionHash: approval.action_hash, expiresAt: approval.expires_at,
      }, input.actionHash)
      const updated = await db.from('agent_approval_requests').update({
        status: input.decision,
        decided_by: input.decidedBy,
        decided_at: new Date().toISOString(),
        decision_comment: input.comment ?? null,
      }).eq('id', input.approvalId).eq('status', 'pending').select().single()
      return assertResult(updated) as Record<string, unknown>
    },

    async recordTaskInput(input: RecordTaskInput): Promise<Record<string, unknown>> {
      const db = await service()
      const task = await db.from('agent_tasks').select('workspace_id,status,status_reason,wait_sequence')
        .eq('id', input.taskId).single()
      const current = assertResult(task) as {
        workspace_id: string
        status: string
        status_reason: string | null
        wait_sequence: number
      }
      if (current.workspace_id !== input.workspaceId) throw new Error('task workspace does not match')
      assertCurrentUserInputWait({
        status: current.status, statusReason: current.status_reason, waitSequence: current.wait_sequence,
      }, input.waitSequence)

      const inserted = await db.from('agent_task_inputs').insert({
        workspace_id: input.workspaceId, task_id: input.taskId, actor_user_id: input.actorUserId,
        client_request_id: input.clientRequestId, wait_sequence: input.waitSequence, content: input.content,
      }).select().single()
      if (!inserted.error) return assertResult(inserted) as Record<string, unknown>
      if (inserted.error.code !== '23505') throw new Error(inserted.error.message)
      const existing = await db.from('agent_task_inputs').select('*').eq('task_id', input.taskId)
        .eq('wait_sequence', input.waitSequence).eq('client_request_id', input.clientRequestId).single()
      return assertResult(existing) as Record<string, unknown>
    },

    async recordApprovalResumeAttempt(
      approvalId: string,
      input: Readonly<{ resumeAttempts: number; lastResumeError?: string; hookResumedAt?: string }>,
    ): Promise<Record<string, unknown>> {
      if (!Number.isInteger(input.resumeAttempts) || input.resumeAttempts < 0) {
        throw new Error('resumeAttempts is invalid')
      }
      const row = await (await service()).from('agent_approval_requests').update({
        resume_attempts: input.resumeAttempts,
        last_resume_error: input.lastResumeError ?? null,
        hook_resumed_at: input.hookResumedAt ?? null,
      }).eq('id', approvalId).select().single()
      return assertResult(row) as Record<string, unknown>
    },

    async recordInputResumeAttempt(
      inputId: string,
      input: Readonly<{ resumeAttempts: number; lastResumeError?: string; hookResumedAt?: string }>,
    ): Promise<Record<string, unknown>> {
      if (!Number.isInteger(input.resumeAttempts) || input.resumeAttempts < 0) {
        throw new Error('resumeAttempts is invalid')
      }
      const row = await (await service()).from('agent_task_inputs').update({
        resume_attempts: input.resumeAttempts,
        last_resume_error: input.lastResumeError ?? null,
        hook_resumed_at: input.hookResumedAt ?? null,
      }).eq('id', inputId).select().single()
      return assertResult(row) as Record<string, unknown>
    },
  }
}
