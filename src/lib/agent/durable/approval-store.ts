import { createServiceClient } from '@/lib/supabase/service'
import { z } from 'zod'

import {
  clarifyingAnswerSetSchema,
  clarifyingQuestionSetSchema,
  type ClarifyingAnswer,
  type ClarifyingQuestion,
} from '@/lib/agent/clarifying-questions'

export type AgentApprovalStoreClient = Pick<
  Awaited<ReturnType<typeof createServiceClient>>,
  'from' | 'rpc'
>

type StoreResult<T> = { data: T | null; error: { code?: string; message: string } | null }

/**
 * Postgres / PostgREST retry only serialization_failure (40001) and
 * deadlock_detected (40P01). Application wait conflicts must not use those.
 */
export function isRetryablePostgresSqlstate(code: string | undefined | null): boolean {
  return code === '40001' || code === '40P01'
}

export function isTaskInputWaitConflict(error: { message: string }): boolean {
  return error.message.includes('already been consumed')
    || error.message.includes('wait sequence is stale')
}

/** Same-request replay is success in SQL. Consumed / stale waits are terminal. */
export function isRetryableTaskInputFailure(error: { code?: string; message: string }): boolean {
  if (isTaskInputWaitConflict(error)) return false
  return isRetryablePostgresSqlstate(error.code)
}

export class TaskInputConflictError extends Error {
  readonly retryable = false as const

  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message)
    this.name = 'TaskInputConflictError'
  }
}

function assertResult<T>(result: StoreResult<T>, operation: string): T {
  if (result.error) throw new Error(`${operation}: ${result.error.message}`)
  if (result.data === null) throw new Error(`${operation}: no row returned`)
  return result.data
}

function assertTaskInputResult(result: StoreResult<Record<string, unknown>>): Record<string, unknown> {
  if (result.error) {
    if (isTaskInputWaitConflict(result.error)) {
      throw new TaskInputConflictError(
        `record task input: ${result.error.message}`,
        result.error.code ?? '22023',
      )
    }
    throw new Error(`record task input: ${result.error.message}`)
  }
  if (result.data === null) throw new Error('record task input: no row returned')
  return result.data
}

const resourceVersionValueSchema = z.union([
  z.string().trim().min(1).max(500),
  z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
])

const resourceVersionsSchema = z.record(
  z.string().min(1).max(100).regex(/^[A-Za-z0-9._:-]+$/),
  resourceVersionValueSchema,
).superRefine((value, context) => {
  if (Object.keys(value).length > 50) {
    context.addIssue({ code: 'custom', message: 'resourceVersions has too many entries' })
  }
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > 8 * 1024) {
    context.addIssue({ code: 'custom', message: 'resourceVersions is too large' })
  }
})

const createApprovalSchema = z.strictObject({
  workspaceId: z.string().uuid(),
  taskId: z.string().uuid(),
  toolCallId: z.string().min(1).max(256)
    .refine((value) => value.trim().length > 0, 'toolCallId must not be blank'),
  actionType: z.string().trim().min(1).max(100),
  safeSummary: z.string().trim().min(1).max(1000),
  actionHash: z.string().trim().min(1).max(200),
  requestedBy: z.string().uuid(),
  expiresAt: z.string().datetime({ offset: true }),
  resourceVersions: resourceVersionsSchema.optional(),
  platform: z.string().trim().min(1).max(100).optional(),
  accountId: z.string().trim().min(1).max(500).optional(),
  quotedMaxCredits: z.number().int().min(0).max(1_000_000).optional(),
})

const decideApprovalSchema = z.strictObject({
  approvalId: z.string().uuid(),
  workspaceId: z.string().uuid(),
  taskId: z.string().uuid(),
  toolCallId: z.string().min(1).max(256)
    .refine((value) => value.trim().length > 0, 'toolCallId must not be blank'),
  decidedBy: z.string().uuid(),
  decision: z.enum(['approved', 'rejected']),
  actionHash: z.string().trim().min(1).max(200),
  comment: z.string().trim().max(1000).optional(),
})

/**
 * The answer side of a `user_input` wait.
 *
 * `message` is what the pre-ENG-478 bare textarea posts and stays REQUIRED — it is what the model
 * reads, and every path must produce one. ENG-478 adds `answers`: the structured record of which
 * option was clicked on each question, carried alongside the prose so D9 can measure whether the
 * offered options were worth offering. A widened union here would have let a clarifying answer land
 * with no `message`, and the model would have woken to nothing.
 */
