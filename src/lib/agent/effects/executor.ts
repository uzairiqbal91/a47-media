import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

import {
  canonicalizeEffectArgs,
  hashEffectArgs,
} from '@/lib/agent/durable/canonical-effect-args'
import type {
  AgentEffectLedger,
  AgentEffectState,
  ClaimedAgentEffect,
  ClaimedAgentEffectOperation,
  EffectOperationCommandClaimResult,
} from '@/lib/agent/durable/effect-ledger'
import { EffectAlreadyClaimedError } from '@/lib/agent/durable/effect-ledger'
import { PostgresEffectLedger } from '@/lib/agent/durable/postgres-effect-ledger'
import { projectSafeEffectResult } from '@/lib/agent/durable/safe-effect-result'
import { contentOutputIdFromValue, withSavedOutputMarker } from '@/lib/agent/pipeline-failure-notice'
import { assertTaskNotCancelling } from '@/lib/agent/durable/cancellation'
import { RENDER_CAROUSEL_LEASE_SECONDS } from '@/lib/agent/effects/render-carousel-lease'
import { isCarouselRenderedModality } from '@/lib/content/format-intent'
import {
  getAgentToolRegistration,
  type AgentToolName,
} from '@/lib/agent/tool-registry'
import {
  assertToolEnabled as assertWorkspaceToolEnabled,
  ToolNotEnabledError,
  ToolPolicyReadError,
} from '@/lib/agent/tool-policy'
import { withCostAttribution } from '@/lib/ai/cost-attribution-context'
import { createServiceClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  type WorkspaceActorResult,
} from '@/lib/workspace/resolve-workspace-actor'

import {
  AGENT_EFFECT_PROTOCOL_VERSION,
  agentEffectCommandSchema,
  type AgentEffectCommand,
  type AgentEffectSuccessResponse,
} from './command-contracts'
import { reportStrippedCheckpointKeys } from './report-stripped-checkpoint-keys'
import { WATCH_VIDEO_LEASE_SECONDS } from '../watch-video-limits'

export type AgentEffectExecutorErrorCode =
  | 'INVALID_COMMAND'
  | 'TASK_NOT_FOUND'
  | 'TASK_NOT_EXECUTABLE'
  | 'ACTOR_NOT_AUTHORIZED'
  | 'TOOL_DISABLED'
  | 'POLICY_UNAVAILABLE'
  | 'TOOL_VERSION_UNSUPPORTED'
  | 'TOOL_NOT_EXECUTOR_EFFECT'
  | 'OPERATION_UNSUPPORTED'
  | 'INVALID_TOOL_ARGUMENTS'
  | 'APPROVAL_REQUIRED'
  | 'APPROVAL_STALE'
  | 'APPROVAL_ACTION_UNAVAILABLE'
  | 'SPEND_LIMIT_EXCEEDED'
  | 'DETERMINISM_VIOLATION'
  | 'EFFECT_TERMINAL'
  | 'EFFECT_BUSY'
  | 'HANDLER_NOT_IMPLEMENTED'
  | 'INVALID_HANDLER_RESULT'
  | 'EFFECT_RECONCILIATION_REQUIRED'
  | 'DATABASE_UNAVAILABLE'
  | 'LEDGER_UNAVAILABLE'
  | 'EXECUTION_FAILED'

const ERROR_MESSAGES: Record<AgentEffectExecutorErrorCode, string> = {
  INVALID_COMMAND: 'The effect command is invalid.',
  TASK_NOT_FOUND: 'The agent task was not found.',
  TASK_NOT_EXECUTABLE: 'The agent task cannot execute effects.',
  ACTOR_NOT_AUTHORIZED: 'The task actor is not authorized for this workspace.',
  TOOL_DISABLED: 'The tool is not enabled for this workspace.',
  POLICY_UNAVAILABLE: 'The workspace tool policy is unavailable.',
  TOOL_VERSION_UNSUPPORTED: 'The tool version is not supported.',
  TOOL_NOT_EXECUTOR_EFFECT: 'This tool does not execute in the effect executor.',
  OPERATION_UNSUPPORTED: 'The effect operation is not registered.',
  INVALID_TOOL_ARGUMENTS: 'The tool arguments are invalid.',
  APPROVAL_REQUIRED: 'A current approval is required for this effect.',
  APPROVAL_STALE: 'The effect approval is stale or does not match this action.',
  APPROVAL_ACTION_UNAVAILABLE: 'The current approval action cannot be resolved.',
  SPEND_LIMIT_EXCEEDED: 'The effect exceeds its registered credit limit.',
  DETERMINISM_VIOLATION: 'The effect identity conflicts with a committed command.',
  EFFECT_TERMINAL: 'The effect is already terminal.',
  EFFECT_BUSY: 'The effect is already being executed.',
  HANDLER_NOT_IMPLEMENTED: 'The effect handler is not available.',
  INVALID_HANDLER_RESULT: 'The effect handler returned an invalid result.',
  EFFECT_RECONCILIATION_REQUIRED: 'The effect outcome could not be reconciled with durable state.',
  DATABASE_UNAVAILABLE: 'The effect database is unavailable.',
  LEDGER_UNAVAILABLE: 'The effect ledger is unavailable.',
  EXECUTION_FAILED: 'The effect could not be executed.',
}

export class AgentEffectExecutorError extends Error {
  constructor(
    readonly code: AgentEffectExecutorErrorCode,
    readonly status: number,
    readonly errorId?: string,
    detailMessage?: string,
  ) {
    const detail = detailMessage?.trim()
    super(detail && detail.length > 0 ? detail : ERROR_MESSAGES[code])
    this.name = 'AgentEffectExecutorError'
  }
}

