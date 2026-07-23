import {
  deriveProviderIdempotencyKey,
  hashEffectArgs,
  preparePrivateEffectArgs,
} from './canonical-effect-args'
import { projectSafeEffectResult } from './safe-effect-result'
import {
  EffectAlreadyClaimedError,
  isAllowedEffectOperationCasTransition,
  isAllowedEffectTransition,
  type AgentEffect,
  type AgentEffectLedger,
  type AgentEffectOperation,
  type AgentEffectState,
  type ClaimEffectInput,
  type ClaimEffectOperationCommandInput,
  type CompleteOperationInput,
  type EffectClaimResult,
  type EffectOperationClaimResult,
  type EffectOperationCommandClaimResult,
  type EffectTransitionInput,
} from './effect-ledger'

export interface EffectLedgerQueryable {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>
}

export interface EffectLedgerRpcClient {
  rpc(
    name: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { message: string } | null }>
}

type EffectLedgerDatabase = EffectLedgerQueryable | EffectLedgerRpcClient

type DbRecord = Record<string, unknown>

function assertUuid(value: string, field: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error(`${field} must be a UUID`)
  }
}

function assertText(value: string, field: string, maxLength: number): void {
  if (!value.trim() || value.length > maxLength) throw new Error(`${field} is invalid`)
}

function assertNonNegativeInteger(value: number, field: string): void {
  if (!Number.isInteger(value) || value < 0) throw new Error(`${field} must be a non-negative integer`)
}

function assertLeaseSeconds(value: number): void {
  if (!Number.isInteger(value) || value < 1 || value > 3_600) {
    throw new Error('leaseSeconds must be an integer between 1 and 3600')
  }
}

