import { describe, expect, it, vi } from 'vitest'
import { MAX_VIDEO_SOURCES_PER_RESEARCH, RESEARCH_TOPIC_CREDIT_COST, WATCH_VIDEO_MAX_CREDIT_COST } from '@/lib/agent/tool-costs'

const defaultExecutorMocks = vi.hoisted(() => ({
  executeDefaultAgentEffectCommand: vi.fn(),
}))

vi.mock('@/lib/agent/effects/default-executor', () => defaultExecutorMocks)

import {
  executeAgentEffectCommand,
  type AgentEffectHandlerContext,
  type AgentEffectHandlerEffects,
  type AgentEffectExecutorDependencies,
} from '@/lib/agent/effects/executor'
import { hashEffectArgs } from '@/lib/agent/durable/canonical-effect-args'
import { currentCostAttribution } from '@/lib/ai/cost-attribution-context'
import {
  EffectAlreadyClaimedError,
  type AgentEffectLedger,
  type EffectClaimResult,
} from '@/lib/agent/durable/effect-ledger'
import type { AgentToolName } from '@/lib/agent/tool-registry'
import {
  ToolNotEnabledError,
  ToolPolicyReadError,
} from '@/lib/agent/tool-policy'
import {
  AGENT_EFFECT_PROTOCOL_VERSION,
  type AgentEffectCommand,
} from '@/lib/agent/effects/command-contracts'
import { AgentEffectOidcError } from '@/lib/agent/effects/oidc'
import { RENDER_CAROUSEL_LEASE_SECONDS } from '@/lib/agent/effects/render-carousel-lease'
import { PreconditionRefusal } from '@/lib/agent/effects/precondition-refusal'
import { handleAgentEffectRequest, maxDuration } from '../route'
import { handleAgentEffectHealthRequest } from '../health/route'

const TASK_ID = '10000000-0000-4000-8000-000000000001'
const WORKSPACE_ID = '20000000-0000-4000-8000-000000000002'
const ACTOR_ID = '30000000-0000-4000-8000-000000000003'
const EFFECT_ID = '40000000-0000-4000-8000-000000000004'
const CLAIM_TOKEN = '50000000-0000-4000-8000-000000000005'
const APPROVAL_ID = '60000000-0000-4000-8000-000000000006'
const APPROVER_ID = '70000000-0000-4000-8000-000000000007'
const OPERATION_ID = '80000000-0000-4000-8000-000000000008'
const OPERATION_TOKEN = '90000000-0000-4000-8000-000000000009'

type Equal<A, B> = (
  (<T>() => T extends A ? 1 : 2) extends
  (<T>() => T extends B ? 1 : 2) ? true : false
)
type Assert<T extends true> = T
type ExpectedHandlerContextKeys =
  | 'command'
  | 'task'
  | 'workspaceId'
  | 'actorUserId'
  | 'operationKey'
  | 'canonicalArgsHash'
  | 'maxCredits'
  | 'privateArgAllowedFields'
  | 'effect'
  | 'operation'
  | 'effects'
type _HandlerContextHasOnlyExpectedKeys = Assert<
  Equal<keyof AgentEffectHandlerContext, ExpectedHandlerContextKeys>
>
type ExpectedHandlerEffectsKeys =
  | 'beginSubmission'
  | 'markSubmitted'
  | 'markSucceeded'
  | 'markFailed'
  | 'markCancelled'
  | 'finalize'
  | 'getPriorCheckpoint'
type _HandlerEffectsHaveOnlyExpectedKeys = Assert<
  Equal<keyof AgentEffectHandlerEffects, ExpectedHandlerEffectsKeys>
>

const researchCommand: AgentEffectCommand = {
  version: AGENT_EFFECT_PROTOCOL_VERSION,
  taskId: TASK_ID,
  toolCallId: 'call-1',
  toolName: 'research_topic',
  toolVersion: 1,
  operationKey: 'research',
  args: { topic: 'Malaysia energy policy' },
}

const pipelineArgs = {
  article_id: 'article-1',
  modality: 'text',
  format_description: 'A concise briefing',
}

function pipelineCommand(operationKey: string): AgentEffectCommand {
  return {
    version: AGENT_EFFECT_PROTOCOL_VERSION,
    taskId: TASK_ID,
    toolCallId: 'pipeline-call',
    toolName: 'generate_full_pipeline',
    toolVersion: 1,
    operationKey,
    args: pipelineArgs,
  }
}

const task = {
  id: TASK_ID,
  workspaceId: WORKSPACE_ID,
  actorUserId: ACTOR_ID,
  conversationId: null,
  runtime: 'workflow-agent-v1',
  status: 'running',
  cancelRequestedAt: null,
}

function claimed(
  toolName: AgentToolName = 'research_topic',
): Extract<EffectClaimResult, { kind: 'claimed' }> {
  const now = new Date().toISOString()
  return {
    kind: 'claimed',
    effect: {
      id: EFFECT_ID,
      taskId: TASK_ID,
      toolCallId: 'call-1',
      workspaceId: WORKSPACE_ID,
      conversationId: null,
      actorUserId: ACTOR_ID,
      toolName,
      toolVersion: 1,
      canonicalArgsHash: hashEffectArgs(researchCommand.args, 1),
      state: 'claimed',
      claimOwner: 'executor',
      leaseExpiresAt: now,
      claimAttempts: 1,
      submitAttempts: 0,
      cancelAttempts: 0,
      reconcileAttempts: 0,
      providerIdempotencyKey: 'provider-key',
      providerExternalId: null,
      quotedCredits: RESEARCH_TOPIC_CREDIT_COST + MAX_VIDEO_SOURCES_PER_RESEARCH * WATCH_VIDEO_MAX_CREDIT_COST,
      deductedCredits: 0,
      refundedCredits: 0,
      settledCredits: 0,
      safeResult: null,
      safeError: null,
      errorId: null,
      determinismErrorId: null,
      submissionStartedAt: null,
      submittedAt: null,
      completedAt: null,
      cancelRequestedAt: null,
      reconciledAt: null,
      createdAt: now,
      updatedAt: now,
      claimToken: CLAIM_TOKEN,
    },
  }
}

const persistedResearchResult = {
  success: true,
  data: {
    article_id: 'article-1',
    title: 'Energy policy',
    summary: 'Summary',
    source_count: 0,
    sources: [],
  },
}

const persistedResearchCheckpoint = {
  articleId: 'article-1',
  sourceIds: ['source-1'],
}

function operation(state = 'claimed', safeResult: Record<string, unknown> | null = null) {
  const now = new Date().toISOString()
  return {
    id: OPERATION_ID,
    effectId: EFFECT_ID,
    operationKey: 'research',
    state,
    claimAttempts: 1,
    externalId: state === 'submitted' ? 'provider-operation-1' : null,
    safeResult,
    safeError: null,
    leaseExpiresAt: state === 'claimed' ? now : null,
    submissionStartedAt: state === 'claimed' ? null : now,
    createdAt: now,
    updatedAt: now,
    ...(state === 'claimed' ? { claimToken: OPERATION_TOKEN } : {}),
  }
}

function commandResult(result: EffectClaimResult) {
  if (result.kind === 'determinism_violation') return result
  return {
    kind: result.kind,
    effect: result.effect,
    operation: operation(
      result.kind === 'replay_succeeded'
        ? 'succeeded'
        : result.kind === 'observe_submitted'
          ? 'submitted'
          : result.kind === 'terminal_failure'
            ? 'failed'
            : 'claimed',
      result.kind === 'replay_succeeded'
        ? result.effect.safeResult ?? persistedResearchCheckpoint
        : null,
    ),
  }
}

function ledger(
  result: EffectClaimResult = claimed(),
  reconciled: EffectClaimResult = {
    kind: 'replay_succeeded',
    effect: {
      ...claimed().effect,
      state: 'claimed',
      safeResult: null,
    } as never,
  },
): AgentEffectLedger {
  const claimEffectOperationCommand = vi.fn()
    .mockResolvedValueOnce(commandResult(result))
    .mockResolvedValue(commandResult(reconciled))
  return {
    claimEffect: vi.fn(async () => result),
    claimEffectOperationCommand,
    finalizeEffectCommand: vi.fn(),
    beginEffectSubmission: vi.fn(),
    markEffectSubmitted: vi.fn(),
    markEffectSucceeded: vi.fn(),
    markEffectFailed: vi.fn(),
    markEffectIndeterminate: vi.fn(),
    requestEffectCancellation: vi.fn(),
    markEffectCancelled: vi.fn(),
    claimOperation: vi.fn(),
    beginOperationSubmission: vi.fn(),
    completeOperation: vi.fn(),
  } as unknown as AgentEffectLedger
}

