import { describe, expect, it, vi } from 'vitest'

import {
  EffectAlreadyClaimedError,
  escalateIndeterminateEffect,
} from '../effect-ledger'
import { PostgresEffectLedger } from '../postgres-effect-ledger'

const EFFECT_ID = '10000000-0000-4000-8000-000000000001'
const TASK_ID = '20000000-0000-4000-8000-000000000002'
const ERROR_ID = '30000000-0000-4000-8000-000000000003'

function effectRow(overrides: Record<string, unknown> = {}) {
  return {
    id: EFFECT_ID,
    task_id: TASK_ID,
    tool_call_id: 'call-1',
    workspace_id: '40000000-0000-4000-8000-000000000004',
    conversation_id: '50000000-0000-4000-8000-000000000005',
    actor_user_id: '60000000-0000-4000-8000-000000000006',
    tool_name: 'generate_full_pipeline',
    tool_version: 2,
    canonical_args_hash: 'a'.repeat(64),
    state: 'claimed',
    claim_owner: 'worker-a',
    claim_token: '80000000-0000-4000-8000-000000000008',
    lease_expires_at: '2026-07-22T12:00:00.000Z',
    claim_attempts: 1,
    submit_attempts: 0,
    cancel_attempts: 0,
    reconcile_attempts: 0,
    provider_idempotency_key: 'provider-key',
    provider_external_id: null,
    quoted_credits: 4,
    deducted_credits: 0,
    refunded_credits: 0,
    settled_credits: 0,
    safe_result: null,
    safe_error: null,
    error_id: null,
    determinism_error_id: null,
    submission_started_at: null,
    submitted_at: null,
    completed_at: null,
    cancel_requested_at: null,
    reconciled_at: null,
    created_at: '2026-07-22T11:00:00.000Z',
    updated_at: '2026-07-22T11:00:00.000Z',
    ...overrides,
  }
}

function queryReturning(value: unknown) {
  return vi.fn(async (_text: string, _values?: unknown[]) => ({ rows: [{ value }] }))
}

function claimInput(overrides: Record<string, unknown> = {}) {
  return {
    taskId: TASK_ID,
    toolCallId: 'call-1',
    toolName: 'generate_full_pipeline',
    toolVersion: 2,
    args: { sourceId: 'article-1', format: 'video' },
    claimOwner: 'worker-a',
    quotedCredits: 4,
    ...overrides,
  }
}

