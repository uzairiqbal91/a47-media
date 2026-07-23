export const AGENT_EFFECT_STATES = [
  'pending',
  'claimed',
  'submitted',
  'succeeded',
  'failed',
  'indeterminate',
  'cancel_requested',
  'cancelled',
] as const

export type AgentEffectState = typeof AGENT_EFFECT_STATES[number]

const EFFECT_TRANSITIONS: Readonly<Record<AgentEffectState, readonly AgentEffectState[]>> = {
  pending: ['claimed'],
  claimed: ['pending', 'submitted', 'failed', 'indeterminate'],
  submitted: ['succeeded', 'failed', 'indeterminate', 'cancel_requested'],
  succeeded: [],
  failed: [],
  indeterminate: ['succeeded', 'failed', 'cancel_requested'],
  cancel_requested: ['cancelled', 'succeeded', 'failed', 'indeterminate'],
  cancelled: [],
}

export function isAllowedEffectTransition(
  from: AgentEffectState,
  to: AgentEffectState,
): boolean {
  return EFFECT_TRANSITIONS[from].includes(to)
}

/** Operation acquisition is exclusively owned by claimOperation; CAS settles acquired rows. */
export function isAllowedEffectOperationCasTransition(
  from: AgentEffectState,
  to: AgentEffectState,
): boolean {
  return from !== 'pending' && (
    (from === 'claimed' && to === 'succeeded')
    || isAllowedEffectTransition(from, to)
  )
}

export type AgentEffect = Readonly<{
  id: string
  taskId: string
  toolCallId: string
  workspaceId: string
  conversationId: string | null
  actorUserId: string
  toolName: string
  toolVersion: number
  canonicalArgsHash: string
  state: AgentEffectState
  claimOwner: string | null
  leaseExpiresAt: string | null
  claimAttempts: number
  submitAttempts: number
  cancelAttempts: number
  reconcileAttempts: number
  providerIdempotencyKey: string
  providerExternalId: string | null
  quotedCredits: number
  deductedCredits: number
  refundedCredits: number
  settledCredits: number
  safeResult: Record<string, unknown> | null
  safeError: Record<string, unknown> | null
  errorId: string | null
  determinismErrorId: string | null
  submissionStartedAt: string | null
  submittedAt: string | null
  completedAt: string | null
  cancelRequestedAt: string | null
  reconciledAt: string | null
  createdAt: string
  updatedAt: string
}>

export type AgentEffectOperation = Readonly<{
  id: string
  effectId: string
  operationKey: string
  state: AgentEffectState
  claimAttempts: number
  externalId: string | null
  safeResult: Record<string, unknown> | null
  safeError: Record<string, unknown> | null
  leaseExpiresAt: string | null
  submissionStartedAt: string | null
  createdAt: string
  updatedAt: string
}>

export type ClaimedAgentEffect = AgentEffect & Readonly<{ claimToken: string }>
export type ClaimedAgentEffectOperation = AgentEffectOperation & Readonly<{ claimToken: string }>

export type EffectClaimResult =
  | { kind: 'claimed'; effect: ClaimedAgentEffect }
  | { kind: 'replay_succeeded'; effect: AgentEffect }
  | { kind: 'observe_submitted'; effect: AgentEffect }
  | { kind: 'terminal_failure'; effect: AgentEffect }
  | { kind: 'determinism_violation'; effectId: string; errorId: string }

export type EffectOperationClaimResult =
  | { kind: 'claimed'; operation: ClaimedAgentEffectOperation }
  | { kind: 'replay_succeeded'; operation: AgentEffectOperation }
  | { kind: 'observe_submitted'; operation: AgentEffectOperation }
  | { kind: 'terminal_failure'; operation: AgentEffectOperation }

export type EffectOperationCommandClaimResult =
  | {
      kind: 'claimed'
      effect: ClaimedAgentEffect
      operation: ClaimedAgentEffectOperation
    }
  | { kind: 'replay_succeeded'; effect: AgentEffect; operation: AgentEffectOperation }
  | { kind: 'observe_submitted'; effect: AgentEffect; operation: AgentEffectOperation }
  | { kind: 'terminal_failure'; effect: AgentEffect; operation: AgentEffectOperation }
  | { kind: 'determinism_violation'; effectId: string; errorId: string }