function executorDeps(overrides: Partial<AgentEffectExecutorDependencies> = {}) {
  const effectLedger = ledger()
  const handler = vi.fn(async () => ({
    state: 'succeeded' as const,
    result: {
      success: true as const,
      data: {
        article_id: 'article-1',
        title: 'Energy policy',
        summary: 'Summary',
        source_count: 0,
        sources: [],
      },
    },
  }))
  const dependencies: AgentEffectExecutorDependencies = {
    client: {} as never,
    loadTask: vi.fn(async () => task),
    resolveActor: vi.fn(async () => ({
      ok: true,
      workspace: { agent_config: { enabledTools: [] } },
      client: {},
      workspaceId: WORKSPACE_ID,
      actorUserId: ACTOR_ID,
      via: 'owner',
    }) as never),
    assertToolEnabled: vi.fn(async () => undefined),
    loadApproval: vi.fn(async () => null),
    ledger: effectLedger,
    claimOwner: 'executor',
    handlers: { research_topic: handler },
    now: () => new Date('2026-07-23T00:00:00.000Z'),
    ...overrides,
  }
  return { dependencies, effectLedger, handler }
}

describe('executeAgentEffectCommand', () => {
  it('rejects a persisted preview task before authorization, handler execution, or ledger claim', async () => {
    const current = executorDeps({ loadTask: async () => ({ ...task, executionProfile: 'mission_control_preview' }) })
    await expect(executeAgentEffectCommand(researchCommand, current.dependencies)).rejects.toMatchObject({ code: 'TOOL_DISABLED' })
    expect(current.dependencies.resolveActor).not.toHaveBeenCalled()
    expect(current.effectLedger.claimEffectOperationCommand).not.toHaveBeenCalled()
    expect(current.handler).not.toHaveBeenCalled()
  })
  it('rejects whitespace-only v2 format intent before claiming or invoking the pipeline handler', async () => {
    const handler = vi.fn()
    const current = executorDeps({ handlers: { generate_full_pipeline: handler } })
    const command = {
      ...pipelineCommand('prepare'),
      toolVersion: 2,
      args: {
        ...pipelineArgs,
        text_kind: 'article',
        format_description: '   ',
      },
    }

    await expect(executeAgentEffectCommand(command, current.dependencies))
      .rejects.toMatchObject({ code: 'INVALID_TOOL_ARGUMENTS' })
    expect(current.effectLedger.claimEffectOperationCommand).not.toHaveBeenCalled()
    expect(handler).not.toHaveBeenCalled()
  })

  it('keeps v1 pipeline replay compatible but rejects the same missing intent on v2', async () => {
    const legacyCommand = pipelineCommand('prepare')
    const legacyLedger = ledger()
    ;(legacyLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
    ;(legacyLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      kind: 'replay_succeeded',
      effect: {
        ...claimed('generate_full_pipeline').effect,
        toolCallId: 'pipeline-call',
        canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
        state: 'claimed',
        safeResult: null,
      },
      operation: {
        ...operation('succeeded', { runId: 'run-1' }),
        operationKey: 'prepare',
      },
    })
    const legacy = executorDeps({
      ledger: legacyLedger,
      handlers: { generate_full_pipeline: vi.fn() },
    })

    await expect(executeAgentEffectCommand(legacyCommand, legacy.dependencies)).resolves.toMatchObject({
      state: 'succeeded',
      replayed: true,
      result: { runId: 'run-1' },
    })

    const currentCommand = { ...legacyCommand, toolVersion: 2 }
    const current = executorDeps({ handlers: { generate_full_pipeline: vi.fn() } })
    await expect(executeAgentEffectCommand(currentCommand, current.dependencies))
      .rejects.toMatchObject({ code: 'INVALID_TOOL_ARGUMENTS' })
    expect(current.effectLedger.claimEffectOperationCommand).not.toHaveBeenCalled()
  })

  it('executes the first delivery of a predeploy v1 pipeline command through its replay decoder', async () => {
    const command = pipelineCommand('prepare')
    const freshLegacyClaim = {
      kind: 'claimed' as const,
      effect: {
        ...claimed('generate_full_pipeline').effect,
        toolCallId: 'pipeline-call',
        canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
        claimAttempts: 1,
      },
      operation: {
        ...operation('claimed'),
        operationKey: 'prepare',
        claimAttempts: 1,
        claimToken: OPERATION_TOKEN,
      },
    }
    const effectLedger = ledger()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(freshLegacyClaim)
      .mockResolvedValueOnce({
        kind: 'replay_succeeded',
        effect: {
          ...freshLegacyClaim.effect,
          state: 'claimed',
          claimToken: undefined,
        },
        operation: {
          ...operation('succeeded', { runId: 'predeploy-run-1' }),
          operationKey: 'prepare',
        },
      })
    const handler = vi.fn(async (context: AgentEffectHandlerContext) => {
      await context.effects.markSucceeded({ runId: 'predeploy-run-1' })
      return { state: 'succeeded' as const, result: { ignored: true } }
    })
    const { dependencies } = executorDeps({
      ledger: effectLedger,
      handlers: { generate_full_pipeline: handler },
    })

    await expect(executeAgentEffectCommand(command, dependencies)).resolves.toMatchObject({
      state: 'succeeded',
      replayed: false,
      result: { runId: 'predeploy-run-1' },
    })
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('resumes an already-issued v1 pipeline claim with legacy args and runs its handler', async () => {
    const command = pipelineCommand('prepare')
    const effectRow = {
      ...claimed('generate_full_pipeline').effect,
      toolCallId: 'pipeline-call',
      canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
      claimAttempts: 2,
    }
    const effectLedger = ledger()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        kind: 'claimed',
        effect: effectRow,
        operation: {
          ...operation('claimed'),
          operationKey: 'prepare',
          claimAttempts: 2,
        },
      })
      .mockResolvedValueOnce({
        kind: 'replay_succeeded',
        effect: { ...effectRow, state: 'claimed', claimToken: undefined },
        operation: {
          ...operation('succeeded', { runId: 'legacy-run-1' }),
          operationKey: 'prepare',
          claimAttempts: 2,
        },
      })
    const handler = vi.fn(async (context: AgentEffectHandlerContext) => {
      await context.effects.markSucceeded({ runId: 'legacy-run-1' })
      return { state: 'succeeded' as const, result: { ignored: true } }
    })
    const { dependencies } = executorDeps({
      ledger: effectLedger,
      handlers: { generate_full_pipeline: handler },
    })

    await expect(executeAgentEffectCommand(command, dependencies)).resolves.toMatchObject({
      state: 'succeeded',
      replayed: false,
      result: { runId: 'legacy-run-1' },
    })
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('derives workspace and actor from the task, reauthorizes, claims, then dispatches', async () => {
    const { dependencies, effectLedger, handler } = executorDeps()

    await expect(executeAgentEffectCommand(researchCommand, dependencies)).resolves.toMatchObject({
      ok: true,
      state: 'succeeded',
      effectId: EFFECT_ID,
      replayed: false,
    })
    expect(dependencies.resolveActor).toHaveBeenCalledWith(
      WORKSPACE_ID,
      ACTOR_ID,
      expect.objectContaining({ requireOnboarded: true }),
    )
    expect(dependencies.assertToolEnabled).toHaveBeenCalledWith(
      'research_topic',
      WORKSPACE_ID,
      expect.anything(),
    )
    expect(effectLedger.claimEffectOperationCommand).toHaveBeenCalledWith(expect.objectContaining({
      taskId: TASK_ID,
      toolCallId: 'call-1',
      toolName: 'research_topic',
      toolVersion: 1,
      args: { topic: 'Malaysia energy policy' },
      // ENG-568 — derived, not a literal. The research leg has its own price, and a pasted video in
      // `source_urls` is watched through this same call and charged per video, so the quote the
      // ledger records has to include that ceiling. A literal here pinned the under-reported number
      // and would have kept reporting it after the tool learned to spend nine more.
      quotedCredits: RESEARCH_TOPIC_CREDIT_COST + MAX_VIDEO_SOURCES_PER_RESEARCH * WATCH_VIDEO_MAX_CREDIT_COST,
      operationPlan: ['research', 'persist_article'],
    }))
    expect(effectLedger.claimEffectOperationCommand).toHaveBeenCalledWith(
      expect.not.objectContaining({ privateArgs: expect.anything() }),
    )
    expect(handler).toHaveBeenCalledAfter(
      effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>,
    )
    expect(handler).toHaveBeenCalledWith(expect.objectContaining({
      task,
      workspaceId: WORKSPACE_ID,
      actorUserId: ACTOR_ID,
      maxCredits: RESEARCH_TOPIC_CREDIT_COST + MAX_VIDEO_SOURCES_PER_RESEARCH * WATCH_VIDEO_MAX_CREDIT_COST,
      operationKey: 'research',
      privateArgAllowedFields: [],
      canonicalArgsHash: hashEffectArgs(researchCommand.args, 1),
    }))
  })

  it('ENG-1609 — runs the handler inside the task\'s cost attribution (workspace, task, user)', async () => {
    const { dependencies, handler } = executorDeps()
    let seen: unknown = 'not called'
    const success = await handler.getMockImplementation()!()
    handler.mockImplementation(async () => {
      seen = currentCostAttribution()
      return success
    })

    await expect(executeAgentEffectCommand(researchCommand, dependencies)).resolves.toMatchObject({ ok: true })
    expect(seen).toEqual({ workspaceId: WORKSPACE_ID, taskId: TASK_ID, publisherId: ACTOR_ID })
    // Nothing leaks past the handler.
    expect(currentCostAttribution()).toBeNull()
  })

  // ENG-914 — the executor's reauthorization runs the REAL resolver here (no injected resolveActor).
  // The actor is an external Mission Control user who is allowlisted for some OTHER workspace, so
  // this one is not theirs: no claim, no handler.
  it('refuses an external user allowlisted for another workspace before the ledger claim', async () => {
    const workspaceRow = {
      id: WORKSPACE_ID, workspace_kind: 'standard', name: 'Client', slug: 'client',
      created_by: '99999999-0000-4000-8000-000000000099', lens_id: null, brand_kit_id: null,
      agent_config: null, archived_at: null, onboarding_status: 'onboarded',
      content_language: null, content_languages: null,
    }
    const externalClient = {
      from: (table: string) => {
        if (table === 'external_workspace_allowlist_block') {
          return {
            select: () => ({
              eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
            }),
          }
        }
        return {
          select: () => ({
            eq: () => ({ is: () => ({ single: async () => ({ data: workspaceRow, error: null }) }) }),
          }),
        }
      },
      rpc: vi.fn(async (fn: string) => {
        if (fn === 'is_staff') return { data: false, error: null }
        if (fn === 'is_workspace_allowlisted') return { data: false, error: null }
        if (fn === 'get_allowlisted_workspaces') {
          return { data: [{ workspace_id: 'a0000000-0000-4000-8000-00000000000a' }], error: null }
        }
        return { data: null, error: null }
      }),
      auth: { admin: { getUserById: async () => ({ data: { user: { email: 'client@example.com', email_confirmed_at: '2026-09-01T00:00:00Z' } }, error: null }) } },
    }
    const { dependencies, effectLedger, handler } = executorDeps({
      client: externalClient as never,
      resolveActor: undefined,
    })

    await expect(executeAgentEffectCommand(researchCommand, dependencies))
      .rejects.toMatchObject({ code: 'ACTOR_NOT_AUTHORIZED', status: 403 })
    expect(dependencies.assertToolEnabled).not.toHaveBeenCalled()
    expect(effectLedger.claimEffectOperationCommand).not.toHaveBeenCalled()
    expect(handler).not.toHaveBeenCalled()
  })

  it('widens the effect lease only for the carousel render operation', async () => {
    const current = executorDeps({ handlers: { generate_full_pipeline: vi.fn() } })
    const claim = current.effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>
    claim.mockReset()
    claim.mockRejectedValue(new Error('stop after observing claim input'))

    const carouselCommand: AgentEffectCommand = {
      ...pipelineCommand('render-carousel'),
      args: {
        ...pipelineArgs,
        modality: 'carousel',
        target_slides: 5,
      },
    }
    await expect(executeAgentEffectCommand(carouselCommand, current.dependencies))
      .rejects.toMatchObject({ code: 'LEDGER_UNAVAILABLE' })
    expect(claim).toHaveBeenLastCalledWith(expect.objectContaining({
      operationKey: 'render-carousel',
      leaseSeconds: 600,
    }))

    claim.mockClear()
    await expect(executeAgentEffectCommand(
      pipelineCommand('generate-content'),
      current.dependencies,
    )).rejects.toMatchObject({ code: 'LEDGER_UNAVAILABLE' })
    expect(claim).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ leaseSeconds: expect.anything() }),
    )
  })

  it('ENG-917 — the artwork repaint of resolve_no_photo_slides claims the carousel render lease; a text-only choice keeps the default', async () => {
    const current = executorDeps({ handlers: { resolve_no_photo_slides: vi.fn() } })
    const claim = current.effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>
    claim.mockReset()
    claim.mockRejectedValue(new Error('stop after observing claim input'))
    const command = (choice: 'artwork' | 'text_only'): AgentEffectCommand => ({
      version: AGENT_EFFECT_PROTOCOL_VERSION,
      taskId: TASK_ID,
      toolCallId: `no-photo-${choice}`,
      toolName: 'resolve_no_photo_slides',
      toolVersion: 1,
      operationKey: 'resolve',
      args: { content_output_id: '00000000-0000-4000-8000-0000000000c0', variant_id: '00000000-0000-4000-8000-000000000001', slides: [2], choice },
    })
    await expect(executeAgentEffectCommand(command('artwork'), current.dependencies)).rejects.toMatchObject({ code: 'LEDGER_UNAVAILABLE' })
    expect(claim).toHaveBeenLastCalledWith(expect.objectContaining({ toolName: 'resolve_no_photo_slides', leaseSeconds: RENDER_CAROUSEL_LEASE_SECONDS }))
    claim.mockClear()
    await expect(executeAgentEffectCommand(command('text_only'), current.dependencies)).rejects.toMatchObject({ code: 'LEDGER_UNAVAILABLE' })
    expect(claim).toHaveBeenLastCalledWith(expect.not.objectContaining({ leaseSeconds: expect.anything() }))
  })

  it('ENG-976 — change_carousel_slides paints slides, so it claims the carousel render lease', async () => {
    const current = executorDeps({ handlers: { change_carousel_slides: vi.fn() } })
    const claim = current.effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>
    claim.mockReset()
    claim.mockRejectedValue(new Error('stop after observing claim input'))
    await expect(executeAgentEffectCommand({
      version: AGENT_EFFECT_PROTOCOL_VERSION,
      taskId: TASK_ID,
      toolCallId: 'change-slides-1',
      toolName: 'change_carousel_slides',
      toolVersion: 1,
      operationKey: 'change',
      args: { content_output_id: '00000000-0000-4000-8000-0000000000c0', action: 'redo', slides: [2] },
    }, current.dependencies)).rejects.toMatchObject({ code: 'LEDGER_UNAVAILABLE' })
    expect(claim).toHaveBeenLastCalledWith(expect.objectContaining({ toolName: 'change_carousel_slides', leaseSeconds: RENDER_CAROUSEL_LEASE_SECONDS }))
  })

  it('ENG-917 (staging) — a precondition refusal on a fresh effect settles the EFFECT failed too, never left claimed, and the refusal text reaches the caller', async () => {
    const refusal = 'Variant 00000000-0000-0000-0000-000000000000 is not a completed AI render of piece e3f75de8 in this workspace.'
    const handler = vi.fn(async (context: { effects: { markFailed: (error: unknown) => Promise<void> } }) => {
      const error = new PreconditionRefusal(refusal)
      await context.effects.markFailed(error)
      throw error
    })
    const current = executorDeps({ handlers: { research_topic: handler as never } })
    await expect(executeAgentEffectCommand(researchCommand, current.dependencies))
      .rejects.toMatchObject({ code: 'EXECUTION_FAILED', message: expect.stringContaining(refusal) })
    // The operation: a definite failure with the readable error.
    expect(current.effectLedger.completeOperation).toHaveBeenCalledWith(expect.objectContaining({
      newState: 'failed',
      safeError: expect.objectContaining({ code: 'EXECUTION_FAILED', message: refusal }),
    }))
    // The effect: settled failed with the same error, from `claimed`, with its claim token.
    expect(current.effectLedger.markEffectFailed).toHaveBeenCalledWith(expect.objectContaining({
      expectedState: 'claimed',
      claimOwner: 'executor',
      safeError: expect.objectContaining({ message: refusal }),
    }))
    expect(current.effectLedger.markEffectIndeterminate).not.toHaveBeenCalled()
  })

  it('ENG-923 — ANY definite failure before submission on a fresh effect settles the effect failed (a research that found nothing, a prepare refusal), never left claimed', async () => {
    const handler = vi.fn(async (context: { effects: { markFailed: (error: unknown) => Promise<void> } }) => {
      // The real staging shapes: a plain Error, not a PreconditionRefusal. The operation is already the
      // ledger's definite failure; the effect now mirrors it so a Stop can settle the task.
      const error = new Error('I searched going back 30 days and could not verify a single reliable source.')
      await context.effects.markFailed(error)
      throw error
    })
    const current = executorDeps({ handlers: { research_topic: handler as never } })
    await expect(executeAgentEffectCommand(researchCommand, current.dependencies)).rejects.toMatchObject({ code: 'EXECUTION_FAILED' })
    expect(current.effectLedger.completeOperation).toHaveBeenCalledWith(expect.objectContaining({ newState: 'failed' }))
    expect(current.effectLedger.markEffectFailed).toHaveBeenCalledWith(expect.objectContaining({
      expectedState: 'claimed',
      claimOwner: 'executor',
      safeError: expect.objectContaining({ code: 'EXECUTION_FAILED', message: expect.stringContaining('could not verify') }),
    }))
    expect(current.effectLedger.markEffectIndeterminate).not.toHaveBeenCalled()
  })

  it('ENG-923 — an effect whose own submission began is never settled failed, even behind a definite operation failure', async () => {
    const handler = vi.fn(async (context: { effects: { markFailed: (error: unknown) => Promise<void> } }) => {
      const error = new Error('refused')
      await context.effects.markFailed(error)
      throw error
    })
    const current = executorDeps({ handlers: { research_topic: handler as never } })
    const claim = current.effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>
    const base = commandResult(claimed()) as { effect: Record<string, unknown> }
    claim.mockReset()
    claim.mockResolvedValue({ ...base, effect: { ...base.effect, submissionStartedAt: new Date().toISOString() } })
    await expect(executeAgentEffectCommand(researchCommand, current.dependencies)).rejects.toMatchObject({ code: 'EXECUTION_FAILED' })
    expect(current.effectLedger.completeOperation).toHaveBeenCalledWith(expect.objectContaining({ newState: 'failed' }))
    expect(current.effectLedger.markEffectFailed).not.toHaveBeenCalled()
  })

  it('ENG-923 — when settling the effect fails, the handler\'s own error still reaches the caller', async () => {
    const handler = vi.fn(async (context: { effects: { markFailed: (error: unknown) => Promise<void> } }) => {
      const error = new Error('no reliable source found')
      await context.effects.markFailed(error)
      throw error
    })
    const current = executorDeps({ handlers: { research_topic: handler as never } })
    ;(current.effectLedger.markEffectFailed as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('effect state mismatch'))
    await expect(executeAgentEffectCommand(researchCommand, current.dependencies))
      .rejects.toMatchObject({ code: 'EXECUTION_FAILED', message: expect.stringContaining('no reliable source found') })
    expect(current.effectLedger.markEffectFailed).toHaveBeenCalledTimes(1)
  })

  it('ENG-923 — a retryable database read (the operation goes back to pending) leaves the effect as it is', async () => {
    const handler = vi.fn(async (context: { effects: { markFailed: (error: unknown) => Promise<void> } }) => {
      const error = { code: 'DATABASE_UNAVAILABLE', message: 'read failed', retryable: true }
      await context.effects.markFailed(error)
      throw new Error('read failed')
    })
    const current = executorDeps({ handlers: { research_topic: handler as never } })
    await expect(executeAgentEffectCommand(researchCommand, current.dependencies)).rejects.toMatchObject({ code: 'EXECUTION_FAILED' })
    expect(current.effectLedger.completeOperation).toHaveBeenCalledWith(expect.objectContaining({ newState: 'pending' }))
    expect(current.effectLedger.markEffectFailed).not.toHaveBeenCalled()
  })

  it('ENG-923 — a throw WITHOUT markFailed (the outcome is unknown) never settles the operation or the effect', async () => {
    const handler = vi.fn(async () => {
      // e.g. a media observe step (finalizeCheckpoint) whose provider read threw: nothing here can tell
      // whether the provider was reached, so the ledger keeps it for observation, never `failed`.
      throw new Error('provider read timed out')
    })
    const current = executorDeps({ handlers: { research_topic: handler as never } })
    await expect(executeAgentEffectCommand(researchCommand, current.dependencies)).rejects.toMatchObject({ code: 'EXECUTION_FAILED' })
    expect(current.effectLedger.completeOperation).not.toHaveBeenCalled()
    expect(current.effectLedger.markEffectFailed).not.toHaveBeenCalled()
  })

  it('ENG-917 (review) — a failure on a LATER operation (an earlier one succeeded) leaves the effect as it is', async () => {
    const handler = vi.fn(async (context: { effects: { markFailed: (error: unknown) => Promise<void> } }) => {
      const error = new PreconditionRefusal('refused after research had already run')
      await context.effects.markFailed(error)
      throw error
    })
    // research_topic's second operation (`persist_article`): its first (`research`) already succeeded.
    const current = executorDeps({ handlers: { research_topic: handler as never } })
    const claim = current.effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>
    const second = commandResult(claimed()) as { operation: Record<string, unknown> }
    claim.mockReset()
    claim.mockResolvedValue({ ...second, operation: { ...second.operation, operationKey: 'persist_article' } })
    await expect(executeAgentEffectCommand({ ...researchCommand, operationKey: 'persist_article' }, current.dependencies)).rejects.toMatchObject({ code: 'EXECUTION_FAILED' })
    expect(handler).toHaveBeenCalledTimes(1)
    expect(current.effectLedger.completeOperation).toHaveBeenCalledWith(expect.objectContaining({ newState: 'failed' }))
    expect(current.effectLedger.markEffectFailed).not.toHaveBeenCalled()
  })

  it('ENG-917 (staging) — a failure AFTER the submission began is never settled failed on the effect (its outcome is unknown)', async () => {
    const handler = vi.fn(async (context: { effects: { beginSubmission: () => Promise<void>; markFailed: (error: unknown) => Promise<void> } }) => {
      await context.effects.beginSubmission()
      const error = new Error('connection reset')
      await context.effects.markFailed(error)
      throw error
    })
    const current = executorDeps({ handlers: { research_topic: handler as never } })
    await expect(executeAgentEffectCommand(researchCommand, current.dependencies)).rejects.toMatchObject({ code: 'EXECUTION_FAILED' })
    expect(current.effectLedger.completeOperation).toHaveBeenCalledWith(expect.objectContaining({ newState: 'indeterminate' }))
    expect(current.effectLedger.markEffectFailed).not.toHaveBeenCalled()
  })

  it.each([
    ['unsupported tool version', { ...researchCommand, toolVersion: 2 }],
    ['unsupported operation', { ...researchCommand, operationKey: 'not-registered' }],
    ['invalid tool arguments', { ...researchCommand, args: { topic: 'x' } }],
  ])('rejects %s before a ledger claim', async (_name, command) => {
    const { dependencies, effectLedger, handler } = executorDeps()
    await expect(executeAgentEffectCommand(command, dependencies)).rejects.toBeDefined()
    expect(effectLedger.claimEffectOperationCommand).not.toHaveBeenCalled()
    expect(handler).not.toHaveBeenCalled()
  })

  it('rejects a disabled tool before the ledger claim', async () => {
    const { dependencies, effectLedger } = executorDeps({
      assertToolEnabled: vi.fn(async () => {
        throw new ToolNotEnabledError('research_topic')
      }),
    })
    let thrown: unknown
    try {
      await executeAgentEffectCommand(researchCommand, dependencies)
    } catch (error) {
      thrown = error
    }
    expect(thrown).toMatchObject({ code: 'TOOL_DISABLED' })
    expect(effectLedger.claimEffectOperationCommand).not.toHaveBeenCalled()
  })

  it.each([
    ['disabled', new ToolNotEnabledError('research_topic'), 'TOOL_DISABLED', 403],
    ['database failure', new ToolPolicyReadError('database read failed'), 'POLICY_UNAVAILABLE', 503],
    ['malformed policy', new ToolPolicyReadError('workspace agent_config is malformed'), 'POLICY_UNAVAILABLE', 503],
  ])('maps %s policy errors without conflating authorization and availability', async (
    _name,
    policyError,
    code,
    status,
  ) => {
    const { dependencies, effectLedger } = executorDeps({
      assertToolEnabled: vi.fn(async () => {
        throw policyError
      }),
    })
    await expect(executeAgentEffectCommand(researchCommand, dependencies))
      .rejects.toMatchObject({ code, status })
    expect(effectLedger.claimEffectOperationCommand).not.toHaveBeenCalled()
  })

  it.each([
    ['cancelled', { status: 'cancelled', cancelRequestedAt: '2026-07-23T00:00:00.000Z' }],
    ['cancelling', { status: 'cancelling', cancelRequestedAt: '2026-07-23T00:00:00.000Z' }],
    ['waiting', { status: 'waiting', cancelRequestedAt: null }],
  ])('rejects a %s task before authorization and claim', async (_name, state) => {
    const { dependencies, effectLedger } = executorDeps({
      loadTask: vi.fn(async () => ({ ...task, ...state })),
    })
    await expect(executeAgentEffectCommand(researchCommand, dependencies))
      .rejects.toMatchObject({ code: 'TASK_NOT_EXECUTABLE' })
    expect(dependencies.resolveActor).not.toHaveBeenCalled()
    expect(effectLedger.claimEffectOperationCommand).not.toHaveBeenCalled()
  })

  it('does not dispatch on a canonical args hash determinism violation', async () => {
    const effectLedger = ledger({
      kind: 'determinism_violation',
      effectId: EFFECT_ID,
      errorId: '70000000-0000-4000-8000-000000000007',
    })
    const { dependencies, handler } = executorDeps({ ledger: effectLedger })

    await expect(executeAgentEffectCommand(researchCommand, dependencies))
      .rejects.toMatchObject({ code: 'DETERMINISM_VIOLATION' })
    expect(handler).not.toHaveBeenCalled()
  })

  it('reports an active pre-submit claim as busy without reclaiming it', async () => {
    const effectLedger = {
      ...ledger(),
      claimEffectOperationCommand: vi.fn(async () => {
        throw new EffectAlreadyClaimedError(EFFECT_ID)
      }),
    } as AgentEffectLedger
    const { dependencies, handler } = executorDeps({ ledger: effectLedger })

    await expect(executeAgentEffectCommand(researchCommand, dependencies))
      .rejects.toMatchObject({ code: 'EFFECT_BUSY', status: 409 })
    expect(handler).not.toHaveBeenCalled()
  })

  it('recomputes the canonical args hash and rejects a malformed claimed row', async () => {
    const effectLedger = ledger({
      ...claimed(),
      effect: {
        ...claimed().effect,
        canonicalArgsHash: 'f'.repeat(64),
      },
    })
    const { dependencies, handler } = executorDeps({ ledger: effectLedger })

    await expect(executeAgentEffectCommand(researchCommand, dependencies))
      .rejects.toMatchObject({ code: 'DETERMINISM_VIOLATION' })
    expect(handler).not.toHaveBeenCalled()
  })

  it('observes submitted and replays succeeded effects without handler dispatch', async () => {
    for (const result of [
      {
        kind: 'observe_submitted' as const,
        effect: { ...claimed().effect, state: 'submitted' as const, claimToken: undefined },
      },
      {
        kind: 'replay_succeeded' as const,
        effect: {
          ...claimed().effect,
          state: 'claimed' as const,
          claimToken: undefined,
          safeResult: null,
        },
      },
    ]) {
      const { dependencies, handler } = executorDeps({ ledger: ledger(result as EffectClaimResult) })
      await expect(executeAgentEffectCommand(researchCommand, dependencies)).resolves.toMatchObject({
        ok: true,
      })
      expect(handler).not.toHaveBeenCalled()
    }
  })

  it('replays a non-final operation through its checkpoint contract', async () => {
    const command = pipelineCommand('prepare')
    const effectLedger = ledger()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        kind: 'replay_succeeded',
        effect: {
          ...claimed('generate_full_pipeline').effect,
          toolCallId: 'pipeline-call',
          canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
          state: 'claimed',
          safeResult: null,
        },
        operation: {
          ...operation('succeeded', { runId: 'run-1' }),
          operationKey: 'prepare',
        },
      })
    const handler = vi.fn()
    const { dependencies } = executorDeps({
      ledger: effectLedger,
      handlers: { generate_full_pipeline: handler },
    })

    await expect(executeAgentEffectCommand(command, dependencies)).resolves.toMatchObject({
      state: 'succeeded',
      result: { runId: 'run-1' },
      replayed: true,
    })
    expect(handler).not.toHaveBeenCalled()
  })

  it('rejects a succeeded parent observed from a non-final operation command', async () => {
    const command = pipelineCommand('prepare')
    const safeResult = {
      success: true,
      data: {
        runId: 'run-1',
        format: 'text',
        reviewStatus: 'draft',
        article: 'Briefing',
        gatedForApproval: false,
      },
    }
    const effectLedger = ledger()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        kind: 'replay_succeeded',
        effect: {
          ...claimed('generate_full_pipeline').effect,
          toolCallId: 'pipeline-call',
          canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
          state: 'succeeded',
          safeResult,
        },
        operation: {
          ...operation('succeeded', safeResult),
          operationKey: 'prepare',
        },
      })
    const handler = vi.fn()
    const { dependencies } = executorDeps({
      ledger: effectLedger,
      handlers: { generate_full_pipeline: handler },
    })

    await expect(executeAgentEffectCommand(command, dependencies))
      .rejects.toMatchObject({ code: 'EFFECT_RECONCILIATION_REQUIRED' })
    expect(handler).not.toHaveBeenCalled()
  })

  it('rejects an observed submitted operation without a persisted external id', async () => {
    const effectLedger = ledger()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        kind: 'observe_submitted',
        effect: { ...claimed().effect, state: 'claimed' },
        operation: { ...operation('submitted'), externalId: null },
      })
    const { dependencies, handler } = executorDeps({ ledger: effectLedger })

    await expect(executeAgentEffectCommand(researchCommand, dependencies))
      .rejects.toMatchObject({ code: 'EFFECT_RECONCILIATION_REQUIRED' })
    expect(handler).not.toHaveBeenCalled()
  })

  it('refuses handler success when no durable ledger transition occurred', async () => {
    const { dependencies } = executorDeps({ ledger: ledger(claimed(), claimed()) })
    await expect(executeAgentEffectCommand(researchCommand, dependencies))
      .rejects.toMatchObject({ code: 'EFFECT_RECONCILIATION_REQUIRED' })
  })

  it('returns the persisted safe result instead of the handler return value', async () => {
    const persisted = {
      articleId: 'article-1',
      sourceIds: ['persisted-source'],
    }
    const effectLedger = ledger()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(commandResult(claimed()))
      .mockResolvedValueOnce({
        kind: 'replay_succeeded',
        effect: {
          ...claimed().effect,
          state: 'claimed',
          safeResult: null,
        },
        operation: operation('succeeded', persisted),
      })
    const { dependencies } = executorDeps({
      ledger: effectLedger,
      handlers: {
        research_topic: vi.fn(async () => ({
          state: 'succeeded',
          result: {
            success: true,
            data: {
              article_id: 'untrusted-handler-value',
              title: 'Wrong',
              summary: 'Wrong',
              source_count: 0,
              sources: [],
            },
          },
        } as const)),
      },
    })

    await expect(executeAgentEffectCommand(researchCommand, dependencies))
      .resolves.toMatchObject({ result: persisted, replayed: false })
    expect(effectLedger.claimEffectOperationCommand).toHaveBeenCalledTimes(2)
  })

  it('returns submitted only after the operation external id is persisted', async () => {
    const effectLedger = ledger()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(commandResult(claimed()))
      .mockResolvedValueOnce({
        kind: 'observe_submitted',
        effect: { ...claimed().effect, state: 'claimed' },
        operation: {
          ...operation('submitted'),
          externalId: 'provider-job-1',
        },
      })
    const { dependencies } = executorDeps({
      ledger: effectLedger,
      handlers: {
        research_topic: vi.fn(async () => ({ state: 'submitted' as const })),
      },
    })

    await expect(executeAgentEffectCommand(researchCommand, dependencies))
      .resolves.toMatchObject({
        state: 'submitted',
        effectId: EFFECT_ID,
        replayed: false,
      })
  })

  it('exposes only a current-operation fenced effects facade to handlers', async () => {
    const effectLedger = ledger()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(commandResult(claimed()))
      .mockResolvedValueOnce({
        kind: 'observe_submitted',
        effect: { ...claimed().effect, state: 'claimed' },
        operation: {
          ...operation('submitted'),
          externalId: 'provider-job-1',
        },
      })
    let captured: Record<string, unknown> | undefined
    const { dependencies } = executorDeps({
      ledger: effectLedger,
      handlers: {
        research_topic: vi.fn(async (context) => {
          captured = context as unknown as Record<string, unknown>
          return { state: 'submitted' as const }
        }),
      },
    })

    await expect(executeAgentEffectCommand(researchCommand, dependencies)).resolves.toMatchObject({
      state: 'submitted',
    })
    expect(Object.keys(captured ?? {})).toEqual([
      'command',
      'task',
      'workspaceId',
      'actorUserId',
      'operationKey',
      'canonicalArgsHash',
      'maxCredits',
      'privateArgAllowedFields',
      'effect',
      'operation',
      'effects',
    ])
    expect(captured).not.toHaveProperty('ledger')
    expect(captured).not.toHaveProperty('client')
    expect(captured).not.toHaveProperty('rpc')
    expect(captured).not.toHaveProperty('from')
    expect(captured).not.toHaveProperty('schema')
    expect(captured).not.toHaveProperty('projectOperationResult')
    expect(captured).not.toHaveProperty('projectFinalResult')
    expect(captured?.effect).not.toHaveProperty('claimToken')
    expect(captured?.operation).not.toHaveProperty('claimToken')
    expect(captured?.effects).toMatchObject({
      beginSubmission: expect.any(Function),
      markSubmitted: expect.any(Function),
      markSucceeded: expect.any(Function),
      markFailed: expect.any(Function),
      markCancelled: expect.any(Function),
      finalize: expect.any(Function),
      getPriorCheckpoint: expect.any(Function),
    })
    expect(Object.keys(captured?.effects as object)).toEqual([
      'beginSubmission',
      'markSubmitted',
      'markSucceeded',
      'markFailed',
      'markCancelled',
      'finalize',
      'getPriorCheckpoint',
    ])
    expect(Object.keys(captured?.effect as object)).toEqual([
      'id',
      'providerIdempotencyKey',
    ])
    expect(Object.keys(captured?.operation as object)).toEqual([
      'id',
      'operationKey',
      'state',
      'externalId',
      // ENG-616 — the handler's honest deadline (the earlier of the lease end and the tool's
      // client timeout from receipt): a number, not a credential.
      'deadlineAt',
    ])
    // …and it IS the claim lease's end (the fixture leases at "now"): a real instant, not a bound.
    const capturedOperation = captured?.operation as { deadlineAt?: unknown } | undefined
    expect(typeof capturedOperation?.deadlineAt).toBe('number')
    expect(Math.abs((capturedOperation?.deadlineAt as number) - Date.now())).toBeLessThan(60_000)
    for (const surface of [
      captured,
      captured?.effect,
      captured?.operation,
      captured?.effects,
    ]) {
      for (const forbidden of [
        'rpc',
        'from',
        'schema',
        'ledger',
        'claimToken',
        'claimEffect',
        'claimEffectOperationCommand',
        'completeOperation',
        'finalizeEffectCommand',
      ]) {
        expect(surface).not.toHaveProperty(forbidden)
      }
    }
  })

  it('rejects a persisted final result that is outside the strict safe contract', async () => {
    const command = pipelineCommand('finalize')
    const unsafePersisted = {
      success: true,
      data: {
        runId: 'run-1',
        format: 'text',
        reviewStatus: 'draft',
        article: 'Briefing',
        gatedForApproval: false,
        output: { raw: true },
      },
    }
    const effectLedger = ledger()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        kind: 'replay_succeeded',
        effect: {
          ...claimed('generate_full_pipeline').effect,
          toolCallId: 'pipeline-call',
          canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
          state: 'succeeded',
          safeResult: unsafePersisted,
        },
        operation: {
          ...operation('succeeded', {
            runId: 'run-1',
            contentOutputId: 'content-1',
          }),
          operationKey: 'finalize',
        },
      })
    const { dependencies } = executorDeps({
      ledger: effectLedger,
      handlers: { generate_full_pipeline: vi.fn() },
    })

    await expect(executeAgentEffectCommand(command, dependencies))
      .rejects.toMatchObject({ code: 'INVALID_HANDLER_RESULT' })
  })

  it('fences begin and submitted persistence to the current child operation', async () => {
    const effectLedger = ledger()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(commandResult(claimed()))
      .mockResolvedValueOnce({
        kind: 'observe_submitted',
        effect: { ...claimed().effect, state: 'claimed' },
        operation: {
          ...operation('submitted'),
          externalId: 'provider-job-1',
        },
      })
    const { dependencies } = executorDeps({
      ledger: effectLedger,
      handlers: {
        research_topic: vi.fn(async (context) => {
          await context.effects.beginSubmission()
          await context.effects.markSubmitted('provider-job-1')
          return { state: 'submitted' as const }
        }),
      },
    })

    await expect(executeAgentEffectCommand(researchCommand, dependencies)).resolves.toMatchObject({
      state: 'submitted',
    })
    expect(effectLedger.beginOperationSubmission).toHaveBeenCalledWith({
      effectId: EFFECT_ID,
      operationKey: 'research',
      parentClaimToken: CLAIM_TOKEN,
      claimToken: OPERATION_TOKEN,
    })
    expect(effectLedger.completeOperation).toHaveBeenCalledWith({
      effectId: EFFECT_ID,
      operationKey: 'research',
      expectedState: 'claimed',
      newState: 'submitted',
      parentClaimToken: CLAIM_TOKEN,
      claimToken: OPERATION_TOKEN,
      externalId: 'provider-job-1',
    })
  })

  it('validates and stores the exact current-operation checkpoint through the facade', async () => {
    const command = pipelineCommand('prepare')
    const effectLedger = ledger()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ...commandResult(claimed('generate_full_pipeline')),
        effect: {
          ...claimed('generate_full_pipeline').effect,
          toolCallId: 'pipeline-call',
          canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
        },
        operation: {
          ...operation(),
          operationKey: 'prepare',
        },
      })
      .mockResolvedValueOnce({
        kind: 'replay_succeeded',
        effect: {
          ...claimed('generate_full_pipeline').effect,
          toolCallId: 'pipeline-call',
          canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
          state: 'claimed',
        },
        operation: {
          ...operation('succeeded', { runId: 'run-1' }),
          operationKey: 'prepare',
        },
      })
    const handler = vi.fn(async (context: unknown) => {
      const effects = (context as {
        effects?: { markSucceeded(checkpoint: unknown): Promise<void> }
      }).effects
      await effects?.markSucceeded({ runId: 'run-1' })
      return { state: 'succeeded' as const, result: { ignored: true } }
    })
    const { dependencies } = executorDeps({
      ledger: effectLedger,
      handlers: { generate_full_pipeline: handler },
    })

    await expect(executeAgentEffectCommand(command, dependencies)).resolves.toMatchObject({
      state: 'succeeded',
      result: { runId: 'run-1' },
    })
    expect(effectLedger.completeOperation).toHaveBeenCalledWith({
      effectId: EFFECT_ID,
      operationKey: 'prepare',
      expectedState: 'claimed',
      newState: 'succeeded',
      parentClaimToken: CLAIM_TOKEN,
      claimToken: OPERATION_TOKEN,
      safeResult: { runId: 'run-1' },
    })
  })

  it('reads only a validated prior checkpoint for a later pipeline operation', async () => {
    const command = pipelineCommand('generate-angles')
    const effectRow = {
      ...claimed('generate_full_pipeline').effect,
      toolCallId: 'pipeline-call',
      canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
    }
    const effectLedger = ledger()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        kind: 'claimed',
        effect: effectRow,
        operation: {
          ...operation(),
          operationKey: 'generate-angles',
        },
      })
      .mockResolvedValueOnce({
        kind: 'replay_succeeded',
        effect: { ...effectRow, state: 'claimed', claimToken: undefined },
        operation: {
          ...operation('succeeded', { runId: 'run-1' }),
          operationKey: 'prepare',
        },
      })
      .mockResolvedValueOnce({
        kind: 'replay_succeeded',
        effect: { ...effectRow, state: 'claimed', claimToken: undefined },
        operation: {
          ...operation('succeeded', {
            runId: 'run-1',
            angleIds: ['angle-1'],
          }),
          operationKey: 'generate-angles',
        },
      })
    const handler = vi.fn(async (context: unknown) => {
      const checkpoint = await (context as {
        effects: {
          getPriorCheckpoint?(operationKey: string): Promise<Record<string, unknown>>
        }
      }).effects.getPriorCheckpoint?.('prepare')
      expect(checkpoint).toEqual({ runId: 'run-1' })
      return { state: 'succeeded' as const, result: { ignored: true } }
    })
    const { dependencies } = executorDeps({
      ledger: effectLedger,
      handlers: { generate_full_pipeline: handler },
    })

    await expect(executeAgentEffectCommand(command, dependencies)).resolves.toMatchObject({
      state: 'succeeded',
      result: { runId: 'run-1', angleIds: ['angle-1'] },
    })
    expect(effectLedger.claimEffectOperationCommand).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        operationKey: 'prepare',
        priorOperationKeys: [],
        operationPlan: [
          'prepare',
          'generate-angles',
          'select-angle',
          'build-storyboard',
          'generate-content',
          'run-compliance',
          'render-carousel',
          'synthesize-audio',
          'finalize',
        ],
      }),
    )
  })

  it('rejects current, future, and unplanned checkpoint reads before ledger I/O', async () => {
    for (const operationKey of ['generate-angles', 'finalize', 'not-planned']) {
      const command = pipelineCommand('generate-angles')
      const effectLedger = ledger()
      ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
      ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({
          kind: 'claimed',
          effect: {
            ...claimed('generate_full_pipeline').effect,
            toolCallId: 'pipeline-call',
            canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
          },
          operation: {
            ...operation(),
            operationKey: 'generate-angles',
          },
        })
      const { dependencies } = executorDeps({
        ledger: effectLedger,
        handlers: {
          generate_full_pipeline: vi.fn(async (context: unknown) => {
            const effects = (context as {
              effects: {
                getPriorCheckpoint?(key: string): Promise<Record<string, unknown>>
              }
            }).effects
            await effects.getPriorCheckpoint?.(operationKey)
            return { state: 'succeeded' as const, result: { ignored: true } }
          }),
        },
      })

      await expect(executeAgentEffectCommand(command, dependencies))
        .rejects.toMatchObject({ code: 'INVALID_HANDLER_RESULT' })
      expect(effectLedger.claimEffectOperationCommand).toHaveBeenCalledTimes(1)
    }
  })

  /**
   * ENG-193 made pipeline checkpoints STRIP unknown keys instead of rejecting them, because the real
   * `createDefaultContentPipelineOperations` returns carry working payloads and `.strict()` left every
   * fenced op unsettled. This test asserted the OLD contract (reject) and had been red on main ever
   * since, which left the invariant it actually protects unowned. That invariant is unchanged and is
   * what it asserts now: a raw provider payload must never reach the ledger. The strip is logged by
   * KEY NAME ONLY — logging the values would recreate the leak the strip exists to prevent — so a
   * handler quietly handing over provider junk stays visible instead of being silently normalised.
   */
  it('strips raw provider payloads out of the checkpoint and logs the dropped key names', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const command = pipelineCommand('prepare')
      const effectLedger = ledger()
      ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
      ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({
          ...commandResult(claimed('generate_full_pipeline')),
          effect: {
            ...claimed('generate_full_pipeline').effect,
            toolCallId: 'pipeline-call',
            canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
          },
          operation: {
            ...operation(),
            operationKey: 'prepare',
          },
        })
        .mockResolvedValue({
          kind: 'replay_succeeded',
          effect: {
            ...claimed('generate_full_pipeline').effect,
            toolCallId: 'pipeline-call',
            canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
            state: 'claimed',
            safeResult: null,
          },
          operation: {
            ...operation('succeeded', { runId: 'run-1' }),
            operationKey: 'prepare',
          },
        })
      const { dependencies } = executorDeps({
        ledger: effectLedger,
        handlers: {
          generate_full_pipeline: vi.fn(async (context: unknown) => {
            const effects = (context as {
              effects?: { markSucceeded(checkpoint: unknown): Promise<void> }
            }).effects
            await effects?.markSucceeded({
              runId: 'run-1',
              id: 'provider-1',
              status: 'completed',
              output: { internal: true },
              usage: { credits: 1 },
            })
            return { state: 'succeeded' as const, result: { ignored: true } }
          }),
        },
      })

      await executeAgentEffectCommand(command, dependencies)

      expect(effectLedger.completeOperation).toHaveBeenCalledWith(expect.objectContaining({
        newState: 'succeeded',
        safeResult: { runId: 'run-1' },
      }))
      const logged = warn.mock.calls.flat().map((entry) => JSON.stringify(entry)).join(' ')
      expect(logged).toContain('output')
      expect(logged).toContain('usage')
      expect(logged).toContain('generate_full_pipeline')
      expect(logged).toContain('prepare')
      // Key names only. The values behind them are exactly what must not escape.
      expect(logged).not.toContain('provider-1')
      expect(logged).not.toContain('credits')
      expect(logged).not.toContain('"internal"')
    } finally {
      warn.mockRestore()
    }
  })

  it('stays quiet when only intentional pipeline working-payload keys are stripped', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const command = pipelineCommand('build-storyboard')
      const effectLedger = ledger()
      ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
      ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({
          ...commandResult(claimed('generate_full_pipeline')),
          effect: {
            ...claimed('generate_full_pipeline').effect,
            toolCallId: 'pipeline-call',
            canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
          },
          operation: {
            ...operation(),
            operationKey: 'build-storyboard',
          },
        })
        .mockResolvedValue({
          kind: 'replay_succeeded',
          effect: {
            ...claimed('generate_full_pipeline').effect,
            toolCallId: 'pipeline-call',
            canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
            state: 'claimed',
            safeResult: null,
          },
          operation: {
            ...operation('succeeded', { runId: 'run-1', storyboardId: 'storyboard-v1' }),
            operationKey: 'build-storyboard',
          },
        })
      const { dependencies } = executorDeps({
        ledger: effectLedger,
        handlers: {
          generate_full_pipeline: vi.fn(async (context: unknown) => {
            const effects = (context as {
              effects?: { markSucceeded(checkpoint: unknown): Promise<void> }
            }).effects
            await effects?.markSucceeded({
              runId: 'run-1',
              storyboardId: 'storyboard-v1',
              storyboardData: { scenes: [{ id: 's1', secret: 'provider-leak' }] },
            })
            return { state: 'succeeded' as const, result: { ignored: true } }
          }),
        },
      })

      await executeAgentEffectCommand(command, dependencies)

      expect(effectLedger.completeOperation).toHaveBeenCalledWith(expect.objectContaining({
        newState: 'succeeded',
        safeResult: { runId: 'run-1', storyboardId: 'storyboard-v1' },
      }))
      expect(warn.mock.calls).toEqual([])
    } finally {
      warn.mockRestore()
    }
  })

  it('rejects provider fields in handler failures before a ledger write', async () => {
    const effectLedger = ledger()
    const { dependencies } = executorDeps({
      ledger: effectLedger,
      handlers: {
        research_topic: vi.fn(async (context) => {
          await context.effects.markFailed({
            code: 'PROVIDER_FAILED',
            message: 'The provider rejected the request.',
            provider: {
              id: 'provider-1',
              status: 'failed',
              output: { private: true },
              usage: { credits: 1 },
            },
          })
          return { state: 'succeeded' as const, result: { ignored: true } }
        }),
      },
    })

    await expect(executeAgentEffectCommand(researchCommand, dependencies))
      .rejects.toMatchObject({ code: 'INVALID_HANDLER_RESULT' })
    expect(effectLedger.completeOperation).not.toHaveBeenCalled()
  })

  it('persists only the strict handler failure envelope', async () => {
    const effectLedger = ledger()
    const { dependencies } = executorDeps({
      ledger: effectLedger,
      handlers: {
        research_topic: vi.fn(async (context) => {
          await context.effects.markFailed({
            code: 'PROVIDER_FAILED',
            message: 'The provider rejected the request.',
            retryable: true,
            errorId: '11111111-1111-4111-8111-111111111111',
          })
          return { state: 'succeeded' as const, result: { ignored: true } }
        }),
      },
    })

    await expect(executeAgentEffectCommand(researchCommand, dependencies))
      .resolves.toMatchObject({ state: 'succeeded' })
    expect(effectLedger.completeOperation).toHaveBeenCalledWith(expect.objectContaining({
      newState: 'failed',
      safeError: {
        code: 'PROVIDER_FAILED',
        message: 'The provider rejected the request.',
        retryable: true,
        errorId: '11111111-1111-4111-8111-111111111111',
      },
    }))
  })

  it('rejects provider fields in handler cancellation errors before a ledger write', async () => {
    const effectLedger = ledger()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ...commandResult(claimed()),
        operation: operation('cancel_requested'),
      })
    const { dependencies } = executorDeps({
      ledger: effectLedger,
      handlers: {
        research_topic: vi.fn(async (context) => {
          await context.effects.markCancelled({
            code: 'CANCELLED',
            provider: {
              id: 'provider-1',
              status: 'cancelled',
              output: { private: true },
              usage: { credits: 1 },
            },
          })
          return { state: 'succeeded' as const, result: { ignored: true } }
        }),
      },
    })

    await expect(executeAgentEffectCommand(researchCommand, dependencies))
      .rejects.toMatchObject({ code: 'INVALID_HANDLER_RESULT' })
    expect(effectLedger.completeOperation).not.toHaveBeenCalled()
  })

  it('requires explicit parent finalization when the final child replays succeeded', async () => {
    const command = pipelineCommand('finalize')
    const effectLedger = ledger()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        kind: 'replay_succeeded',
        effect: {
          ...claimed('generate_full_pipeline').effect,
          toolCallId: 'pipeline-call',
          canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
          state: 'claimed',
          safeResult: null,
        },
        operation: {
          ...operation('succeeded', {
            runId: 'run-1',
            contentOutputId: 'content-1',
          }),
          operationKey: 'finalize',
        },
      })
    const { dependencies, handler } = executorDeps({
      ledger: effectLedger,
      handlers: { generate_full_pipeline: vi.fn() },
    })

    await expect(executeAgentEffectCommand(command, dependencies))
      .rejects.toMatchObject({ code: 'EFFECT_RECONCILIATION_REQUIRED' })
    expect(handler).not.toHaveBeenCalled()
  })

  it('requires explicit parent finalization after a fresh final-child handler', async () => {
    const command = pipelineCommand('finalize')
    const effectLedger = ledger()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ...commandResult(claimed('generate_full_pipeline')),
        effect: {
          ...claimed('generate_full_pipeline').effect,
          toolCallId: 'pipeline-call',
          canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
        },
        operation: {
          ...operation(),
          operationKey: 'finalize',
        },
      })
      .mockResolvedValueOnce({
        kind: 'replay_succeeded',
        effect: {
          ...claimed('generate_full_pipeline').effect,
          toolCallId: 'pipeline-call',
          canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
          state: 'claimed',
        },
        operation: {
          ...operation('succeeded', {
            runId: 'run-1',
            contentOutputId: 'content-1',
          }),
          operationKey: 'finalize',
        },
      })
    const { dependencies } = executorDeps({
      ledger: effectLedger,
      handlers: {
        generate_full_pipeline: vi.fn(async () => ({
          state: 'succeeded' as const,
          result: { ignored: true },
        })),
      },
    })

    await expect(executeAgentEffectCommand(command, dependencies))
      .rejects.toMatchObject({ code: 'EFFECT_RECONCILIATION_REQUIRED' })
  })

  it('allows the final handler to complete its child and explicitly finalize the parent', async () => {
    const command = pipelineCommand('finalize')
    const finalResult = {
      success: true,
      data: {
        runId: 'run-1',
        format: 'text',
        reviewStatus: 'draft',
        article: 'Briefing',
        gatedForApproval: false,
      },
    }
    const effectLedger = ledger()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ...commandResult(claimed('generate_full_pipeline')),
        effect: {
          ...claimed('generate_full_pipeline').effect,
          toolCallId: 'pipeline-call',
          canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
        },
        operation: {
          ...operation(),
          operationKey: 'finalize',
        },
      })
      .mockResolvedValueOnce({
        kind: 'replay_succeeded',
        effect: {
          ...claimed('generate_full_pipeline').effect,
          toolCallId: 'pipeline-call',
          canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
          state: 'succeeded',
          safeResult: finalResult,
        },
        operation: {
          ...operation('succeeded', {
            runId: 'run-1',
            contentOutputId: 'content-1',
          }),
          operationKey: 'finalize',
        },
      })
    const { dependencies } = executorDeps({
      ledger: effectLedger,
      handlers: {
        generate_full_pipeline: vi.fn(async (context) => {
          await context.effects.markSucceeded({
            runId: 'run-1',
            contentOutputId: 'content-1',
          })
          await context.effects.finalize({
            ...finalResult,
            data: {
              ...finalResult.data,
              output: { raw: true },
              usage: { tokens: 1_000 },
            },
            providerRequestId: 'provider-request-1',
          })
          return { state: 'succeeded' as const, result: { ignored: true } }
        }),
      },
    })

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let warnings: unknown[][] = []
    try {
      await expect(executeAgentEffectCommand(command, dependencies)).resolves.toMatchObject({
        state: 'succeeded',
        result: finalResult,
      })
      warnings = warn.mock.calls
    } finally {
      warn.mockRestore()
    }
    expect(warnings).toEqual([])
    expect(effectLedger.finalizeEffectCommand).toHaveBeenCalledWith({
      effectId: EFFECT_ID,
      parentClaimToken: CLAIM_TOKEN,
      safeResult: finalResult,
    })
  })

  it('rejects a raw final provider payload before the parent finalization RPC', async () => {
    const command = pipelineCommand('finalize')
    const effectLedger = ledger()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>).mockReset()
    ;(effectLedger.claimEffectOperationCommand as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ...commandResult(claimed('generate_full_pipeline')),
        effect: {
          ...claimed('generate_full_pipeline').effect,
          toolCallId: 'pipeline-call',
          canonicalArgsHash: hashEffectArgs(pipelineArgs, 1),
        },
        operation: {
          ...operation(),
          operationKey: 'finalize',
        },
      })
    const { dependencies } = executorDeps({
      ledger: effectLedger,
      handlers: {
        generate_full_pipeline: vi.fn(async (context) => {
          await context.effects.markSucceeded({
            runId: 'run-1',
            contentOutputId: 'content-1',
          })
          await context.effects.finalize({
            id: 'provider-1',
            status: 'completed',
            output: { private: true },
            usage: { credits: 1 },
          })
          return { state: 'succeeded' as const, result: { ignored: true } }
        }),
      },
    })

    await expect(executeAgentEffectCommand(command, dependencies))
      .rejects.toMatchObject({ code: 'INVALID_HANDLER_RESULT' })
    expect(effectLedger.finalizeEffectCommand).not.toHaveBeenCalled()
  })

  it('uses one stable executor owner while handing sequential operation commands forward', async () => {
    const args = pipelineArgs
    const commands: AgentEffectCommand[] = [
      {
        version: 1,
        taskId: TASK_ID,
        toolCallId: 'pipeline-call',
        toolName: 'generate_full_pipeline',
        toolVersion: 1,
        operationKey: 'prepare',
        args,
      },
      {
        version: 1,
        taskId: TASK_ID,
        toolCallId: 'pipeline-call',
        toolName: 'generate_full_pipeline',
        toolVersion: 1,
        operationKey: 'generate-angles',
        args,
      },
    ]
    const safeResults = {
      prepare: { runId: 'run-1' },
      'generate-angles': { runId: 'run-1', angleIds: ['angle-1'] },
    }
    const effect = {
      ...claimed('generate_full_pipeline').effect,
      toolCallId: 'pipeline-call',
      toolName: 'generate_full_pipeline',
      canonicalArgsHash: hashEffectArgs(args, 1),
    }
    const claimCommand = vi.fn(async (input: {
      operationKey: string
      priorOperationKeys: readonly string[]
      claimOwner: string
    }) => {
      const isObservation = claimCommand.mock.calls
        .filter(([call]) => call.operationKey === input.operationKey).length % 2 === 0
      const index = input.operationKey === 'prepare' ? 1 : 2
      return isObservation
        ? {
            kind: 'replay_succeeded' as const,
            effect: { ...effect, state: 'claimed' as const },
            operation: {
              ...operation(
                'succeeded',
                safeResults[input.operationKey as keyof typeof safeResults],
              ),
              id: `${index}0000000-0000-4000-8000-000000000008`,
              operationKey: input.operationKey,
            },
          }
        : {
            kind: 'claimed' as const,
            effect: {
              ...effect,
              claimToken: `${index}0000000-0000-4000-8000-000000000005`,
            },
            operation: {
              ...operation(),
              id: `${index}0000000-0000-4000-8000-000000000008`,
              operationKey: input.operationKey,
              claimToken: `${index}0000000-0000-4000-8000-000000000009`,
            },
          }
    })
    const effectLedger = {
      ...ledger(),
      claimEffectOperationCommand: claimCommand,
    } as AgentEffectLedger
    const { dependencies } = executorDeps({
      claimOwner: undefined,
      ledger: effectLedger,
      handlers: {
        generate_full_pipeline: vi.fn(async () => ({
          state: 'succeeded' as const,
          result: { ignored: true },
        })),
      },
    })

    for (const command of commands) {
      await expect(executeAgentEffectCommand(command, dependencies))
        .resolves.toMatchObject({
          state: 'succeeded',
          result: safeResults[command.operationKey as keyof typeof safeResults],
        })
    }
    const acquisitions = claimCommand.mock.calls.map(([input]) => input)
    expect(acquisitions[0]).toMatchObject({ priorOperationKeys: [] })
    expect(acquisitions[2]).toMatchObject({ priorOperationKeys: ['prepare'] })
    expect(new Set(acquisitions.map((input) => input.claimOwner))).toHaveLength(1)
    expect(acquisitions[0].claimOwner).toMatch(
      new RegExp(`^agent-effect-executor:${TASK_ID}:`),
    )
  })

  it.each([
    ['database', {
      loadTask: vi.fn(async () => {
        throw new Error('postgres-password')
      }),
    }],
    ['ledger', {
      ledger: {
        ...ledger(),
        claimEffectOperationCommand: vi.fn(async () => {
          throw new Error('ledger-secret')
        }),
      } as AgentEffectLedger,
    }],
  ])('wraps %s failures without leaking internal values', async (_name, overrides) => {
    const { dependencies } = executorDeps(overrides)
    let thrown: unknown
    try {
      await executeAgentEffectCommand(researchCommand, dependencies)
    } catch (error) {
      thrown = error
    }
    const message = thrown instanceof Error ? thrown.message : String(thrown)
    expect(message).not.toMatch(/postgres-password|ledger-secret/)
  })
})