function reconciliationRequired(result?: unknown): AgentEffectExecutorError {
  return new AgentEffectExecutorError(
    'EFFECT_RECONCILIATION_REQUIRED',
    503,
    undefined,
    withSavedOutputMarker(
      ERROR_MESSAGES.EFFECT_RECONCILIATION_REQUIRED,
      contentOutputIdFromValue(result),
    ),
  )
}

export type AgentEffectTask = Readonly<{
  executionProfile?: string
  id: string
  workspaceId: string
  actorUserId: string
  conversationId: string | null
  runtime: string | null
  status: string
  cancelRequestedAt: string | null
  forbiddenTools?: readonly string[]
  /**
   * ENG-573 — `agent_tasks.trigger_type` (`chat` | `automation` | `cron`; NOT NULL on prod). An
   * unattended turn runs under the workspace owner's user id, and a handler that keys anything per
   * operator must know the difference. Optional only for builders that never had it; the database
   * loader fills `chat`, the same default `task-store.ts` writes.
   */
  triggerType?: string
}>

export type AgentEffectApproval = Readonly<{
  id: string
  workspaceId: string
  taskId: string
  toolCallId: string
  requestedBy: string
  decidedBy: string | null
  status: string
  actionType: string
  actionHash: string
  resourceVersions: Record<string, unknown>
  platform: string | null
  accountId: string | null
  expiresAt: string
  decidedAt: string | null
  quotedMaxCredits: number
}>

export type AgentEffectHandlerContext = Readonly<{
  command: AgentEffectCommand
  task: AgentEffectTask
  workspaceId: string
  actorUserId: string
  operationKey: string
  canonicalArgsHash: string
  maxCredits: number
  privateArgAllowedFields: readonly string[]
  effect: Readonly<{
    id: string
    providerIdempotencyKey: string
  }>
  operation: Readonly<{
    id: string
    operationKey: string
    state: AgentEffectState
    externalId: string | null
    /**
     * ENG-616 — the handler's honest deadline (epoch ms): the end of this operation's claim lease.
     * Only the lease is the limit a handler must finish inside. In production the executor runs
     * in-process inside the workflow step, so no client abort applies. In the isolated-executor
     * topology the tool CLIENT aborts at `registration.timeoutMs` (300 s) and its step retries
     * land inside the lease as `EFFECT_BUSY`, so a lease longer than that cap is not picked up by
     * the turn that started it — see `RENDER_CAROUSEL_LEASE_SECONDS` for the one operation that
     * runs longer and what that costs there.
     */
    deadlineAt?: number
  }>
  effects: AgentEffectHandlerEffects
}>

const EFFECT_HANDLER_CLIENTS = new WeakMap<object, SupabaseClient>()

export function clientForAgentEffectHandler(
  context: AgentEffectHandlerContext,
): SupabaseClient {
  const client = EFFECT_HANDLER_CLIENTS.get(context)
  if (!client) throw new Error('Effect executor client is unavailable.')
  return client
}

export type AgentEffectHandlerEffects = Readonly<{
  beginSubmission: () => Promise<void>
  markSubmitted: (externalId: string) => Promise<void>
  markSucceeded: (checkpoint: unknown) => Promise<void>
  markFailed: (error: unknown) => Promise<void>
  markCancelled: (error?: unknown) => Promise<void>
  finalize: (result: unknown) => Promise<void>
  getPriorCheckpoint: (operationKey: string) => Promise<Record<string, unknown>>
}>

export type AgentEffectHandlerOutcome =
  | Readonly<{ state: 'succeeded'; result: unknown }>
  | Readonly<{ state: 'submitted' }>

export type AgentEffectHandler = (
  context: AgentEffectHandlerContext,
) => Promise<AgentEffectHandlerOutcome>

type ExecutorHandlers = Partial<Record<AgentToolName, AgentEffectHandler>>

export type ResolvedApprovalAction = Readonly<{
  actionType: string
  action: unknown
  resourceVersions: Record<string, unknown>
  platform: string | null
  accountId: string | null
  maxCredits: number
}>

export interface AgentEffectExecutorDependencies {
  client?: SupabaseClient
  loadTask?: (taskId: string) => Promise<AgentEffectTask | null>
  resolveActor?: (
    workspaceId: string,
    actorUserId: string,
    options: { requireOnboarded: true },
  ) => Promise<WorkspaceActorResult>
  assertToolEnabled?: (
    toolName: AgentToolName,
    workspaceId: string,
    client: SupabaseClient,
  ) => Promise<void>
  loadApproval?: (input: {
    workspaceId: string
    taskId: string
    toolCallId: string
  }) => Promise<AgentEffectApproval | null>
  resolveCurrentApprovalAction?: (input: {
    toolName: AgentToolName
    operationKey: string
    args: Record<string, unknown>
    task: AgentEffectTask
    client: SupabaseClient
  }) => Promise<ResolvedApprovalAction>
  ledger?: AgentEffectLedger
  handlers?: ExecutorHandlers
  claimOwner?: string
  now?: () => Date
}