describe('PostgresEffectLedger claims', () => {
  it('atomically claims a parent and one operation command without exposing tokens to control plane', async () => {
    const operation = {
      id: '70000000-0000-4000-8000-000000000007',
      effect_id: EFFECT_ID,
      operation_key: 'prepare',
      state: 'claimed',
      claim_token: '90000000-0000-4000-8000-000000000009',
      claim_attempts: 1,
      external_id: null,
      safe_result: null,
      safe_error: null,
      submission_started_at: null,
      lease_expires_at: '2026-07-22T12:00:00.000Z',
      created_at: '2026-07-22T11:00:00.000Z',
      updated_at: '2026-07-22T11:00:00.000Z',
    }
    const query = queryReturning({
      claim_outcome: 'claimed',
      effect: effectRow(),
      operation,
    })
    const ledger = new PostgresEffectLedger({ query })

    await expect(ledger.claimEffectOperationCommand({
      ...claimInput(),
      operationKey: 'prepare',
      operationPlan: ['prepare', 'finalize'],
      priorOperationKeys: [],
    })).resolves.toMatchObject({
      kind: 'claimed',
      effect: { claimToken: '80000000-0000-4000-8000-000000000008' },
      operation: { claimToken: '90000000-0000-4000-8000-000000000009' },
    })
    expect(query).toHaveBeenCalledWith(
      expect.stringMatching(/claim_agent_effect_operation_command/),
      expect.arrayContaining([
        TASK_ID,
        'call-1',
        'prepare',
        ['prepare', 'finalize'],
        [],
      ]),
    )
  })

  it('finalizes the parent only through an explicit all-operations-succeeded RPC', async () => {
    const query = queryReturning(effectRow({
      state: 'succeeded',
      claim_token: null,
      safe_result: { success: true },
    }))
    const ledger = new PostgresEffectLedger({ query })

    await expect(ledger.finalizeEffectCommand({
      effectId: EFFECT_ID,
      parentClaimToken: '80000000-0000-4000-8000-000000000008',
      safeResult: { success: true },
    })).resolves.toMatchObject({ state: 'succeeded', safeResult: { success: true } })
    expect(query).toHaveBeenCalledWith(
      expect.stringMatching(/finalize_agent_effect_command/),
      [
        EFFECT_ID,
        '80000000-0000-4000-8000-000000000008',
        { success: true },
      ],
    )
  })

  it.each([
    ['secret-bearing', { success: true, authorization: 'Bearer private-token' }],
    ['non-JSON', { success: true, createdAt: new Date() }],
    ['oversized', { success: true, data: 'x'.repeat(33 * 1024) }],
  ])('rejects a %s operation safe result before database I/O', async (_name, safeResult) => {
    const query = queryReturning({})
    const ledger = new PostgresEffectLedger({ query })

    await expect(ledger.completeOperation({
      effectId: EFFECT_ID,
      operationKey: 'provider-submit',
      expectedState: 'submitted',
      newState: 'succeeded',
      parentClaimToken: '80000000-0000-4000-8000-000000000008',
      safeResult,
    })).rejects.toThrow(/safe result/i)
    expect(query).not.toHaveBeenCalled()
  })

  it.each([
    ['secret-bearing', { success: true, apiKey: 'private-key' }],
    ['non-JSON', { success: true, createdAt: new Date() }],
    ['oversized', {
      success: true,
      chunks: Array.from({ length: 5 }, () => 'x'.repeat(7_000)),
    }],
  ])('rejects a %s parent safe result before database I/O', async (_name, safeResult) => {
    const query = queryReturning({})
    const ledger = new PostgresEffectLedger({ query })

    await expect(ledger.finalizeEffectCommand({
      effectId: EFFECT_ID,
      parentClaimToken: '80000000-0000-4000-8000-000000000008',
      safeResult,
    })).rejects.toThrow(/safe result/i)
    expect(query).not.toHaveBeenCalled()
  })

  it('uses the service-role RPC client without requiring the private runtime DSN', async () => {
    const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => ({
      data: { ...effectRow(), claim_outcome: 'claimed' },
      error: null,
    }))
    const ledger = new PostgresEffectLedger({ rpc })

    await expect(ledger.claimEffect(claimInput())).resolves.toMatchObject({ kind: 'claimed' })
    expect(rpc).toHaveBeenCalledWith('claim_agent_effect', expect.objectContaining({
      p_task_id: TASK_ID,
      p_tool_call_id: 'call-1',
      p_tool_version: 2,
      p_claim_owner: 'worker-a',
    }))
  })

  it('surfaces service-role RPC errors with operation context', async () => {
    const rpc = vi.fn(async () => ({
      data: null,
      error: { message: 'permission denied' },
    }))
    const ledger = new PostgresEffectLedger({ rpc })

    await expect(ledger.claimEffect(claimInput())).rejects.toThrow(
      'claim effect: permission denied',
    )
  })

  it('maps a newly acquired claim and derives deterministic identity server-side', async () => {
    const query = queryReturning({ ...effectRow(), claim_outcome: 'claimed' })
    const ledger = new PostgresEffectLedger({ query })

    await expect(ledger.claimEffect(claimInput())).resolves.toMatchObject({
      kind: 'claimed',
      effect: { id: EFFECT_ID, state: 'claimed', toolVersion: 2 },
    })
    expect(query).toHaveBeenCalledOnce()
    expect(query).toHaveBeenCalledWith(
      expect.stringMatching(/public\.claim_agent_effect/),
      expect.arrayContaining([TASK_ID, 'call-1', 'generate_full_pipeline', 2, 'worker-a']),
    )
  })

  it('allows only one of two claimants to execute an active effect', async () => {
    const queryA = queryReturning({ ...effectRow(), claim_outcome: 'claimed' })
    const queryB = queryReturning({
      ...effectRow({ claim_owner: 'worker-a' }),
      claim_outcome: 'observe_claimed',
    })

    await expect(new PostgresEffectLedger({ query: queryA }).claimEffect(claimInput()))
      .resolves.toMatchObject({ kind: 'claimed' })
    await expect(new PostgresEffectLedger({ query: queryB }).claimEffect(
      claimInput({ claimOwner: 'worker-b' }),
    )).rejects.toBeInstanceOf(EffectAlreadyClaimedError)
  })

  it('returns a stable determinism violation for an args-hash or tool-version mismatch', async () => {
    const query = queryReturning({
      kind: 'determinism_violation',
      effect_id: EFFECT_ID,
      error_id: ERROR_ID,
    })
    const ledger = new PostgresEffectLedger({ query })

    await expect(ledger.claimEffect(claimInput({ toolVersion: 3 }))).resolves.toEqual({
      kind: 'determinism_violation',
      effectId: EFFECT_ID,
      errorId: ERROR_ID,
    })
  })

  it('replays a successful effect without creating a new claim', async () => {
    const query = queryReturning({
      ...effectRow({ state: 'succeeded', safe_result: { runId: 'run-1' } }),
      claim_outcome: 'replay_succeeded',
    })

    await expect(new PostgresEffectLedger({ query }).claimEffect(claimInput()))
      .resolves.toMatchObject({
        kind: 'replay_succeeded',
        effect: { safeResult: { runId: 'run-1' } },
      })
    expect(query).toHaveBeenCalledOnce()
  })

  it('reclaims an expired pre-submit lease as a fresh claim', async () => {
    const query = queryReturning({
      ...effectRow({ claim_owner: 'worker-b', claim_attempts: 2 }),
      claim_outcome: 'claimed',
    })

    await expect(new PostgresEffectLedger({ query }).claimEffect(
      claimInput({ claimOwner: 'worker-b' }),
    )).resolves.toMatchObject({ kind: 'claimed', effect: { claimAttempts: 2 } })
  })

  it('observes a submitted provider operation instead of resubmitting it', async () => {
    const query = queryReturning({
      ...effectRow({ state: 'submitted', provider_external_id: 'provider-77' }),
      claim_outcome: 'observe_submitted',
    })

    await expect(new PostgresEffectLedger({ query }).claimEffect(claimInput()))
      .resolves.toMatchObject({
        kind: 'observe_submitted',
        effect: { providerExternalId: 'provider-77' },
      })
    const observed = await new PostgresEffectLedger({ query }).claimEffect(claimInput())
    if (observed.kind !== 'observe_submitted') throw new Error('expected submitted observation')
    expect(observed.effect).not.toHaveProperty('claimToken')
    expect(observed.effect).not.toHaveProperty('privateArgs')
  })

  it('persists only explicitly allowlisted private recovery arguments', async () => {
    const query = queryReturning({ ...effectRow(), claim_outcome: 'claimed' })
    const ledger = new PostgresEffectLedger({ query })

    await ledger.claimEffect(claimInput({
      privateArgs: {
        requestId: 'request-1',
        payloadHash: 'sha256:safe',
        resourceId: 'run-1',
      },
      privateArgAllowedFields: ['requestId', 'payloadHash', 'resourceId'],
    }))

    expect(query.mock.calls[0]?.[1]?.[8]).toEqual({
      requestId: 'request-1',
      payloadHash: 'sha256:safe',
      resourceId: 'run-1',
    })
  })

  it('rejects missing allowlists and sensitive aliases before database I/O', async () => {
    const query = queryReturning({ ...effectRow(), claim_outcome: 'claimed' })
    const ledger = new PostgresEffectLedger({ query })

    await expect(ledger.claimEffect(claimInput({
      privateArgs: { requestId: 'request-1' },
    }))).rejects.toThrow(/allowed fields/)
    await expect(ledger.claimEffect(claimInput({
      privateArgs: { privateKey: 'never-persist' },
      privateArgAllowedFields: ['privateKey'],
    }))).rejects.toThrow(/sensitive/)
    expect(query).not.toHaveBeenCalled()
  })

  it('rejects oversized private arguments before opening a database race', async () => {
    const query = queryReturning({ ...effectRow(), claim_outcome: 'claimed' })
    const ledger = new PostgresEffectLedger({ query })

    await expect(ledger.claimEffect(claimInput({
      privateArgs: { recoverableData: 'x'.repeat(65_536) },
      privateArgAllowedFields: ['recoverableData'],
    }))).rejects.toThrow(/64 KiB/)
    expect(query).not.toHaveBeenCalled()
  })
})