function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request('https://executor.example/api/internal/agent-effects', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('internal agent effect command route', () => {
  it('the carousel render lease fits under the route ceiling with room to settle (ENG-729)', () => {
    // The render is sized to spend its whole lease; a route trimmed under it kills the paint and
    // strands the variant. A minute of room for uploads, the checkpoint and the response.
    expect(RENDER_CAROUSEL_LEASE_SECONDS).toBeLessThanOrEqual(maxDuration - 60)
  })

  it('uses the shared default executor after authenticating and parsing', async () => {
    defaultExecutorMocks.executeDefaultAgentEffectCommand.mockResolvedValueOnce({
      version: 1,
      ok: true,
      state: 'submitted',
      effectId: EFFECT_ID,
      replayed: false,
    })

    const response = await handleAgentEffectRequest(request(researchCommand), {
      verifyRequest: vi.fn(async () => ({ subject: 'allowed' }) as never),
    })

    expect(response.status).toBe(200)
    expect(defaultExecutorMocks.executeDefaultAgentEffectCommand)
      .toHaveBeenCalledWith(researchCommand)
  })

  it('authenticates before parsing or executing', async () => {
    const execute = vi.fn()
    const response = await handleAgentEffectRequest(request(researchCommand), {
      verifyRequest: vi.fn(async () => {
        throw new AgentEffectOidcError('UNAUTHORIZED')
      }),
      execute,
    })
    expect(response.status).toBe(401)
    expect(execute).not.toHaveBeenCalled()
  })

  it.each([
    ['malformed JSON', '{bad'],
    ['unknown command field', { ...researchCommand, workspaceId: WORKSPACE_ID }],
    ['oversized body', JSON.stringify({ ...researchCommand, args: { topic: 'x'.repeat(70_000) } })],
  ])('rejects %s', async (_name, body) => {
    const execute = vi.fn()
    const response = await handleAgentEffectRequest(request(body), {
      verifyRequest: vi.fn(async () => ({ subject: 'allowed' }) as never),
      execute,
    })
    expect(response.status).toBe(400)
    expect(execute).not.toHaveBeenCalled()
  })

  it('returns only a strict versioned executor response', async () => {
    const execute = vi.fn(async () => ({
      version: 1 as const,
      ok: true as const,
      state: 'submitted' as const,
      effectId: EFFECT_ID,
      replayed: false,
    }))
    const response = await handleAgentEffectRequest(request(researchCommand), {
      verifyRequest: vi.fn(async () => ({ subject: 'allowed' }) as never),
      execute,
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(await execute.mock.results[0]?.value)
  })
})

describe('agent effect health route', () => {
  it('authenticates and returns no provider or secret data', async () => {
    const response = await handleAgentEffectHealthRequest(
      new Request('https://executor.example/api/internal/agent-effects/health'),
      {
        verifyRequest: vi.fn(async () => ({ subject: 'allowed' }) as never),
        env: {
          A47_DEPLOYMENT_ROLE: 'agent-effect-executor',
          VERCEL_GIT_COMMIT_SHA: 'build-123',
          PROVIDER_SECRET: 'must-not-leak',
        },
      },
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      role: 'agent-effect-executor',
      protocolVersion: 1,
      buildId: 'build-123',
    })
  })
})