async function loadTaskFromDatabase(
  client: SupabaseClient,
  taskId: string,
): Promise<AgentEffectTask | null> {
  const { data, error } = await client
    .from('agent_tasks')
    .select(
      'id, workspace_id, triggered_by, conversation_id, runtime, status, cancel_requested_at, input, execution_profile, trigger_type',
    )
    .eq('id', taskId)
    .single()
  if (error) {
    if ((error as { code?: string }).code === 'PGRST116') return null
    throw error
  }
  if (!data) return null
  return {
    id: data.id,
    executionProfile: data.execution_profile,
    workspaceId: data.workspace_id,
    actorUserId: data.triggered_by,
    conversationId: data.conversation_id,
    runtime: data.runtime,
    status: data.status,
    cancelRequestedAt: data.cancel_requested_at,
    triggerType: typeof data.trigger_type === 'string' ? data.trigger_type : 'chat',
    forbiddenTools: Array.isArray((data.input as { forbiddenTools?: unknown } | null)?.forbiddenTools)
      ? ((data.input as { forbiddenTools: unknown[] }).forbiddenTools)
          .filter((value): value is string => typeof value === 'string')
      : [],
  }
}

async function loadApprovalFromDatabase(
  client: SupabaseClient,
  input: { workspaceId: string; taskId: string; toolCallId: string },
): Promise<AgentEffectApproval | null> {
  const { data, error } = await client
    .from('agent_approval_requests')
    .select(
      'id, workspace_id, task_id, tool_call_id, requested_by, decided_by, status, action_type, action_hash, resource_versions, platform, account_id, expires_at, decided_at, quoted_max_credits',
    )
    .eq('workspace_id', input.workspaceId)
    .eq('task_id', input.taskId)
    .eq('tool_call_id', input.toolCallId)
    .maybeSingle()
  if (error) throw error
  if (!data) return null
  return {
    id: data.id,
    workspaceId: data.workspace_id,
    taskId: data.task_id,
    toolCallId: data.tool_call_id,
    requestedBy: data.requested_by,
    decidedBy: data.decided_by,
    status: data.status,
    actionType: data.action_type,
    actionHash: data.action_hash,
    resourceVersions: (
      data.resource_versions
      && typeof data.resource_versions === 'object'
      && !Array.isArray(data.resource_versions)
        ? data.resource_versions
        : {}
    ) as Record<string, unknown>,
    platform: data.platform,
    accountId: data.account_id,
    expiresAt: data.expires_at,
    decidedAt: data.decided_at,
    quotedMaxCredits: data.quoted_max_credits,
  }
}

function approvalRequired(
  approval: string,
  args: Record<string, unknown>,
): boolean {
  if (approval === 'never') return false
  if (approval === 'accept_partial') return args.action === 'accept_partial'
  return true
}

function stableClaimOwner(taskId: string, toolCallId: string): string {
  const toolCallHash = createHash('sha256').update(toolCallId).digest('hex').slice(0, 32)
  return `agent-effect-executor:${taskId}:${toolCallHash}`
}

function asExecutorError(
  error: unknown,
  fallback: AgentEffectExecutorError,
): AgentEffectExecutorError {
  if (error instanceof AgentEffectExecutorError) return error
  if (error instanceof Error) {
    const message = error.message.trim()
    if (message.length > 0) {
      return new AgentEffectExecutorError('EXECUTION_FAILED', 500, undefined, message)
    }
  }
  return fallback
}

function projectRegisteredValue(
  value: unknown,
  schema: { safeParse(value: unknown): { success: true; data: unknown } | { success: false } },
  render: (value: unknown) => unknown,
  options: {
    renderedSchema?: {
      safeParse(value: unknown): { success: true; data: unknown } | { success: false }
    }
    stripReport?: { toolName: string; operationKey: string }
  } = {},
): Record<string, unknown> {
  const parsed = schema.safeParse(value)
  if (!parsed.success) {
    throw new AgentEffectExecutorError('INVALID_HANDLER_RESULT', 500)
  }
  if (options.stripReport) {
    reportStrippedCheckpointKeys({
      value,
      parsed: parsed.data,
      toolName: options.stripReport.toolName,
      operationKey: options.stripReport.operationKey,
    })
  }
  const rendered = render(parsed.data)
  const renderedOutput = (options.renderedSchema ?? schema).safeParse(rendered)
  if (!renderedOutput.success) {
    throw new AgentEffectExecutorError('INVALID_HANDLER_RESULT', 500)
  }
  try {
    return projectSafeEffectResult(renderedOutput.data)
  } catch {
    throw new AgentEffectExecutorError('INVALID_HANDLER_RESULT', 500)
  }
}

const handlerSafeErrorSchema = z.object({
  code: z.string().min(1).max(200),
  message: z.string().min(1).max(8_000).optional(),
  errorId: z.string().uuid().optional(),
  retryable: z.boolean().optional(),
}).strict()

/**
 * Handlers commonly pass a raw `Error` into `markFailed`. Coerce that into the
 * durable safe-error shape so a provider/runtime failure can still settle the
 * ledger instead of leaving the effect stuck in `claimed` (ENG-191).
 */
export function coerceHandlerSafeError(value: unknown): {
  code: string
  message?: string
  errorId?: string
  retryable?: boolean
} {
  const parsed = handlerSafeErrorSchema.safeParse(value)
  if (parsed.success) return parsed.data
  if (value instanceof AgentEffectExecutorError) {
    return {
      code: value.code,
      message: value.message.slice(0, 8_000),
      ...(value.errorId ? { errorId: value.errorId } : {}),
      retryable: value.status === 429
        || value.status >= 500
        || value.code === 'EFFECT_BUSY',
    }
  }
  if (value instanceof Error) {
    const message = value.message.trim().slice(0, 8_000)
    return {
      code: 'EXECUTION_FAILED',
      ...(message.length > 0 ? { message } : {}),
    }
  }
  // A non-Error value carrying `code` was BUILT as a safe error and failed the strict schema, so the
  // handler violated the contract — refuse loudly rather than rewriting it as a generic failure. The
  // checks above run first on purpose: `AgentEffectExecutorError` also carries `code`, and coercing
  // real runtime failures is the ENG-191 fix this guard must not undo.
  if (
    typeof value === 'object'
    && value !== null
    && Object.prototype.hasOwnProperty.call(value, 'code')
  ) {
    throw new AgentEffectExecutorError('INVALID_HANDLER_RESULT', 500)
  }
  return {
    code: 'EXECUTION_FAILED',
    message: 'The effect could not be executed.',
  }
}

