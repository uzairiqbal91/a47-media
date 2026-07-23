import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  canonicalizeEffectArgs,
  hashEffectArgs,
} from '@/lib/agent/durable/canonical-effect-args'
import type {
  AgentEffectLedger,
  ClaimedAgentEffect,
  ClaimedAgentEffectOperation,
} from '@/lib/agent/durable/effect-ledger'
import { EffectAlreadyClaimedError } from '@/lib/agent/durable/effect-ledger'
import { PostgresEffectLedger } from '@/lib/agent/durable/postgres-effect-ledger'
import { projectSafeEffectResult } from '@/lib/agent/durable/safe-effect-result'
import {
  getAgentToolRegistration,
  type AgentToolName,
} from '@/lib/agent/tool-registry'
import {
  assertToolEnabled as assertWorkspaceToolEnabled,
  ToolNotEnabledError,
  ToolPolicyReadError,
} from '@/lib/agent/tool-policy'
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
  ) {
    super(ERROR_MESSAGES[code])
    this.name = 'AgentEffectExecutorError'
  }
}

export type AgentEffectTask = Readonly<{
  id: string
  workspaceId: string
  actorUserId: string
  conversationId: string | null
  runtime: string | null
  status: string
  cancelRequestedAt: string | null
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
  effect: ClaimedAgentEffect
  operation: ClaimedAgentEffectOperation
  ledger: AgentEffectLedger
  projectOperationResult: (value: unknown) => Record<string, unknown>
  projectFinalResult: (value: unknown) => Record<string, unknown>
  client: SupabaseClient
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
      'id, workspace_id, triggered_by, conversation_id, runtime, status, cancel_requested_at',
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
    workspaceId: data.workspace_id,
    actorUserId: data.triggered_by,
    conversationId: data.conversation_id,
    runtime: data.runtime,
    status: data.status,
    cancelRequestedAt: data.cancel_requested_at,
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
  return error instanceof AgentEffectExecutorError ? error : fallback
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
  if (registration.version !== command.toolVersion) {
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
  const argsResult = registration.inputSchema.safeParse(command.args)
  if (!argsResult.success || !argsResult.data || typeof argsResult.data !== 'object') {
    throw new AgentEffectExecutorError('INVALID_TOOL_ARGUMENTS', 400)
  }
  const args = argsResult.data as Record<string, unknown>
  const canonicalArgsHash = hashEffectArgs(args, registration.version)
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
  if (task.status !== 'running' || task.cancelRequestedAt !== null) {
    throw new AgentEffectExecutorError('TASK_NOT_EXECUTABLE', 409)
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
    const actionHash = hashEffectArgs(currentAction.action, registration.version)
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
  const owner = dependencies.claimOwner
    ?? stableClaimOwner(task.id, command.toolCallId)
  const claimInput = {
    taskId: task.id,
    toolCallId: command.toolCallId,
    toolName: command.toolName,
    toolVersion: registration.version,
    args,
    claimOwner: owner,
    quotedCredits: maximumCredits,
    operationKey: command.operationKey,
    operationPlan: registration.operationKeys,
    priorOperationKeys: registration.operationKeys.slice(0, operationIndex),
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
    if (
      claim.operation.state !== 'succeeded'
      || !['claimed', 'succeeded'].includes(claim.effect.state)
      || (
        claim.effect.state === 'succeeded'
        && operationIndex !== registration.operationKeys.length - 1
      )
    ) {
      throw new AgentEffectExecutorError('EFFECT_RECONCILIATION_REQUIRED', 503)
    }
    const output = registration.outputSchema.safeParse(
      claim.effect.state === 'succeeded'
        ? claim.effect.safeResult
        : claim.operation.safeResult,
    )
    if (!output.success) {
      throw new AgentEffectExecutorError('INVALID_HANDLER_RESULT', 500)
    }
    return {
      version: AGENT_EFFECT_PROTOCOL_VERSION,
      ok: true,
      state: 'succeeded',
      effectId: claim.effect.id,
      replayed: true,
      result: registration.renderSafeResult(output.data),
    }
  }

  let outcome: AgentEffectHandlerOutcome
  const projectFinalResult = (value: unknown): Record<string, unknown> => {
    const output = registration.outputSchema.safeParse(value)
    if (!output.success) {
      throw new AgentEffectExecutorError('INVALID_HANDLER_RESULT', 500)
    }
    projectSafeEffectResult(output.data)
    const rendered = registration.renderSafeResult(output.data)
    const renderedOutput = registration.outputSchema.safeParse(rendered)
    if (!renderedOutput.success) {
      throw new AgentEffectExecutorError('INVALID_HANDLER_RESULT', 500)
    }
    return projectSafeEffectResult(renderedOutput.data)
  }
  try {
    outcome = await handler({
      command: { ...command, args },
      task,
      workspaceId: task.workspaceId,
      actorUserId: task.actorUserId,
      operationKey: command.operationKey,
      canonicalArgsHash,
      maxCredits: maximumCredits,
      privateArgAllowedFields: registration.privateArgAllowedFields,
      effect: claim.effect,
      operation: claim.operation,
      ledger: effectLedger,
      projectOperationResult: projectSafeEffectResult,
      projectFinalResult,
      client: authorization.client,
    })
  } catch (error) {
    throw asExecutorError(
      error,
      new AgentEffectExecutorError('EXECUTION_FAILED', 500),
    )
  }
  let persisted
  try {
    persisted = await effectLedger.claimEffectOperationCommand(claimInput)
  } catch {
    throw new AgentEffectExecutorError('EFFECT_RECONCILIATION_REQUIRED', 503)
  }
  if (
    persisted.kind === 'determinism_violation'
  ) {
    throw new AgentEffectExecutorError('EFFECT_RECONCILIATION_REQUIRED', 503)
  }
  if (
    persisted.effect.canonicalArgsHash !== canonicalArgsHash
    || persisted.effect.id !== claim.effect.id
    || persisted.operation.id !== claim.operation.id
  ) {
    throw new AgentEffectExecutorError('EFFECT_RECONCILIATION_REQUIRED', 503)
  }
  if (outcome.state === 'submitted') {
    if (
      persisted.kind !== 'observe_submitted'
      || !persisted.operation.externalId
    ) {
      throw new AgentEffectExecutorError('EFFECT_RECONCILIATION_REQUIRED', 503)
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
    throw new AgentEffectExecutorError('EFFECT_RECONCILIATION_REQUIRED', 503)
  }
  if (
    persisted.effect.state === 'succeeded'
    && operationIndex !== registration.operationKeys.length - 1
  ) {
    throw new AgentEffectExecutorError('EFFECT_RECONCILIATION_REQUIRED', 503)
  }
  const output = registration.outputSchema.safeParse(
    persisted.effect.state === 'succeeded'
      ? persisted.effect.safeResult
      : persisted.operation.safeResult,
  )
  if (!output.success) {
    throw new AgentEffectExecutorError('INVALID_HANDLER_RESULT', 500)
  }
  return {
    version: AGENT_EFFECT_PROTOCOL_VERSION,
    ok: true,
    state: 'succeeded',
    effectId: claim.effect.id,
    replayed: false,
    result: registration.renderSafeResult(output.data),
  }
}