const recordTaskInputSchema = z.strictObject({
  workspaceId: z.string().uuid(),
  taskId: z.string().uuid(),
  actorUserId: z.string().uuid(),
  clientRequestId: z.string().uuid(),
  waitSequence: z.number().int().min(1).max(1000),
  content: z.strictObject({
    message: z.string().trim().min(1).max(10_000),
    answers: clarifyingAnswerSetSchema.optional(),
  }),
})

const createQuestionSetSchema = z.strictObject({
  workspaceId: z.string().uuid(),
  taskId: z.string().uuid(),
  waitSequence: z.number().int().min(1).max(1000),
  toolCallId: z.string().min(1).max(256)
    .refine((value) => value.trim().length > 0, 'toolCallId must not be blank'),
  questions: clarifyingQuestionSetSchema,
  requestedBy: z.string().uuid(),
  expiresAt: z.string().datetime({ offset: true }),
})

const resumeAttemptSchema = z.strictObject({
  succeeded: z.boolean(),
  lastResumeError: z.string().trim().min(1).max(1000).optional(),
})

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
  content: Readonly<{ message: string; answers?: readonly ClarifyingAnswer[] }>
}>

export type CreateQuestionSetInput = Readonly<{
  workspaceId: string
  taskId: string
  waitSequence: number
  toolCallId: string
  questions: readonly ClarifyingQuestion[]
  requestedBy: string
  expiresAt: string
}>

export type DecideApprovalInput = Readonly<{
  approvalId: string
  workspaceId: string
  taskId: string
  toolCallId: string
  decidedBy: string
  decision: 'approved' | 'rejected'
  actionHash: string
  comment?: string
}>

export type RecordResumeAttemptInput = Readonly<{
  succeeded: boolean
  lastResumeError?: string
}>