function projectHandlerSafeError(value: unknown): Record<string, unknown> {
  try {
    return projectSafeEffectResult(coerceHandlerSafeError(value))
  } catch {
    throw new AgentEffectExecutorError('INVALID_HANDLER_RESULT', 500)
  }
}

function renderPersistedSuccess(
  claim: Exclude<EffectOperationCommandClaimResult, { kind: 'determinism_violation' }>,
  input: {
    finalOperation: boolean
    checkpoint: {
      schema: { safeParse(value: unknown): { success: true; data: unknown } | { success: false } }
      renderSafeCheckpoint(value: unknown): Record<string, unknown>
    }
    safeOutputSchema: {
      safeParse(value: unknown): { success: true; data: unknown } | { success: false }
    }
  },
): Record<string, unknown> {
  if (claim.operation.state !== 'succeeded') {
    throw new AgentEffectExecutorError('EFFECT_RECONCILIATION_REQUIRED', 503)
  }
  if (input.finalOperation) {
    if (claim.effect.state !== 'succeeded') {
      throw new AgentEffectExecutorError('EFFECT_RECONCILIATION_REQUIRED', 503)
    }
    return projectRegisteredValue(
      claim.effect.safeResult,
      input.safeOutputSchema,
      (value) => value,
    )
  }
  if (claim.effect.state !== 'claimed') {
    throw new AgentEffectExecutorError('EFFECT_RECONCILIATION_REQUIRED', 503)
  }
  return projectRegisteredValue(
    claim.operation.safeResult,
    input.checkpoint.schema,
    input.checkpoint.renderSafeCheckpoint,
  )
}

/**
 * Exported as a test seam. The settle rules here mirror `transition_agent_effect_operation`, and every
 * handler suite mocks this object away, which is how a fenced operation that could never record its
 * success reached production (ENG-193). `__tests__/operation-settlement.test.ts` drives the real thing
 * against a ledger double that enforces the SQL guards.
 */
export function createHandlerEffects(input: {
  ledger: AgentEffectLedger
  effect: ClaimedAgentEffect
  operation: ClaimedAgentEffectOperation
  finalOperation: boolean
  projectCheckpoint(value: unknown): Record<string, unknown>
  projectFinal(value: unknown): Record<string, unknown>
  getPriorCheckpoint(operationKey: string): Promise<Record<string, unknown>>
  /**
   * ENG-923 — told when the handler settles this operation `failed` from `claimed` with no submission begun (the
   * ledger's definite failure, never `indeterminate` and never the retryable `pending`), with the
   * safe error it recorded, so the executor may settle the effect too. See the executor's catch.
   */
  onDefiniteFailure?(safeError: Record<string, unknown>): void
}): AgentEffectHandlerEffects {
  let operationState: AgentEffectState = input.operation.state
  let submissionStarted = input.operation.submissionStartedAt !== null
  let finalized = false

  function transitionInput() {
    return {
      effectId: input.effect.id,
      operationKey: input.operation.operationKey,
      expectedState: operationState,
      parentClaimToken: input.effect.claimToken,
      ...(operationState === 'claimed'
        ? { claimToken: input.operation.claimToken }
        : {}),
    }
  }

  return Object.freeze({
    async beginSubmission() {
      if (operationState !== 'claimed' || submissionStarted) {
        throw new AgentEffectExecutorError('INVALID_HANDLER_RESULT', 500)
      }
      await input.ledger.beginOperationSubmission({
        effectId: input.effect.id,
        operationKey: input.operation.operationKey,
        parentClaimToken: input.effect.claimToken,
        claimToken: input.operation.claimToken,
      })
      submissionStarted = true
    },
    async markSubmitted(externalId: string) {
      if (
        operationState !== 'claimed'
        || !submissionStarted
        || typeof externalId !== 'string'
        || externalId.trim().length === 0
      ) {
        throw new AgentEffectExecutorError('INVALID_HANDLER_RESULT', 500)
      }
      await input.ledger.completeOperation({
        ...transitionInput(),
        newState: 'submitted',
        externalId,
      })
      operationState = 'submitted'
    },
    async markSucceeded(checkpoint: unknown) {
      const safeResult = input.projectCheckpoint(checkpoint)
      if (
        !['claimed', 'submitted', 'indeterminate', 'cancel_requested'].includes(operationState)
      ) {
        throw new AgentEffectExecutorError('INVALID_HANDLER_RESULT', 500)
      }
      await input.ledger.completeOperation({
        ...transitionInput(),
        newState: 'succeeded',
        safeResult,
      })
      operationState = 'succeeded'
    },
    async markFailed(error: unknown) {
      const safeError = projectHandlerSafeError(error)
      if (
        !['claimed', 'submitted', 'indeterminate', 'cancel_requested'].includes(operationState)
      ) {
        throw new AgentEffectExecutorError('INVALID_HANDLER_RESULT', 500)
      }
      const retryableDatabaseRead = operationState === 'claimed'
        && !submissionStarted
        && safeError.code === 'DATABASE_UNAVAILABLE'
        && safeError.retryable === true
      const newState = operationState === 'claimed' && submissionStarted
        ? 'indeterminate'
        : retryableDatabaseRead
          ? 'pending'
          : 'failed'
      const fromClaimedNoSubmission = operationState === 'claimed' && !submissionStarted
      await input.ledger.completeOperation({
        ...transitionInput(),
        newState,
        safeError,
      })
      operationState = newState
      if (newState === 'failed' && fromClaimedNoSubmission) input.onDefiniteFailure?.(safeError)
    },
    async markCancelled(error?: unknown) {
      if (operationState !== 'cancel_requested') {
        throw new AgentEffectExecutorError('INVALID_HANDLER_RESULT', 500)
      }
      const safeError = error === undefined ? undefined : projectHandlerSafeError(error)
      await input.ledger.completeOperation({
        ...transitionInput(),
        newState: 'cancelled',
        ...(safeError ? { safeError } : {}),
      })
      operationState = 'cancelled'
    },
    async finalize(result: unknown) {
      const safeResult = input.projectFinal(result)
      if (!input.finalOperation || operationState !== 'succeeded' || finalized) {
        throw new AgentEffectExecutorError('INVALID_HANDLER_RESULT', 500)
      }
      await input.ledger.finalizeEffectCommand({
        effectId: input.effect.id,
        parentClaimToken: input.effect.claimToken,
        safeResult,
      })
      finalized = true
    },
    getPriorCheckpoint: input.getPriorCheckpoint,
  })
}