describe('PostgresEffectLedger transitions', () => {
  it('durably fences the pre-provider-contact boundary before submission', async () => {
    const query = queryReturning(effectRow({
      submission_started_at: '2026-07-22T11:00:30.000Z',
    }))
    const ledger = new PostgresEffectLedger({ query })

    await expect(ledger.beginEffectSubmission({
      effectId: EFFECT_ID,
      claimOwner: 'worker-a',
      claimToken: '80000000-0000-4000-8000-000000000008',
    })).resolves.toMatchObject({
      state: 'claimed',
      submissionStartedAt: '2026-07-22T11:00:30.000Z',
    })
    expect(query.mock.calls[0]?.[1]).toEqual([
      EFFECT_ID, 'worker-a', '80000000-0000-4000-8000-000000000008',
    ])
  })

  it('persists provider acceptance and its external id in the immediate CAS write', async () => {
    const query = queryReturning(effectRow({
      state: 'submitted',
      provider_external_id: 'provider-77',
      submitted_at: '2026-07-22T11:01:00.000Z',
    }))
    const ledger = new PostgresEffectLedger({ query })

    await expect(ledger.markEffectSubmitted({
      effectId: EFFECT_ID,
      claimOwner: 'worker-a',
      claimToken: '80000000-0000-4000-8000-000000000008',
      providerExternalId: 'provider-77',
    })).resolves.toMatchObject({ state: 'submitted', providerExternalId: 'provider-77' })
    expect(query).toHaveBeenCalledOnce()
    expect(query.mock.calls[0]?.[1]).toEqual([
      EFFECT_ID, 'claimed', 'submitted', 'worker-a', 'provider-77', null, null, null,
      null, null, null, '80000000-0000-4000-8000-000000000008',
    ])
  })

  it('accepts a late successful completion after cancellation was requested', async () => {
    const query = queryReturning(effectRow({ state: 'succeeded' }))
    const ledger = new PostgresEffectLedger({ query })

    await ledger.markEffectSucceeded({
      effectId: EFFECT_ID,
      expectedState: 'cancel_requested',
      safeResult: { providerWonRace: true },
      settledCredits: 4,
    })

    expect(query.mock.calls[0]?.[1]).toEqual([
      EFFECT_ID, 'cancel_requested', 'succeeded', null, null,
      { providerWonRace: true }, null, null, null, null, 4, null,
    ])
  })

  it('persists ambiguous acceptance as indeterminate and returns a reconciliation error', async () => {
    const query = queryReturning(effectRow({ state: 'indeterminate', error_id: ERROR_ID }))
    const ledger = new PostgresEffectLedger({ query })

    await expect(escalateIndeterminateEffect(ledger, {
      effectId: EFFECT_ID,
      expectedState: 'claimed',
      claimToken: '80000000-0000-4000-8000-000000000008',
      safeError: { code: 'PROVIDER_ACCEPTANCE_UNKNOWN' },
      errorId: ERROR_ID,
    })).rejects.toMatchObject({
      name: 'EffectReconciliationRequiredError',
      effectId: EFFECT_ID,
      errorId: ERROR_ID,
    })
    expect(query).toHaveBeenCalledOnce()
    expect(query.mock.calls[0]?.[1]?.slice(0, 3)).toEqual([
      EFFECT_ID, 'claimed', 'indeterminate',
    ])
  })

  it('throws unless a transition RPC returns exactly one row', async () => {
    const ledger = new PostgresEffectLedger({
      query: vi.fn(async () => ({ rows: [] })),
    })

    await expect(ledger.markEffectFailed({
      effectId: EFFECT_ID,
      expectedState: 'claimed',
      claimToken: '80000000-0000-4000-8000-000000000008',
      safeError: { code: 'INVALID_INPUT' },
    })).rejects.toThrow(/exactly one row/)
  })

  it('requests cancellation only from a submitted or indeterminate effect', async () => {
    const query = queryReturning(effectRow({ state: 'cancel_requested' }))
    const ledger = new PostgresEffectLedger({ query })

    await ledger.requestEffectCancellation({
      effectId: EFFECT_ID,
      expectedState: 'indeterminate',
    })

    expect(query.mock.calls[0]?.[1]?.slice(0, 3)).toEqual([
      EFFECT_ID, 'indeterminate', 'cancel_requested',
    ])
    expect(() => ledger.requestEffectCancellation({
      effectId: EFFECT_ID,
      expectedState: 'claimed',
    })).toThrow(/Illegal effect transition/)
    expect(query).toHaveBeenCalledOnce()
  })

  it('marks a proven provider cancellation terminal from cancel_requested', async () => {
    const query = queryReturning(effectRow({ state: 'cancelled' }))
    const ledger = new PostgresEffectLedger({ query })

    await expect(ledger.markEffectCancelled({
      effectId: EFFECT_ID,
      expectedState: 'cancel_requested',
      refundedCredits: 4,
      settledCredits: 0,
    })).resolves.toMatchObject({ state: 'cancelled' })
    expect(query).toHaveBeenCalledOnce()
  })
})