function record(value: unknown, context: string): DbRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${context}: invalid row returned`)
  }
  return value as DbRecord
}

function requiredString(row: DbRecord, key: string): string {
  const value = row[key]
  if (typeof value !== 'string') throw new Error(`effect ledger row is missing ${key}`)
  return value
}

function nullableString(row: DbRecord, key: string): string | null {
  const value = row[key]
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') throw new Error(`effect ledger row has invalid ${key}`)
  return value
}

function requiredNumber(row: DbRecord, key: string): number {
  const value = row[key]
  if (typeof value !== 'number') throw new Error(`effect ledger row is missing ${key}`)
  return value
}

function nullableObject(row: DbRecord, key: string): Record<string, unknown> | null {
  const value = row[key]
  if (value === null || value === undefined) return null
  return record(value, key)
}

function state(row: DbRecord): AgentEffectState {
  const value = requiredString(row, 'state')
  if (!['pending', 'claimed', 'submitted', 'succeeded', 'failed', 'indeterminate', 'cancel_requested', 'cancelled'].includes(value)) {
    throw new Error(`effect ledger row has invalid state ${value}`)
  }
  return value as AgentEffectState
}

function mapEffect(value: unknown): AgentEffect {
  const row = record(value, 'effect')
  return {
    id: requiredString(row, 'id'),
    taskId: requiredString(row, 'task_id'),
    toolCallId: requiredString(row, 'tool_call_id'),
    workspaceId: requiredString(row, 'workspace_id'),
    conversationId: nullableString(row, 'conversation_id'),
    actorUserId: requiredString(row, 'actor_user_id'),
    toolName: requiredString(row, 'tool_name'),
    toolVersion: requiredNumber(row, 'tool_version'),
    canonicalArgsHash: requiredString(row, 'canonical_args_hash'),
    state: state(row),
    claimOwner: nullableString(row, 'claim_owner'),
    leaseExpiresAt: nullableString(row, 'lease_expires_at'),
    claimAttempts: requiredNumber(row, 'claim_attempts'),
    submitAttempts: requiredNumber(row, 'submit_attempts'),
    cancelAttempts: requiredNumber(row, 'cancel_attempts'),
    reconcileAttempts: requiredNumber(row, 'reconcile_attempts'),
    providerIdempotencyKey: requiredString(row, 'provider_idempotency_key'),
    providerExternalId: nullableString(row, 'provider_external_id'),
    quotedCredits: requiredNumber(row, 'quoted_credits'),
    deductedCredits: requiredNumber(row, 'deducted_credits'),
    refundedCredits: requiredNumber(row, 'refunded_credits'),
    settledCredits: requiredNumber(row, 'settled_credits'),
    safeResult: nullableObject(row, 'safe_result'),
    safeError: nullableObject(row, 'safe_error'),
    errorId: nullableString(row, 'error_id'),
    determinismErrorId: nullableString(row, 'determinism_error_id'),
    submissionStartedAt: nullableString(row, 'submission_started_at'),
    submittedAt: nullableString(row, 'submitted_at'),
    completedAt: nullableString(row, 'completed_at'),
    cancelRequestedAt: nullableString(row, 'cancel_requested_at'),
    reconciledAt: nullableString(row, 'reconciled_at'),
    createdAt: requiredString(row, 'created_at'),
    updatedAt: requiredString(row, 'updated_at'),
  }
}

function mapOperation(value: unknown): AgentEffectOperation {
  const row = record(value, 'effect operation')
  return {
    id: requiredString(row, 'id'),
    effectId: requiredString(row, 'effect_id'),
    operationKey: requiredString(row, 'operation_key'),
    state: state(row),
    claimAttempts: requiredNumber(row, 'claim_attempts'),
    externalId: nullableString(row, 'external_id'),
    safeResult: nullableObject(row, 'safe_result'),
    safeError: nullableObject(row, 'safe_error'),
    leaseExpiresAt: nullableString(row, 'lease_expires_at'),
    submissionStartedAt: nullableString(row, 'submission_started_at'),
    createdAt: requiredString(row, 'created_at'),
    updatedAt: requiredString(row, 'updated_at'),
  }
}

async function oneRpc(
  db: EffectLedgerDatabase,
  rpcName: string,
  rpcArgs: Record<string, unknown>,
  sql: string,
  values: unknown[],
  operation: string,
): Promise<unknown> {
  if ('rpc' in db) {
    const result = await db.rpc(rpcName, rpcArgs)
    if (result.error) throw new Error(`${operation}: ${result.error.message}`)
    if (!result.data || typeof result.data !== 'object' || Array.isArray(result.data)) {
      throw new Error(`${operation}: expected exactly one non-null result`)
    }
    return result.data
  }
  const result = await db.query(sql, values)
  if (result.rows.length !== 1) {
    throw new Error(`${operation}: expected exactly one row, received ${result.rows.length}`)
  }
  const row = record(result.rows[0], operation)
  if (!Object.prototype.hasOwnProperty.call(row, 'value') || row.value === null) {
    throw new Error(`${operation}: expected exactly one non-null result`)
  }
  return row.value
}

function claimResult(value: unknown): EffectClaimResult {
  const row = record(value, 'claim effect')
  if (row.kind === 'determinism_violation') {
    return {
      kind: 'determinism_violation',
      effectId: requiredString(row, 'effect_id'),
      errorId: requiredString(row, 'error_id'),
    }
  }
  const effect = mapEffect(row)
  switch (row.claim_outcome) {
    case 'claimed': return {
      kind: 'claimed',
      effect: { ...effect, claimToken: requiredString(row, 'claim_token') },
    }
    case 'replay_succeeded': return { kind: 'replay_succeeded', effect }
    case 'observe_submitted': return { kind: 'observe_submitted', effect }
    case 'terminal_failure': return { kind: 'terminal_failure', effect }
    case 'observe_claimed': throw new EffectAlreadyClaimedError(effect.id)
    default: throw new Error('claim effect: missing explicit claim outcome')
  }
}

function operationClaimResult(value: unknown): EffectOperationClaimResult {
  const row = record(value, 'claim effect operation')
  const operation = mapOperation(row)
  switch (row.claim_outcome) {
    case 'claimed': return {
      kind: 'claimed',
      operation: { ...operation, claimToken: requiredString(row, 'claim_token') },
    }
    case 'replay_succeeded': return { kind: 'replay_succeeded', operation }
    case 'observe_submitted': return { kind: 'observe_submitted', operation }
    case 'terminal_failure': return { kind: 'terminal_failure', operation }
    case 'observe_claimed': throw new EffectAlreadyClaimedError(operation.effectId)
    default: throw new Error('claim effect operation: missing explicit claim outcome')
  }
}

function operationCommandClaimResult(value: unknown): EffectOperationCommandClaimResult {
  const row = record(value, 'claim effect operation command')
  if (row.claim_outcome === 'determinism_violation') {
    return {
      kind: 'determinism_violation',
      effectId: requiredString(row, 'effect_id'),
      errorId: requiredString(row, 'error_id'),
    }
  }
  const effectRow = record(row.effect, 'claim effect operation command effect')
  const operationRow = record(row.operation, 'claim effect operation command operation')
  const effect = mapEffect(effectRow)
  const operation = mapOperation(operationRow)
  switch (row.claim_outcome) {
    case 'claimed':
      return {
        kind: 'claimed',
        effect: { ...effect, claimToken: requiredString(effectRow, 'claim_token') },
        operation: {
          ...operation,
          claimToken: requiredString(operationRow, 'claim_token'),
        },
      }
    case 'replay_succeeded': return { kind: 'replay_succeeded', effect, operation }
    case 'observe_submitted': return { kind: 'observe_submitted', effect, operation }
    case 'terminal_failure': return { kind: 'terminal_failure', effect, operation }
    case 'observe_claimed': throw new EffectAlreadyClaimedError(effect.id)
    default: throw new Error('claim effect operation command: missing explicit claim outcome')
  }
}

function assertTransition(input: EffectTransitionInput, newState: AgentEffectState): void {
  assertUuid(input.effectId, 'effectId')
  if (!isAllowedEffectTransition(input.expectedState, newState)) {
    throw new Error(`Illegal effect transition ${input.expectedState} -> ${newState}`)
  }
  if (input.claimOwner) assertText(input.claimOwner, 'claimOwner', 500)
  if (input.claimToken) assertUuid(input.claimToken, 'claimToken')
  if (input.expectedState === 'claimed' && !input.claimToken) {
    throw new Error('claimToken is required to transition a claimed effect')
  }
  for (const [value, field] of [
    [input.deductedCredits, 'deductedCredits'],
    [input.refundedCredits, 'refundedCredits'],
    [input.settledCredits, 'settledCredits'],
  ] as const) {
    if (value !== undefined) assertNonNegativeInteger(value, field)
  }
  if (input.errorId) assertUuid(input.errorId, 'errorId')
}

export class PostgresEffectLedger implements AgentEffectLedger {
  constructor(private readonly db: EffectLedgerDatabase) {}

  async claimEffect(input: ClaimEffectInput): Promise<EffectClaimResult> {
    assertUuid(input.taskId, 'taskId')
    assertText(input.toolCallId, 'toolCallId', 500)
    assertText(input.toolName, 'toolName', 128)
    assertText(input.claimOwner, 'claimOwner', 500)
    const leaseSeconds = input.leaseSeconds ?? 120
    const quotedCredits = input.quotedCredits ?? 0
    assertLeaseSeconds(leaseSeconds)
    assertNonNegativeInteger(quotedCredits, 'quotedCredits')
    const canonicalArgsHash = hashEffectArgs(input.args, input.toolVersion)
    const providerIdempotencyKey = deriveProviderIdempotencyKey({
      taskId: input.taskId,
      toolCallId: input.toolCallId,
      toolVersion: input.toolVersion,
      canonicalArgsHash,
    })
    if (input.privateArgs === undefined && input.privateArgAllowedFields !== undefined) {
      throw new Error('privateArgAllowedFields requires privateArgs')
    }
    if (input.privateArgs !== undefined && input.privateArgAllowedFields === undefined) {
      throw new Error('privateArgs requires explicit private argument allowed fields')
    }
    const privateArgs = input.privateArgs === undefined
      ? null
      : preparePrivateEffectArgs(input.privateArgs, input.privateArgAllowedFields ?? [])
    const value = await oneRpc(
      this.db,
      'claim_agent_effect',
      {
        p_task_id: input.taskId,
        p_tool_call_id: input.toolCallId,
        p_tool_name: input.toolName,
        p_tool_version: input.toolVersion,
        p_canonical_args_hash: canonicalArgsHash,
        p_provider_idempotency_key: providerIdempotencyKey,
        p_claim_owner: input.claimOwner,
        p_lease_seconds: leaseSeconds,
        p_private_args: privateArgs,
        p_quoted_credits: quotedCredits,
      },
      `SELECT public.claim_agent_effect(
         $1::uuid, $2::text, $3::text, $4::integer, $5::text,
         $6::text, $7::text, $8::integer, $9::jsonb, $10::integer
       ) AS value`,
      [
        input.taskId,
        input.toolCallId,
        input.toolName,
        input.toolVersion,
        canonicalArgsHash,
        providerIdempotencyKey,
        input.claimOwner,
        leaseSeconds,
        privateArgs,
        quotedCredits,
      ],
      'claim effect',
    )
    return claimResult(value)
  }

  async claimEffectOperationCommand(
    input: ClaimEffectOperationCommandInput,
  ): Promise<EffectOperationCommandClaimResult> {
    assertUuid(input.taskId, 'taskId')
    assertText(input.toolCallId, 'toolCallId', 500)
    assertText(input.toolName, 'toolName', 128)
    assertText(input.claimOwner, 'claimOwner', 500)
    assertText(input.operationKey, 'operationKey', 200)
    if (
      input.operationPlan.length === 0
      || input.operationPlan.length > 100
      || new Set(input.operationPlan).size !== input.operationPlan.length
      || !input.operationPlan.includes(input.operationKey)
      || input.priorOperationKeys.length
        !== input.operationPlan.indexOf(input.operationKey)
      || input.priorOperationKeys.some(
        (key, index) => input.operationPlan[index] !== key,
      )
      || input.priorOperationKeys.length > 100
      || new Set(input.priorOperationKeys).size !== input.priorOperationKeys.length
      || input.priorOperationKeys.includes(input.operationKey)
    ) {
      throw new Error('operationPlan or priorOperationKeys is invalid')
    }
    for (const key of input.operationPlan) assertText(key, 'operationPlanKey', 200)
    for (const key of input.priorOperationKeys) assertText(key, 'priorOperationKey', 200)
    const leaseSeconds = input.leaseSeconds ?? 120
    const quotedCredits = input.quotedCredits ?? 0
    assertLeaseSeconds(leaseSeconds)
    assertNonNegativeInteger(quotedCredits, 'quotedCredits')
    const canonicalArgsHash = hashEffectArgs(input.args, input.toolVersion)
    const providerIdempotencyKey = deriveProviderIdempotencyKey({
      taskId: input.taskId,
      toolCallId: input.toolCallId,
      toolVersion: input.toolVersion,
      canonicalArgsHash,
    })
    if (input.privateArgs === undefined && input.privateArgAllowedFields !== undefined) {
      throw new Error('privateArgAllowedFields requires privateArgs')
    }
    if (input.privateArgs !== undefined && input.privateArgAllowedFields === undefined) {
      throw new Error('privateArgs requires explicit private argument allowed fields')
    }
    const privateArgs = input.privateArgs === undefined
      ? null
      : preparePrivateEffectArgs(input.privateArgs, input.privateArgAllowedFields ?? [])
    const value = await oneRpc(
      this.db,
      'claim_agent_effect_operation_command',
      {
        p_task_id: input.taskId,
        p_tool_call_id: input.toolCallId,
        p_tool_name: input.toolName,
        p_tool_version: input.toolVersion,
        p_canonical_args_hash: canonicalArgsHash,
        p_provider_idempotency_key: providerIdempotencyKey,
        p_claim_owner: input.claimOwner,
        p_operation_key: input.operationKey,
        p_operation_plan: Array.from(input.operationPlan),
        p_prior_operation_keys: Array.from(input.priorOperationKeys),
        p_lease_seconds: leaseSeconds,
        p_private_args: privateArgs,
        p_quoted_credits: quotedCredits,
      },
      `SELECT public.claim_agent_effect_operation_command(
         $1::uuid, $2::text, $3::text, $4::integer, $5::text, $6::text,
         $7::text, $8::text, $9::text[], $10::text[], $11::integer, $12::jsonb,
         $13::integer
       ) AS value`,
      [
        input.taskId,
        input.toolCallId,
        input.toolName,
        input.toolVersion,
        canonicalArgsHash,
        providerIdempotencyKey,
        input.claimOwner,
        input.operationKey,
        Array.from(input.operationPlan),
        Array.from(input.priorOperationKeys),
        leaseSeconds,
        privateArgs,
        quotedCredits,
      ],
      'claim effect operation command',
    )
    return operationCommandClaimResult(value)
  }

  async finalizeEffectCommand(input: {
    effectId: string
    parentClaimToken: string
    safeResult: Record<string, unknown>
  }): Promise<AgentEffect> {
    assertUuid(input.effectId, 'effectId')
    assertUuid(input.parentClaimToken, 'parentClaimToken')
    const safeResult = projectSafeEffectResult(input.safeResult)
    const value = await oneRpc(
      this.db,
      'finalize_agent_effect_command',
      {
        p_effect_id: input.effectId,
        p_parent_claim_token: input.parentClaimToken,
        p_safe_result: safeResult,
      },
      `SELECT public.finalize_agent_effect_command(
         $1::uuid, $2::uuid, $3::jsonb
       ) AS value`,
      [
        input.effectId,
        input.parentClaimToken,
        safeResult,
      ],
      'finalize effect command',
    )
    return mapEffect(value)
  }

  markEffectSubmitted(input: {
    effectId: string
    claimOwner: string
    claimToken: string
    providerExternalId: string
  }): Promise<AgentEffect> {
    assertUuid(input.effectId, 'effectId')
    assertUuid(input.claimToken, 'claimToken')
    assertText(input.claimOwner, 'claimOwner', 500)
    assertText(input.providerExternalId, 'providerExternalId', 1_000)
    return this.transition({
      effectId: input.effectId,
      expectedState: 'claimed',
      newState: 'submitted',
      claimOwner: input.claimOwner,
      claimToken: input.claimToken,
      providerExternalId: input.providerExternalId,
    })
  }

  async beginEffectSubmission(input: {
    effectId: string
    claimOwner: string
    claimToken: string
  }) {
    assertUuid(input.effectId, 'effectId')
    assertText(input.claimOwner, 'claimOwner', 500)
    assertUuid(input.claimToken, 'claimToken')
    const value = await oneRpc(
      this.db,
      'begin_agent_effect_submission',
      {
        p_effect_id: input.effectId,
        p_claim_owner: input.claimOwner,
        p_claim_token: input.claimToken,
      },
      `SELECT public.begin_agent_effect_submission($1::uuid, $2::text, $3::uuid) AS value`,
      [input.effectId, input.claimOwner, input.claimToken],
      'begin effect submission',
    )
    const effect = mapEffect(value)
    return {
      ...effect,
      claimToken: requiredString(record(value, 'begin effect submission'), 'claim_token'),
    }
  }

  markEffectSucceeded(input: EffectTransitionInput): Promise<AgentEffect> {
    return this.transitionChecked(input, 'succeeded')
  }

  markEffectFailed(input: EffectTransitionInput): Promise<AgentEffect> {
    return this.transitionChecked(input, 'failed')
  }

  markEffectIndeterminate(input: EffectTransitionInput): Promise<AgentEffect> {
    return this.transitionChecked(input, 'indeterminate')
  }

  requestEffectCancellation(input: EffectTransitionInput): Promise<AgentEffect> {
    return this.transitionChecked(input, 'cancel_requested')
  }

  markEffectCancelled(input: EffectTransitionInput): Promise<AgentEffect> {
    return this.transitionChecked(input, 'cancelled')
  }

  async claimOperation(input: {
    effectId: string
    operationKey: string
    parentClaimToken: string
    leaseSeconds?: number
  }): Promise<EffectOperationClaimResult> {
    assertUuid(input.effectId, 'effectId')
    assertText(input.operationKey, 'operationKey', 200)
    assertUuid(input.parentClaimToken, 'parentClaimToken')
    const leaseSeconds = input.leaseSeconds ?? 120
    assertLeaseSeconds(leaseSeconds)
    const value = await oneRpc(
      this.db,
      'claim_agent_effect_operation',
      {
        p_effect_id: input.effectId,
        p_operation_key: input.operationKey,
        p_parent_claim_token: input.parentClaimToken,
        p_lease_seconds: leaseSeconds,
      },
      `SELECT public.claim_agent_effect_operation(
         $1::uuid, $2::text, $3::uuid, $4::integer
       ) AS value`,
      [input.effectId, input.operationKey, input.parentClaimToken, leaseSeconds],
      'claim effect operation',
    )
    return operationClaimResult(value)
  }

  async beginOperationSubmission(input: {
    effectId: string
    operationKey: string
    parentClaimToken: string
    claimToken: string
  }) {
    assertUuid(input.effectId, 'effectId')
    assertText(input.operationKey, 'operationKey', 200)
    assertUuid(input.parentClaimToken, 'parentClaimToken')
    assertUuid(input.claimToken, 'claimToken')
    const value = await oneRpc(
      this.db,
      'begin_agent_effect_operation_submission',
      {
        p_effect_id: input.effectId,
        p_operation_key: input.operationKey,
        p_parent_claim_token: input.parentClaimToken,
        p_claim_token: input.claimToken,
      },
      `SELECT public.begin_agent_effect_operation_submission(
         $1::uuid, $2::text, $3::uuid, $4::uuid
       ) AS value`,
      [input.effectId, input.operationKey, input.parentClaimToken, input.claimToken],
      'begin effect operation submission',
    )
    const operation = mapOperation(value)
    return {
      ...operation,
      claimToken: requiredString(record(value, 'begin effect operation submission'), 'claim_token'),
    }
  }

  completeOperation(input: CompleteOperationInput): Promise<AgentEffectOperation> {
    assertUuid(input.effectId, 'effectId')
    assertText(input.operationKey, 'operationKey', 200)
    if (!isAllowedEffectOperationCasTransition(input.expectedState, input.newState)) {
      throw new Error(`Illegal effect operation transition ${input.expectedState} -> ${input.newState}`)
    }
    if (input.externalId) assertText(input.externalId, 'externalId', 1_000)
    if (input.newState === 'submitted' && !input.externalId?.trim()) {
      throw new Error('externalId is required for a submitted operation')
    }
    if (input.externalId !== undefined
      && !(input.expectedState === 'claimed' && input.newState === 'submitted')) {
      throw new Error('externalId is allowed only for claimed -> submitted operations')
    }
    assertUuid(input.parentClaimToken, 'parentClaimToken')
    if (input.claimToken) assertUuid(input.claimToken, 'claimToken')
    if (input.expectedState === 'claimed' && !input.claimToken) {
      throw new Error('claimToken is required to transition a claimed operation')
    }
    if (input.leaseSeconds !== undefined) assertLeaseSeconds(input.leaseSeconds)
    return this.completeOperationValidated(input)
  }

  private async completeOperationValidated(
    input: CompleteOperationInput,
  ): Promise<AgentEffectOperation> {
    const safeResult = input.safeResult === undefined
      ? null
      : projectSafeEffectResult(input.safeResult)
    const value = await oneRpc(
      this.db,
      'transition_agent_effect_operation',
      {
        p_effect_id: input.effectId,
        p_operation_key: input.operationKey,
        p_expected_state: input.expectedState,
        p_new_state: input.newState,
        p_external_id: input.externalId ?? null,
        p_safe_result: safeResult,
        p_safe_error: input.safeError ?? null,
        p_lease_seconds: input.leaseSeconds ?? null,
        p_parent_claim_token: input.parentClaimToken,
        p_claim_token: input.claimToken ?? null,
      },
      `SELECT public.transition_agent_effect_operation(
         $1::uuid, $2::text, $3::text, $4::text, $5::text,
         $6::jsonb, $7::jsonb, $8::integer, $9::uuid, $10::uuid
       ) AS value`,
      [
        input.effectId,
        input.operationKey,
        input.expectedState,
        input.newState,
        input.externalId ?? null,
        safeResult,
        input.safeError ?? null,
        input.leaseSeconds ?? null,
        input.parentClaimToken,
        input.claimToken ?? null,
      ],
      'transition effect operation',
    )
    return mapOperation(value)
  }

  private transitionChecked(
    input: EffectTransitionInput,
    newState: AgentEffectState,
  ): Promise<AgentEffect> {
    assertTransition(input, newState)
    return this.transition({ ...input, newState })
  }

  private async transition(input: EffectTransitionInput & {
    newState: AgentEffectState
    providerExternalId?: string
  }): Promise<AgentEffect> {
    const safeResult = input.safeResult === undefined
      ? null
      : projectSafeEffectResult(input.safeResult)
    const value = await oneRpc(
      this.db,
      'transition_agent_effect',
      {
        p_effect_id: input.effectId,
        p_expected_state: input.expectedState,
        p_new_state: input.newState,
        p_claim_owner: input.claimOwner ?? null,
        p_provider_external_id: input.providerExternalId ?? null,
        p_safe_result: safeResult,
        p_safe_error: input.safeError ?? null,
        p_error_id: input.errorId ?? null,
        p_deducted_credits: input.deductedCredits ?? null,
        p_refunded_credits: input.refundedCredits ?? null,
        p_settled_credits: input.settledCredits ?? null,
        p_claim_token: input.claimToken ?? null,
      },
      `SELECT public.transition_agent_effect(
         $1::uuid, $2::text, $3::text, $4::text, $5::text,
         $6::jsonb, $7::jsonb, $8::uuid, $9::integer, $10::integer, $11::integer,
         $12::uuid
       ) AS value`,
      [
        input.effectId,
        input.expectedState,
        input.newState,
        input.claimOwner ?? null,
        input.providerExternalId ?? null,
        safeResult,
        input.safeError ?? null,
        input.errorId ?? null,
        input.deductedCredits ?? null,
        input.refundedCredits ?? null,
        input.settledCredits ?? null,
        input.claimToken ?? null,
      ],
      'transition effect',
    )
    return mapEffect(value)
  }
}