/** ENG-616 — see `AgentEffectHandlerContext.operation.deadlineAt`. */
function handlerDeadlineAt(leaseExpiresAt: string | null): number | undefined {
  if (!leaseExpiresAt) return undefined
  const at = Date.parse(leaseExpiresAt)
  return Number.isFinite(at) ? at : undefined
}

export async function executeAgentEffectCommand(
  input: unknown,
  dependencies: AgentEffectExecutorDependencies = {},
): Promise<AgentEffectSuccessResponse> {
  const parsedCommand = agentEffectCommandSchema.safeParse(input)
  if (!parsedCommand.success) {
    throw new AgentEffectExecutorError('INVALID_COMMAND', 400)
  }
  const command = parsedCommand.data
  const registration = getAgentToolRegistration(command.toolName)
  if (!registration) throw new AgentEffectExecutorError('INVALID_COMMAND', 400)
  const inputSchema = command.toolVersion === registration.version
    ? registration.inputSchema
    : registration.replayInputSchemas[command.toolVersion]
  if (!inputSchema) {
    throw new AgentEffectExecutorError('TOOL_VERSION_UNSUPPORTED', 409)
  }
  if (
    registration.executionClass !== 'external_effect'
    && registration.executionClass !== 'async_effect'
  ) {
    throw new AgentEffectExecutorError('TOOL_NOT_EXECUTOR_EFFECT', 400)
  }
  if (!registration.operationKeys.includes(command.operationKey)) {
    throw new AgentEffectExecutorError('OPERATION_UNSUPPORTED', 400)
  }
  const argsResult = inputSchema.safeParse(command.args)
  if (!argsResult.success || !argsResult.data || typeof argsResult.data !== 'object') {
    throw new AgentEffectExecutorError('INVALID_TOOL_ARGUMENTS', 400)
  }
  const args = argsResult.data as Record<string, unknown>
  const canonicalArgsHash = hashEffectArgs(args, command.toolVersion)
  const handler = dependencies.handlers?.[command.toolName]
  if (!handler) throw new AgentEffectExecutorError('HANDLER_NOT_IMPLEMENTED', 501)

  let client: SupabaseClient
  try {
    client = dependencies.client ?? await createServiceClient()
  } catch {
    throw new AgentEffectExecutorError('DATABASE_UNAVAILABLE', 503)
  }
  let task: AgentEffectTask | null
  try {
    task = dependencies.loadTask
      ? await dependencies.loadTask(command.taskId)
      : await loadTaskFromDatabase(client, command.taskId)
  } catch {
    throw new AgentEffectExecutorError('DATABASE_UNAVAILABLE', 503)
  }
  if (!task || task.id !== command.taskId || task.runtime !== 'workflow-agent-v1') {
    throw new AgentEffectExecutorError('TASK_NOT_FOUND', 404)
  }
  if (task.executionProfile === 'mission_control_preview') throw new AgentEffectExecutorError('TOOL_DISABLED', 403)
  try {
    assertTaskNotCancelling(task)
  } catch {
    throw new AgentEffectExecutorError('TASK_NOT_EXECUTABLE', 409)
  }
  if (task.status !== 'running') {
    throw new AgentEffectExecutorError('TASK_NOT_EXECUTABLE', 409)
  }
  if (task.forbiddenTools?.includes(command.toolName)) {
    throw new AgentEffectExecutorError('TOOL_DISABLED', 403)
  }

  let authorization: WorkspaceActorResult
  try {
    authorization = dependencies.resolveActor
      ? await dependencies.resolveActor(task.workspaceId, task.actorUserId, {
          requireOnboarded: true,
        })
      : await resolveWorkspaceActor(
          task.workspaceId,
          task.actorUserId,
          client,
          { requireOnboarded: true },
        )
  } catch {
    throw new AgentEffectExecutorError('DATABASE_UNAVAILABLE', 503)
  }
  if (!authorization.ok) {
    throw new AgentEffectExecutorError(
      authorization.reason === 'infra_error'
        ? 'DATABASE_UNAVAILABLE'
        : 'ACTOR_NOT_AUTHORIZED',
      authorization.reason === 'infra_error' ? 503 : 403,
    )
  }

  try {
    await (dependencies.assertToolEnabled ?? assertWorkspaceToolEnabled)(
      command.toolName,
      task.workspaceId,
      authorization.client,
    )
  } catch (error) {
    if (error instanceof ToolNotEnabledError) {
      throw new AgentEffectExecutorError('TOOL_DISABLED', 403)
    }
    if (error instanceof ToolPolicyReadError) {
      throw new AgentEffectExecutorError('POLICY_UNAVAILABLE', 503)
    }
    throw new AgentEffectExecutorError('POLICY_UNAVAILABLE', 503)
  }

  let maximumCredits = registration.maxCredits
  if (!Number.isSafeInteger(maximumCredits) || maximumCredits < 0) {
    throw new AgentEffectExecutorError('SPEND_LIMIT_EXCEEDED', 409)
  }
  if (approvalRequired(registration.approval, args)) {
    let approval: AgentEffectApproval | null
    try {
      approval = dependencies.loadApproval
        ? await dependencies.loadApproval({
            workspaceId: task.workspaceId,
            taskId: task.id,
            toolCallId: command.toolCallId,
          })
        : await loadApprovalFromDatabase(client, {
            workspaceId: task.workspaceId,
            taskId: task.id,
            toolCallId: command.toolCallId,
          })
    } catch {
      throw new AgentEffectExecutorError('DATABASE_UNAVAILABLE', 503)
    }
    if (!approval) throw new AgentEffectExecutorError('APPROVAL_REQUIRED', 409)
    if (!dependencies.resolveCurrentApprovalAction) {
      throw new AgentEffectExecutorError('APPROVAL_ACTION_UNAVAILABLE', 503)
    }
    let currentAction: ResolvedApprovalAction
    try {
      currentAction = await dependencies.resolveCurrentApprovalAction({
        toolName: command.toolName,
        operationKey: command.operationKey,
        args,
        task,
        client: authorization.client,
      })
    } catch {
      throw new AgentEffectExecutorError('APPROVAL_ACTION_UNAVAILABLE', 503)
    }
    const actionHash = hashEffectArgs(currentAction.action, command.toolVersion)
    const now = (dependencies.now ?? (() => new Date()))().getTime()
    const expiresAt = Date.parse(approval.expiresAt)
    if (
      approval.workspaceId !== task.workspaceId
      || approval.taskId !== task.id
      || approval.toolCallId !== command.toolCallId
      || approval.requestedBy !== task.actorUserId
      || !approval.decidedBy
      || approval.decidedBy === approval.requestedBy
      || approval.decidedBy === task.actorUserId
      || approval.status !== 'approved'
      || !approval.decidedAt
      || approval.actionType !== currentAction.actionType
      || approval.actionHash !== actionHash
      || canonicalizeEffectArgs(approval.resourceVersions, 1)
        !== canonicalizeEffectArgs(currentAction.resourceVersions, 1)
      || approval.platform !== currentAction.platform
      || approval.accountId !== currentAction.accountId
      || approval.quotedMaxCredits !== currentAction.maxCredits
      || !Number.isFinite(expiresAt)
      || expiresAt <= now
    ) {
      throw new AgentEffectExecutorError('APPROVAL_STALE', 409)
    }
    if (
      !Number.isSafeInteger(approval.quotedMaxCredits)
      || approval.quotedMaxCredits < 0
      || approval.quotedMaxCredits > registration.maxCredits
      || !Number.isSafeInteger(currentAction.maxCredits)
      || currentAction.maxCredits < 0
    ) {
      throw new AgentEffectExecutorError('SPEND_LIMIT_EXCEEDED', 409)
    }
    maximumCredits = approval.quotedMaxCredits
  }

  const effectLedger = dependencies.ledger ?? new PostgresEffectLedger(client)
  const operationIndex = registration.operationKeys.indexOf(command.operationKey)
  const finalOperation = operationIndex === registration.operationKeys.length - 1
  const checkpoint = registration.operationCheckpoints[command.operationKey]
  if (!checkpoint) {
    throw new AgentEffectExecutorError('OPERATION_UNSUPPORTED', 400)
  }
  const owner = dependencies.claimOwner
    ?? stableClaimOwner(task.id, command.toolCallId)
  const claimInput = {
    taskId: task.id,
    toolCallId: command.toolCallId,
    toolName: command.toolName,
    toolVersion: command.toolVersion,
    args,
    claimOwner: owner,
    quotedCredits: maximumCredits,
    operationKey: command.operationKey,
    operationPlan: registration.operationKeys,
    priorOperationKeys: registration.operationKeys.slice(0, operationIndex),
    // A carousel render is two image stages sized against this lease through the operation's
    // deadline; the number, what it buys and what it costs are on the constant (ENG-729). A lease
    // that expired mid-render let the step be re-claimed and the paid render run twice, so the
    // wider lease is strictly this one carousel operation: the default is right for the rest.
    ...(command.toolName === 'generate_full_pipeline'
      && command.operationKey === 'render-carousel'
      && isCarouselRenderedModality(typeof args.modality === 'string' ? args.modality : undefined)
      ? { leaseSeconds: RENDER_CAROUSEL_LEASE_SECONDS }
      : {}),
    // ENG-917 — the operator's artwork choice repaints carousel slides: a render, on the same lease
    // and for the same reason (an expired lease re-claims and pays for the repaint twice). Its
    // repaint is sized on this lease through the operation's deadline. A text-only choice writes
    // one record and keeps the default.
    ...(command.toolName === 'resolve_no_photo_slides' && args.choice === 'artwork'
      ? { leaseSeconds: RENDER_CAROUSEL_LEASE_SECONDS }
      : {}),
    // ENG-976 + ENG-453 — adding or redoing carousel slides paints them: the same render lease.
    ...(command.toolName === 'change_carousel_slides' ? { leaseSeconds: RENDER_CAROUSEL_LEASE_SECONDS } : {}),
    // ENG-83 — the same shape, for the same reason. `watch_video` used to be one Gemini call on a
    // YouTube URL and fitted the default 120-second lease comfortably. It now runs an Apify actor,
    // downloads the bytes and may shrink them with ffmpeg BEFORE that call. A lease that expires
    // mid-watch lets the step be re-claimed and the whole paid sequence run a second time, while
    // the first invocation is still holding the charge it can no longer refund. Nothing outside
    // this line is sized on it — a watch leaves no row a reaper fences. ENG-1927: the watch itself
    // now runs on one clock sized under this lease (`watch-deadline.ts`, pinned by a test).
    ...(command.toolName === 'watch_video' ? { leaseSeconds: WATCH_VIDEO_LEASE_SECONDS } : {}),
    // ENG-1936 — the same reason: up to 300 s of sections, so the default 120 s lease would expire
    // and the step be claimed again and paid twice.
    ...(command.toolName === 'find_video_stills' ? { leaseSeconds: 330 } : {}),
  }
  let claim
  try {
    claim = await effectLedger.claimEffectOperationCommand(claimInput)
  } catch (error) {
    if (error instanceof EffectAlreadyClaimedError) {
      throw new AgentEffectExecutorError('EFFECT_BUSY', 409)
    }
    throw new AgentEffectExecutorError('LEDGER_UNAVAILABLE', 503)
  }

  if (claim.kind === 'determinism_violation') {
    throw new AgentEffectExecutorError(
      'DETERMINISM_VIOLATION',
      409,
      claim.errorId,
    )
  }
  if (claim.kind === 'terminal_failure') {
    throw new AgentEffectExecutorError(
      'EFFECT_TERMINAL',
      409,
      claim.effect.errorId ?? undefined,
    )
  }
  if (claim.effect.canonicalArgsHash !== canonicalArgsHash) {
    throw new AgentEffectExecutorError('DETERMINISM_VIOLATION', 409)
  }
  if (claim.kind === 'observe_submitted') {
    if (
      !['submitted', 'cancel_requested'].includes(claim.operation.state)
      || !claim.operation.externalId
    ) {
      throw new AgentEffectExecutorError('EFFECT_RECONCILIATION_REQUIRED', 503)
    }
    return {
      version: AGENT_EFFECT_PROTOCOL_VERSION,
      ok: true,
      state: 'submitted',
      effectId: claim.effect.id,
      replayed: true,
    }
  }
  if (claim.kind === 'replay_succeeded') {
    return {
      version: AGENT_EFFECT_PROTOCOL_VERSION,
      ok: true,
      state: 'succeeded',
      effectId: claim.effect.id,
      replayed: true,
      result: renderPersistedSuccess(claim, {
        finalOperation,
        checkpoint,
        safeOutputSchema: registration.safeOutputSchema,
      }),
    }
  }

  let latestTask: AgentEffectTask | null
  try {
    latestTask = dependencies.loadTask
      ? await dependencies.loadTask(command.taskId)
      : await loadTaskFromDatabase(client, command.taskId)
  } catch {
    throw new AgentEffectExecutorError('DATABASE_UNAVAILABLE', 503)
  }
  if (!latestTask || latestTask.id !== task.id) {
    throw new AgentEffectExecutorError('TASK_NOT_FOUND', 404)
  }
  try {
    assertTaskNotCancelling(latestTask)
  } catch {
    throw new AgentEffectExecutorError('TASK_NOT_EXECUTABLE', 409)
  }
  if (latestTask.status !== 'running') {
    throw new AgentEffectExecutorError('TASK_NOT_EXECUTABLE', 409)
  }

  let outcome: AgentEffectHandlerOutcome
  const projectCheckpoint = (value: unknown) => projectRegisteredValue(
    value,
    checkpoint.schema,
    checkpoint.renderSafeCheckpoint,
    {
      stripReport: {
        toolName: command.toolName,
        operationKey: command.operationKey,
      },
    },
  )
  const projectFinal = (value: unknown) => projectRegisteredValue(
    value,
    registration.outputSchema,
    registration.renderSafeResult,
    { renderedSchema: registration.safeOutputSchema },
  )
  // ENG-923 — a definite failure the handler recorded on this operation, to settle on the effect too.
  const definite: { failure: Record<string, unknown> | null } = { failure: null }
  const effects = createHandlerEffects({
    ledger: effectLedger,
    effect: claim.effect,
    operation: claim.operation,
    finalOperation,
    projectCheckpoint,
    projectFinal,
    onDefiniteFailure(safeError) {
      definite.failure = safeError
    },
    async getPriorCheckpoint(operationKey: string) {
      const priorIndex = registration.operationKeys.indexOf(operationKey)
      if (priorIndex < 0 || priorIndex >= operationIndex) {
        throw new AgentEffectExecutorError('INVALID_HANDLER_RESULT', 500)
      }
      const priorCheckpoint = registration.operationCheckpoints[operationKey]
      if (!priorCheckpoint) {
        throw new AgentEffectExecutorError('INVALID_HANDLER_RESULT', 500)
      }
      let priorClaim
      try {
        priorClaim = await effectLedger.claimEffectOperationCommand({
          ...claimInput,
          operationKey,
          priorOperationKeys: registration.operationKeys.slice(0, priorIndex),
        })
      } catch {
        throw new AgentEffectExecutorError('EFFECT_RECONCILIATION_REQUIRED', 503)
      }
      if (
        priorClaim.kind !== 'replay_succeeded'
        || priorClaim.effect.id !== claim.effect.id
        || priorClaim.effect.canonicalArgsHash !== canonicalArgsHash
        || priorClaim.operation.operationKey !== operationKey
      ) {
        throw new AgentEffectExecutorError('EFFECT_RECONCILIATION_REQUIRED', 503)
      }
      return renderPersistedSuccess(priorClaim, {
        finalOperation: false,
        checkpoint: priorCheckpoint,
        safeOutputSchema: registration.safeOutputSchema,
      })
    },
  })
  try {
    const handlerContext: AgentEffectHandlerContext = {
      command: { ...command, args },
      task,
      workspaceId: task.workspaceId,
      actorUserId: task.actorUserId,
      operationKey: command.operationKey,
      canonicalArgsHash,
      maxCredits: maximumCredits,
      privateArgAllowedFields: registration.privateArgAllowedFields,
      effect: Object.freeze({
        id: claim.effect.id,
        providerIdempotencyKey: claim.effect.providerIdempotencyKey,
      }),
      operation: Object.freeze({
        id: claim.operation.id,
        operationKey: claim.operation.operationKey,
        state: claim.operation.state,
        externalId: claim.operation.externalId,
        deadlineAt: handlerDeadlineAt(claim.operation.leaseExpiresAt),
      }),
      effects,
    }
    EFFECT_HANDLER_CLIENTS.set(handlerContext, client)
    // ENG-1609 — every vendor call the handler makes is recorded against this workspace, task and user
    // unless the call names its own (a piece's run scope adds its run inside).
    outcome = await withCostAttribution(
      { workspaceId: task.workspaceId, taskId: task.id, publisherId: task.actorUserId },
      () => handler(handlerContext),
    )
  } catch (error) {
    // ENG-923 (was ENG-917's precondition-refusal-only rule) — when the handler settled this
    // operation `failed` with no submission begun, and it is the effect's FIRST operation (so no
    // earlier one succeeded and no later one exists), every operation of the effect is now a definite
    // failure: settle the effect row `failed` with the same safe error instead of leaving it `claimed`
    // behind a `failed` operation. A `claimed` effect counts as pending work, so a stopped task with
    // one stayed `cancelling` forever (ENG-1019). Settling it changes no money: the transition never
    // refunds, and a replay already found the failed operation terminal. Untouched: an operation the
    // ledger recorded `indeterminate` (a submission had begun — its outcome is unknown and must
    // escalate) or `pending` (a retryable read), a throw WITHOUT `markFailed` (the operation stays
    // `claimed`: nothing here can tell whether the provider was reached), a later operation after an
    // earlier one succeeded (real work exists), and an effect whose own submission began (the SQL
    // refuses `failed` there too). Best effort: the failure the model reads is the thrown error.
    // A handler that reached a provider WITHOUT `beginSubmission` (research, TTS, a router call) and
    // then failed already recorded its operation `failed` before ENG-923; the effect only mirrors that
    // and moves no money. Post-contact work whose outcome can be unknown must call `beginSubmission`.
    if (definite.failure && operationIndex === 0 && claim.effect.submissionStartedAt === null) {
      try {
        await effectLedger.markEffectFailed({
          effectId: claim.effect.id,
          expectedState: 'claimed',
          claimOwner: owner,
          claimToken: claim.effect.claimToken,
          safeError: definite.failure,
        })
      } catch (settleError) {
        console.warn('[agent-effects] definite failure left the effect claimed', {
          effectId: claim.effect.id,
          error: settleError instanceof Error ? settleError.message : String(settleError),
        })
      }
    }
    throw asExecutorError(
      error,
      new AgentEffectExecutorError('EXECUTION_FAILED', 500),
    )
  }
  const succeededResult = outcome.state === 'succeeded' ? outcome.result : undefined
  let persisted
  try {
    persisted = await effectLedger.claimEffectOperationCommand(claimInput)
  } catch {
    throw reconciliationRequired(succeededResult)
  }
  if (
    persisted.kind === 'determinism_violation'
  ) {
    throw reconciliationRequired(succeededResult)
  }
  if (
    persisted.effect.canonicalArgsHash !== canonicalArgsHash
    || persisted.effect.id !== claim.effect.id
    || persisted.operation.id !== claim.operation.id
  ) {
    throw reconciliationRequired(succeededResult)
  }
  if (outcome.state === 'submitted') {
    if (
      persisted.kind !== 'observe_submitted'
      || !persisted.operation.externalId
    ) {
      throw reconciliationRequired()
    }
    return {
      version: AGENT_EFFECT_PROTOCOL_VERSION,
      ok: true,
      state: 'submitted',
      effectId: claim.effect.id,
      replayed: false,
    }
  }
  if (persisted.kind !== 'replay_succeeded') {
    throw reconciliationRequired(succeededResult)
  }
  return {
    version: AGENT_EFFECT_PROTOCOL_VERSION,
    ok: true,
    state: 'succeeded',
    effectId: claim.effect.id,
    replayed: false,
    result: renderPersistedSuccess(persisted, {
      finalOperation,
      checkpoint,
      safeOutputSchema: registration.safeOutputSchema,
    }),
  }
}