describe('PostgresEffectLedger operation checkpoints', () => {
  it('claims one operation through the atomic operation-claim RPC', async () => {
    const query = queryReturning({
      id: '70000000-0000-4000-8000-000000000007',
      effect_id: EFFECT_ID,
      operation_key: 'provider-submit',
      state: 'claimed',
      claim_token: '90000000-0000-4000-8000-000000000009',
      claim_attempts: 1,
      external_id: null,
      safe_result: null,
      safe_error: null,
      submission_started_at: null,
      lease_expires_at: '2026-07-22T12:00:00.000Z',
      created_at: '2026-07-22T11:00:00.000Z',
      updated_at: '2026-07-22T11:00:00.000Z',
      claim_outcome: 'claimed',
    })
    const ledger = new PostgresEffectLedger({ query })

    await expect(ledger.claimOperation({
      effectId: EFFECT_ID,
      operationKey: 'provider-submit',
      parentClaimToken: '80000000-0000-4000-8000-000000000008',
      leaseSeconds: 120,
    })).resolves.toMatchObject({ kind: 'claimed', operation: { state: 'claimed' } })
    expect(query).toHaveBeenCalledWith(
      expect.stringMatching(/public\.claim_agent_effect_operation/),
      [EFFECT_ID, 'provider-submit', '80000000-0000-4000-8000-000000000008', 120],
    )
  })

  it('replays a completed operation and rejects a still-active checkpoint', async () => {
    const succeeded = queryReturning({
      id: '70000000-0000-4000-8000-000000000007',
      effect_id: EFFECT_ID,
      operation_key: 'provider-submit',
      state: 'succeeded',
      claim_token: null,
      claim_attempts: 1,
      external_id: 'job-1',
      safe_result: { done: true },
      safe_error: null,
      submission_started_at: '2026-07-22T11:00:30.000Z',
      lease_expires_at: null,
      created_at: '2026-07-22T11:00:00.000Z',
      updated_at: '2026-07-22T11:01:00.000Z',
      claim_outcome: 'replay_succeeded',
    })
    await expect(new PostgresEffectLedger({ query: succeeded }).claimOperation({
      effectId: EFFECT_ID,
      operationKey: 'provider-submit',
      parentClaimToken: '80000000-0000-4000-8000-000000000008',
    })).resolves.toMatchObject({
      kind: 'replay_succeeded',
      operation: { safeResult: { done: true } },
    })

    const active = queryReturning({
      id: '70000000-0000-4000-8000-000000000007',
      effect_id: EFFECT_ID,
      operation_key: 'provider-submit',
      state: 'claimed',
      claim_token: '90000000-0000-4000-8000-000000000009',
      claim_attempts: 1,
      external_id: null,
      safe_result: null,
      safe_error: null,
      submission_started_at: null,
      lease_expires_at: '2026-07-22T12:00:00.000Z',
      created_at: '2026-07-22T11:00:00.000Z',
      updated_at: '2026-07-22T11:01:00.000Z',
      claim_outcome: 'observe_claimed',
    })
    await expect(new PostgresEffectLedger({ query: active }).claimOperation({
      effectId: EFFECT_ID,
      operationKey: 'provider-submit',
      parentClaimToken: '80000000-0000-4000-8000-000000000008',
    })).rejects.toBeInstanceOf(EffectAlreadyClaimedError)
  })

  it('writes a submitted operation checkpoint and external id in one CAS', async () => {
    const query = queryReturning({
      id: '70000000-0000-4000-8000-000000000007',
      effect_id: EFFECT_ID,
      operation_key: 'provider-submit',
      state: 'submitted',
      claim_token: null,
      claim_attempts: 1,
      external_id: 'job-1',
      safe_result: null,
      safe_error: null,
      submission_started_at: '2026-07-22T11:00:30.000Z',
      lease_expires_at: null,
      created_at: '2026-07-22T11:00:00.000Z',
      updated_at: '2026-07-22T11:01:00.000Z',
    })
    const ledger = new PostgresEffectLedger({ query })

    await ledger.completeOperation({
      effectId: EFFECT_ID,
      operationKey: 'provider-submit',
      expectedState: 'claimed',
      newState: 'submitted',
      parentClaimToken: '80000000-0000-4000-8000-000000000008',
      claimToken: '90000000-0000-4000-8000-000000000009',
      externalId: 'job-1',
    })

    expect(query).toHaveBeenCalledOnce()
    expect(query.mock.calls[0]?.[1]).toEqual([
      EFFECT_ID, 'provider-submit', 'claimed', 'submitted', 'job-1', null, null, null,
      '80000000-0000-4000-8000-000000000008',
      '90000000-0000-4000-8000-000000000009',
    ])
  })

  it('fences child provider contact with both parent and operation tokens', async () => {
    const query = queryReturning({
      id: '70000000-0000-4000-8000-000000000007',
      effect_id: EFFECT_ID,
      operation_key: 'provider-submit',
      state: 'claimed',
      claim_token: '90000000-0000-4000-8000-000000000009',
      claim_attempts: 1,
      external_id: null,
      safe_result: null,
      safe_error: null,
      submission_started_at: '2026-07-22T11:00:30.000Z',
      lease_expires_at: '2026-07-22T12:00:00.000Z',
      created_at: '2026-07-22T11:00:00.000Z',
      updated_at: '2026-07-22T11:00:30.000Z',
    })
    const ledger = new PostgresEffectLedger({ query })

    await ledger.beginOperationSubmission({
      effectId: EFFECT_ID,
      operationKey: 'provider-submit',
      parentClaimToken: '80000000-0000-4000-8000-000000000008',
      claimToken: '90000000-0000-4000-8000-000000000009',
    })
    expect(query.mock.calls[0]?.[1]).toEqual([
      EFFECT_ID,
      'provider-submit',
      '80000000-0000-4000-8000-000000000008',
      '90000000-0000-4000-8000-000000000009',
    ])
  })

  it('rejects submitted operation checkpoints without an external id before database I/O', () => {
    const query = queryReturning({})
    const ledger = new PostgresEffectLedger({ query })

    expect(() => ledger.completeOperation({
      effectId: EFFECT_ID,
      operationKey: 'provider-submit',
      expectedState: 'claimed',
      newState: 'submitted',
      parentClaimToken: '80000000-0000-4000-8000-000000000008',
      claimToken: '90000000-0000-4000-8000-000000000009',
    })).toThrow(/externalId is required/)
    expect(query).not.toHaveBeenCalled()
  })

  it('rejects replacing an operation external id after submission before database I/O', async () => {
    const query = queryReturning({})
    const ledger = new PostgresEffectLedger({ query })

    expect(() => ledger.completeOperation({
      effectId: EFFECT_ID,
      operationKey: 'provider-submit',
      expectedState: 'submitted',
      newState: 'succeeded',
      parentClaimToken: '80000000-0000-4000-8000-000000000008',
      externalId: 'replacement-job',
    })).toThrow(/externalId.*claimed.*submitted/)
    expect(query).not.toHaveBeenCalled()

    const settleQuery = queryReturning({
      id: '70000000-0000-4000-8000-000000000007',
      effect_id: EFFECT_ID,
      operation_key: 'provider-submit',
      state: 'succeeded',
      claim_token: null,
      claim_attempts: 1,
      external_id: 'job-original',
      safe_result: { done: true },
      safe_error: null,
      submission_started_at: '2026-07-22T11:00:30.000Z',
      lease_expires_at: null,
      created_at: '2026-07-22T11:00:00.000Z',
      updated_at: '2026-07-22T11:01:00.000Z',
    })
    await expect(new PostgresEffectLedger({ query: settleQuery }).completeOperation({
      effectId: EFFECT_ID,
      operationKey: 'provider-submit',
      expectedState: 'submitted',
      newState: 'succeeded',
      parentClaimToken: '80000000-0000-4000-8000-000000000008',
      safeResult: { done: true },
    })).resolves.toMatchObject({ externalId: 'job-original' })
    expect(settleQuery.mock.calls[0]?.[1]?.[4]).toBeNull()
  })
})