export function createApprovalStore(client?: AgentApprovalStoreClient) {
  async function service(): Promise<AgentApprovalStoreClient> {
    return client ?? createServiceClient()
  }

  return {
    async createApproval(input: CreateApprovalInput): Promise<Record<string, unknown>> {
      const parsed = createApprovalSchema.parse(input)
      const db = await service()
      const row = await db.from('agent_approval_requests').insert({
        workspace_id: parsed.workspaceId,
        task_id: parsed.taskId,
        tool_call_id: parsed.toolCallId,
        action_type: parsed.actionType,
        safe_summary: parsed.safeSummary,
        action_hash: parsed.actionHash,
        requested_by: parsed.requestedBy,
        expires_at: parsed.expiresAt,
        resource_versions: parsed.resourceVersions ?? {},
        platform: parsed.platform ?? null,
        account_id: parsed.accountId ?? null,
        quoted_max_credits: parsed.quotedMaxCredits ?? 0,
      }).select().single()
      if (!row.error) return assertResult(row, 'create approval') as Record<string, unknown>
      if (row.error.code !== '23505') throw new Error(`create approval: ${row.error.message}`)

      const existingResult = await db.from('agent_approval_requests').select('*')
        .eq('task_id', parsed.taskId).eq('tool_call_id', parsed.toolCallId).single()
      const existing = assertResult(existingResult, 'replay approval') as Record<string, unknown>
      if (existing.workspace_id !== parsed.workspaceId
        || existing.action_type !== parsed.actionType
        || existing.action_hash !== parsed.actionHash
        || existing.requested_by !== parsed.requestedBy) {
        throw new Error('replay approval: identity does not match committed approval')
      }
      return existing
    },

    async decideApproval(input: DecideApprovalInput): Promise<Record<string, unknown>> {
      const parsed = decideApprovalSchema.parse(input)
      const result = await (await service()).rpc('decide_agent_approval', {
        p_approval_id: parsed.approvalId,
        p_workspace_id: parsed.workspaceId,
        p_task_id: parsed.taskId,
        p_tool_call_id: parsed.toolCallId,
        p_decided_by: parsed.decidedBy,
        p_decision: parsed.decision,
        p_action_hash: parsed.actionHash,
        p_comment: parsed.comment ?? null,
      }) as StoreResult<Record<string, unknown>>
      return assertResult(result, 'decide approval')
    },

    async recordTaskInput(input: RecordTaskInput): Promise<Record<string, unknown>> {
      const parsed = recordTaskInputSchema.parse(input)
      const result = await (await service()).rpc('record_agent_task_input', {
        p_workspace_id: parsed.workspaceId,
        p_task_id: parsed.taskId,
        p_actor_user_id: parsed.actorUserId,
        p_client_request_id: parsed.clientRequestId,
        p_wait_sequence: parsed.waitSequence,
        p_content: parsed.content,
      }) as StoreResult<Record<string, unknown>>
      return assertTaskInputResult(result)
    },

    /**
     * Write the question set for one `user_input` wait.
     *
     * Idempotent on `(task_id, tool_call_id)` the same way `createApproval` is, because the durable
     * runtime replays steps: a retried step must find its own committed row, not collide with it.
     * The identity re-check is what stops a replay silently adopting a DIFFERENT set of questions
     * than the one the operator is already looking at.
     */
    async createQuestionSet(input: CreateQuestionSetInput): Promise<Record<string, unknown>> {
      const parsed = createQuestionSetSchema.parse(input)
      const db = await service()
      const row = await db.from('agent_task_questions').insert({
        workspace_id: parsed.workspaceId,
        task_id: parsed.taskId,
        wait_sequence: parsed.waitSequence,
        tool_call_id: parsed.toolCallId,
        questions: parsed.questions,
        requested_by: parsed.requestedBy,
        expires_at: parsed.expiresAt,
      }).select().single()
      if (!row.error) return assertResult(row, 'create question set') as Record<string, unknown>
      if (row.error.code !== '23505') throw new Error(`create question set: ${row.error.message}`)

      // TWO unique keys here, unlike `agent_approval_requests`: `(task_id, tool_call_id)` AND
      // `(task_id, wait_sequence)`. A replay where `beginWait` returns the same sequence but the
      // model re-emits the call under a fresh `tool_call_id` collides on the SECOND key, so a
      // lookup by tool_call_id alone finds nothing and throws PGRST116 dressed up as a replay
      // failure. Look up by wait_sequence, which is the key the durable wait is actually keyed on.
      const existingResult = await db.from('agent_task_questions').select('*')
        .eq('task_id', parsed.taskId).eq('wait_sequence', parsed.waitSequence).maybeSingle()
      if (existingResult.error) {
        throw new Error(`replay question set: ${existingResult.error.message}`)
      }
      const existing = existingResult.data as Record<string, unknown> | null
      if (!existing) throw new Error('replay question set: conflicting row not found')
      if (existing.workspace_id !== parsed.workspaceId
        || existing.requested_by !== parsed.requestedBy
        || JSON.stringify(existing.questions) !== JSON.stringify(parsed.questions)) {
        throw new Error('replay question set: identity does not match committed questions')
      }
      return existing
    },

    async loadQuestionSet(
      taskId: string,
      waitSequence: number,
    ): Promise<Record<string, unknown> | null> {
      const id = z.string().uuid().parse(taskId)
      const sequence = z.number().int().min(1).max(1000).parse(waitSequence)
      const result = await (await service()).from('agent_task_questions').select('*')
        .eq('task_id', id).eq('wait_sequence', sequence).maybeSingle()
      if (result.error) throw new Error(`load question set: ${result.error.message}`)
      return (result.data ?? null) as Record<string, unknown> | null
    },

    /** Returns null when the wait had no question set — the bare-textarea path is not an error. */
    async closeQuestionSet(
      taskId: string,
      waitSequence: number,
      status: 'answered' | 'expired',
    ): Promise<Record<string, unknown> | null> {
      const id = z.string().uuid().parse(taskId)
      const sequence = z.number().int().min(1).max(1000).parse(waitSequence)
      const result = await (await service()).rpc('close_agent_task_question_set', {
        p_task_id: id,
        p_wait_sequence: sequence,
        p_status: status,
      }) as StoreResult<Record<string, unknown>>
      if (result.error) throw new Error(`close question set: ${result.error.message}`)
      return result.data
    },

    async recordApprovalResumeAttempt(
      approvalId: string,
      input: RecordResumeAttemptInput,
    ): Promise<Record<string, unknown>> {
      const id = z.string().uuid().parse(approvalId)
      const parsed = resumeAttemptSchema.parse(input)
      const result = await (await service()).rpc('record_agent_approval_resume_attempt', {
        p_approval_id: id,
        p_succeeded: parsed.succeeded,
        p_last_resume_error: parsed.lastResumeError ?? null,
      }) as StoreResult<Record<string, unknown>>
      return assertResult(result, 'record approval resume attempt')
    },

    async recordInputResumeAttempt(
      inputId: string,
      input: RecordResumeAttemptInput,
    ): Promise<Record<string, unknown>> {
      const id = z.string().uuid().parse(inputId)
      const parsed = resumeAttemptSchema.parse(input)
      const result = await (await service()).rpc('record_agent_input_resume_attempt', {
        p_input_id: id,
        p_succeeded: parsed.succeeded,
        p_last_resume_error: parsed.lastResumeError ?? null,
      }) as StoreResult<Record<string, unknown>>
      return assertResult(result, 'record input resume attempt')
    },
  }
}