export type ClaimEffectInput = Readonly<{
  taskId: string
  toolCallId: string
  toolName: string
  toolVersion: number
  args: unknown
  claimOwner: string
  leaseSeconds?: number
  /** Recovery-only values; use canonical domain rows instead whenever possible. */
  privateArgs?: unknown
  /** Exact tool-specific flat fields permitted in privateArgs; required whenever privateArgs exists. */
  privateArgAllowedFields?: readonly string[]
  quotedCredits?: number
}>

export type ClaimEffectOperationCommandInput = ClaimEffectInput & Readonly<{
  operationKey: string
  operationPlan: readonly string[]
  priorOperationKeys: readonly string[]
}>

export type EffectTransitionInput = Readonly<{
  effectId: string
  expectedState: AgentEffectState
  claimOwner?: string
  claimToken?: string
  safeResult?: Record<string, unknown>
  safeError?: Record<string, unknown>
  errorId?: string
  deductedCredits?: number
  refundedCredits?: number
  settledCredits?: number
}>

export type CompleteOperationInput = Readonly<{
  effectId: string
  operationKey: string
  expectedState: AgentEffectState
  newState: AgentEffectState
  parentClaimToken: string
  claimToken?: string
  externalId?: string
  safeResult?: Record<string, unknown>
  safeError?: Record<string, unknown>
  leaseSeconds?: number
}>

export interface AgentEffectLedger {
  claimEffect(input: ClaimEffectInput): Promise<EffectClaimResult>
  claimEffectOperationCommand(
    input: ClaimEffectOperationCommandInput,
  ): Promise<EffectOperationCommandClaimResult>
  finalizeEffectCommand(input: {
    effectId: string
    parentClaimToken: string
    safeResult: Record<string, unknown>
  }): Promise<AgentEffect>
  beginEffectSubmission(input: {
    effectId: string
    claimOwner: string
    claimToken: string
  }): Promise<ClaimedAgentEffect>
  markEffectSubmitted(input: {
    effectId: string
    claimOwner: string
    claimToken: string
    providerExternalId: string
  }): Promise<AgentEffect>
  markEffectSucceeded(input: EffectTransitionInput): Promise<AgentEffect>
  markEffectFailed(input: EffectTransitionInput): Promise<AgentEffect>
  markEffectIndeterminate(input: EffectTransitionInput): Promise<AgentEffect>
  requestEffectCancellation(input: EffectTransitionInput): Promise<AgentEffect>
  markEffectCancelled(input: EffectTransitionInput): Promise<AgentEffect>
  claimOperation(input: {
    effectId: string
    operationKey: string
    parentClaimToken: string
    leaseSeconds?: number
  }): Promise<EffectOperationClaimResult>
  beginOperationSubmission(input: {
    effectId: string
    operationKey: string
    parentClaimToken: string
    claimToken: string
  }): Promise<ClaimedAgentEffectOperation>
  completeOperation(input: CompleteOperationInput): Promise<AgentEffectOperation>
}

export class EffectAlreadyClaimedError extends Error {
  constructor(readonly effectId: string) {
    super(`Effect ${effectId} already has an active pre-submission claim`)
    this.name = 'EffectAlreadyClaimedError'
  }
}

export class EffectReconciliationRequiredError extends Error {
  constructor(readonly effectId: string, readonly errorId: string) {
    super(`Effect ${effectId} has an indeterminate provider outcome and requires reconciliation`)
    this.name = 'EffectReconciliationRequiredError'
  }
}

/** Persist ambiguity before surfacing an error; callers must never retry provider submission. */
export async function escalateIndeterminateEffect(
  ledger: Pick<AgentEffectLedger, 'markEffectIndeterminate'>,
  input: EffectTransitionInput & { errorId: string },
): Promise<never> {
  const effect = await ledger.markEffectIndeterminate(input)
  throw new EffectReconciliationRequiredError(effect.id, effect.errorId ?? input.errorId)
}
