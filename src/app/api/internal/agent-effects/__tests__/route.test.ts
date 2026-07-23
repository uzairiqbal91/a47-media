import { describe, expect, it, vi } from 'vitest'

import {
  executeAgentEffectCommand,
  type AgentEffectExecutorDependencies,
} from '@/lib/agent/effects/executor'
import { hashEffectArgs } from '@/lib/agent/durable/canonical-effect-args'
import {
  EffectAlreadyClaimedError,
  type AgentEffectLedger,
  type EffectClaimResult,
} from '@/lib/agent/durable/effect-ledger'
import type { AgentToolName } from '@/lib/agent/tool-registry'
import {
  AGENT_EFFECT_PROTOCOL_VERSION,
  type AgentEffectCommand,
} from '@/lib/agent/effects/command-contracts'
import { AgentEffectOidcError } from '@/lib/agent/effects/oidc'
import { handleAgentEffectRequest } from '../route'
import { handleAgentEffectHealthRequest } from '../health/route'

const TASK_ID = '10000000-0000-4000-8000-000000000001'
const WORKSPACE_ID = '20000000-0000-4000-8000-000000000002'
const ACTOR_ID = '30000000-0000-4000-8000-000000000003'
const EFFECT_ID = '40000000-0000-4000-8000-000000000004'
const CLAIM_TOKEN = '50000000-0000-4000-8000-000000000005'
const APPROVAL_ID = '60000000-0000-4000-8000-000000000006'

const researchCommand: AgentEffectCommand = {
  version: AGENT_EFFECT_PROTOCOL_VERSION,
  taskId: TASK_ID,
  toolCallId: 'call-1',
  toolName: 'research_topic',
  toolVersion: 1,
  operationKey: 'research',
  args: { topic: 'Malaysia energy policy' },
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
      quotedCredits: 1,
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

function ledger(result: EffectClaimResult = claimed()): AgentEffectLedger {
  return {
    claimEffect: vi.fn(async () => result),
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
    expect(effectLedger.claimEffect).toHaveBeenCalledWith(expect.objectContaining({
      taskId: TASK_ID,
      toolCallId: 'call-1',
      toolName: 'research_topic',
      toolVersion: 1,
      args: { topic: 'Malaysia energy policy' },
      quotedCredits: 1,
    }))
    expect(effectLedger.claimEffect).toHaveBeenCalledWith(
      expect.not.objectContaining({ privateArgs: expect.anything() }),
    )
    expect(handler).toHaveBeenCalledAfter(effectLedger.claimEffect as ReturnType<typeof vi.fn>)
    expect(handler).toHaveBeenCalledWith(expect.objectContaining({
      task,
      workspaceId: WORKSPACE_ID,
      actorUserId: ACTOR_ID,
      maxCredits: 1,
      operationKey: 'research',
      privateArgAllowedFields: [],
      canonicalArgsHash: hashEffectArgs(researchCommand.args, 1),
    }))
  })

  it.each([
    ['unsupported tool version', { ...researchCommand, toolVersion: 2 }],
    ['unsupported operation', { ...researchCommand, operationKey: 'not-registered' }],
    ['invalid tool arguments', { ...researchCommand, args: { topic: 'x' } }],
  ])('rejects %s before a ledger claim', async (_name, command) => {
    const { dependencies, effectLedger, handler } = executorDeps()
    await expect(executeAgentEffectCommand(command, dependencies)).rejects.toBeDefined()
    expect(effectLedger.claimEffect).not.toHaveBeenCalled()
    expect(handler).not.toHaveBeenCalled()
  })

  it('rejects a disabled tool before the ledger claim', async () => {
    const secret = 'database-detail-must-not-leak'
    const { dependencies, effectLedger } = executorDeps({
      assertToolEnabled: vi.fn(async () => {
        throw new Error(secret)
      }),
    })
    let thrown: unknown
    try {
      await executeAgentEffectCommand(researchCommand, dependencies)
    } catch (error) {
      thrown = error
    }
    expect(thrown).toMatchObject({ code: 'TOOL_DISABLED' })
    expect(thrown instanceof Error ? thrown.message : String(thrown)).not.toContain(secret)
    expect(effectLedger.claimEffect).not.toHaveBeenCalled()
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
    expect(effectLedger.claimEffect).not.toHaveBeenCalled()
  })

  it('requires a current exact approval and enforces the registry credit cap', async () => {
    const command: AgentEffectCommand = {
      version: 1,
      taskId: TASK_ID,
      toolCallId: 'delete-call',
      toolName: 'delete_avatar',
      toolVersion: 1,
      operationKey: 'delete_asset',
      args: { avatar_id: 'avatar-1' },
    }
    const actionHash = hashEffectArgs(command.args, command.toolVersion)

    for (const approval of [
      { status: 'approved', actionHash, expiresAt: '2026-07-22T23:59:59.000Z', quotedMaxCredits: 0 },
      { status: 'approved', actionHash: 'wrong-hash', expiresAt: '2026-07-24T00:00:00.000Z', quotedMaxCredits: 0 },
      { status: 'pending', actionHash, expiresAt: '2026-07-24T00:00:00.000Z', quotedMaxCredits: 0 },
      { status: 'approved', actionHash, expiresAt: '2026-07-24T00:00:00.000Z', quotedMaxCredits: 1 },
    ]) {
      const { dependencies, effectLedger } = executorDeps({
        loadApproval: vi.fn(async () => ({
          id: APPROVAL_ID,
          workspaceId: WORKSPACE_ID,
          taskId: TASK_ID,
          toolCallId: 'delete-call',
          requestedBy: ACTOR_ID,
          decidedAt: '2026-07-22T20:00:00.000Z',
          ...approval,
        })),
        ledger: ledger(claimed('delete_avatar')),
        handlers: { delete_avatar: vi.fn() },
      })
      await expect(executeAgentEffectCommand(command, dependencies)).rejects.toBeDefined()
      expect(effectLedger.claimEffect).not.toHaveBeenCalled()
    }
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
      claimEffect: vi.fn(async () => {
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
          state: 'succeeded' as const,
          claimToken: undefined,
          safeResult: {
            success: true,
            data: {
              article_id: 'article-1',
              title: 'Energy policy',
              summary: 'Summary',
              source_count: 0,
              sources: [],
            },
          },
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

  it.each([
    ['database', {
      loadTask: vi.fn(async () => {
        throw new Error('postgres-password')
      }),
    }],
    ['ledger', {
      ledger: {
        ...ledger(),
        claimEffect: vi.fn(async () => {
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
