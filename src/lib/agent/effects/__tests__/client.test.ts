import { beforeEach, describe, expect, it, vi } from 'vitest'

const oidc = vi.hoisted(() => ({
  getVercelOidcToken: vi.fn(),
}))

vi.mock('@vercel/oidc', () => ({
  getVercelOidcToken: oidc.getVercelOidcToken,
}))

import {
  AgentEffectClientError,
  sendAgentEffectCommand,
} from '../client'
import { AgentEffectExecutorError } from '../executor'
import {
  AGENT_EFFECT_PROTOCOL_VERSION,
  agentEffectCommandSchema,
} from '../command-contracts'

const TASK_ID = '10000000-0000-4000-8000-000000000001'
const EFFECT_ID = '20000000-0000-4000-8000-000000000002'
const TOKEN = 'header.payload.signature'
const AUDIENCE = 'urn:a47:agent-effect-executor'

const command = {
  version: AGENT_EFFECT_PROTOCOL_VERSION,
  taskId: TASK_ID,
  toolCallId: 'call-1',
  toolName: 'research_topic',
  toolVersion: 1,
  operationKey: 'research',
  args: { topic: 'Malaysia energy policy' },
} as const

const persistCommand = {
  ...command,
  operationKey: 'persist_article',
} as const

/** Intermediate research op returns a projected checkpoint, not the final tool output. */
const researchCheckpointResponse = {
  version: AGENT_EFFECT_PROTOCOL_VERSION,
  ok: true,
  state: 'succeeded',
  effectId: EFFECT_ID,
  replayed: false,
  result: {
    articleId: 'article-1',
    sourceIds: ['source-1'],
    researchPosture: 'current_news',
  },
} as const

const legacyResearchCheckpointResponse = {
  ...researchCheckpointResponse,
  result: {
    articleId: 'article-1',
    sourceIds: ['source-1'],
  },
} as const

const finalSuccessResponse = {
  version: AGENT_EFFECT_PROTOCOL_VERSION,
  ok: true,
  state: 'succeeded',
  effectId: EFFECT_ID,
  replayed: false,
  result: {
    success: true,
    data: {
      article_id: 'article-1',
      title: 'Energy policy',
      summary: 'Summary',
      source_count: 0,
      sources: [],
    },
  },
} as const

const clientEnv = {
  A47_DEPLOYMENT_ROLE: 'control-plane',
  AGENT_EFFECT_EXECUTOR_URL: 'https://agent-effects.example',
  AGENT_EFFECT_EXECUTOR_ALLOWED_HOSTS: 'agent-effects.example',
  AGENT_EFFECT_EXECUTOR_AUDIENCE: AUDIENCE,
}

beforeEach(() => {
  vi.restoreAllMocks()
  oidc.getVercelOidcToken.mockReset()
  oidc.getVercelOidcToken.mockResolvedValue(TOKEN)
})

describe('agent effect command contract', () => {
  it('does not accept actor or workspace as command authority', () => {
    expect(agentEffectCommandSchema.safeParse({
      ...command,
      actorUserId: '30000000-0000-4000-8000-000000000003',
    }).success).toBe(false)
    expect(agentEffectCommandSchema.safeParse({
      ...command,
      workspaceId: '40000000-0000-4000-8000-000000000004',
    }).success).toBe(false)
  })

  it('rejects unsupported protocol versions and oversized arguments', () => {
    expect(agentEffectCommandSchema.safeParse({ ...command, version: 2 }).success).toBe(false)
    expect(agentEffectCommandSchema.safeParse({
      ...command,
      args: { topic: 'x'.repeat(70_000) },
    }).success).toBe(false)
  })

  it('preserves the exact nonblank tool call identity', () => {
    const exact = agentEffectCommandSchema.parse({ ...command, toolCallId: ' call-1 ' })
    expect(exact.toolCallId).toBe(' call-1 ')
    expect(agentEffectCommandSchema.safeParse({ ...command, toolCallId: '   ' }).success)
      .toBe(false)
  })
})

describe('control-plane effect client', () => {
  it.each([
    ['an unset role', {}],
    ['the control-plane role', { A47_DEPLOYMENT_ROLE: 'control-plane' }],
  ])('executes effects in-process with %s when no executor URL is configured', async (
    _name,
    env,
  ) => {
    const fetchImpl = vi.fn()
    const localExecute = vi.fn(async () => researchCheckpointResponse)

    await expect(sendAgentEffectCommand(command, {
      env,
      fetchImpl,
      localExecute,
    })).resolves.toEqual(researchCheckpointResponse)

    expect(localExecute).toHaveBeenCalledWith(command)
    expect(oidc.getVercelOidcToken).not.toHaveBeenCalled()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('does not allow an executor-role deployment to invoke embedded effects', async () => {
    const localExecute = vi.fn(async () => researchCheckpointResponse)

    await expect(sendAgentEffectCommand(command, {
      env: { A47_DEPLOYMENT_ROLE: 'agent-effect-executor' },
      localExecute,
    })).rejects.toMatchObject({ code: 'CLIENT_MISCONFIGURED' })

    expect(localExecute).not.toHaveBeenCalled()
  })

  it('does not downgrade partial remote configuration to embedded execution', async () => {
    const localExecute = vi.fn(async () => researchCheckpointResponse)

    await expect(sendAgentEffectCommand(command, {
      env: {
        A47_DEPLOYMENT_ROLE: 'control-plane',
        AGENT_EFFECT_EXECUTOR_URL: 'https://agent-effects.example',
      },
      localExecute,
    })).rejects.toMatchObject({ code: 'CLIENT_MISCONFIGURED' })

    expect(localExecute).not.toHaveBeenCalled()
  })

  it('preserves embedded executor error metadata and retryability', async () => {
    const localExecute = vi.fn(async () => {
      throw new AgentEffectExecutorError('DATABASE_UNAVAILABLE', 503)
    })

    await expect(sendAgentEffectCommand(command, {
      env: {},
      localExecute,
    })).rejects.toMatchObject({
      code: 'DATABASE_UNAVAILABLE',
      status: 503,
      retryable: true,
    })
  })

  it('treats settled EXECUTION_FAILED as non-retryable so steps FatalError immediately', async () => {
    const localExecute = vi.fn(async () => {
      throw new AgentEffectExecutorError('EXECUTION_FAILED', 500)
    })

    await expect(sendAgentEffectCommand(command, {
      env: {},
      localExecute,
    })).rejects.toMatchObject({
      code: 'EXECUTION_FAILED',
      status: 500,
      retryable: false,
    })
  })

  it('sends one short-lived audience token in both headers with no redirects', async () => {
    const fetchImpl = vi.fn(async () => Response.json(researchCheckpointResponse))

    await expect(sendAgentEffectCommand(command, {
      env: clientEnv,
      fetchImpl,
    })).resolves.toEqual(researchCheckpointResponse)

    expect(oidc.getVercelOidcToken).toHaveBeenCalledWith({ audience: AUDIENCE })
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://agent-effects.example/api/internal/agent-effects',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        headers: expect.objectContaining({
          authorization: `Bearer ${TOKEN}`,
          'x-vercel-trusted-oidc-idp-token': TOKEN,
          'content-type': 'application/json',
        }),
        signal: expect.any(AbortSignal),
      }),
    )
  })

  it('uses the registered tool timeout when the caller does not override it', async () => {
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout')
    const fetchImpl = vi.fn(async () => Response.json(researchCheckpointResponse))

    await sendAgentEffectCommand(command, { env: clientEnv, fetchImpl })

    expect(timeoutSpy).toHaveBeenCalledWith(expect.any(Function), 180_000)
  })

  it('accepts a projected checkpoint for an intermediate multi-op result', async () => {
    const fetchImpl = vi.fn(async () => Response.json(researchCheckpointResponse))

    await expect(sendAgentEffectCommand(command, { env: clientEnv, fetchImpl }))
      .resolves.toEqual(researchCheckpointResponse)
  })

  it('accepts a pre-posture version-1 intermediate checkpoint on resume', async () => {
    const fetchImpl = vi.fn(async () => Response.json(legacyResearchCheckpointResponse))

    await expect(sendAgentEffectCommand(command, { env: clientEnv, fetchImpl }))
      .resolves.toEqual(legacyResearchCheckpointResponse)
  })

  it('rejects a final tool-output shape on an intermediate operation', async () => {
    const fetchImpl = vi.fn(async () => Response.json(finalSuccessResponse))

    await expect(sendAgentEffectCommand(command, { env: clientEnv, fetchImpl }))
      .rejects.toMatchObject({ code: 'INVALID_EXECUTOR_RESPONSE' })
  })

  it('accepts the strict safe output contract only on the final operation', async () => {
    const fetchImpl = vi.fn(async () => Response.json(finalSuccessResponse))

    await expect(sendAgentEffectCommand(persistCommand, { env: clientEnv, fetchImpl }))
      .resolves.toEqual(finalSuccessResponse)
  })

  it('rejects a succeeded final HTTP result outside the strict safe output contract', async () => {
    const fetchImpl = vi.fn(async () => Response.json({
      ...finalSuccessResponse,
      result: {
        ...finalSuccessResponse.result,
        data: {
          ...finalSuccessResponse.result.data,
          sources: [{
            url: 'https://example.com',
            title: 'Source',
            providerPayload: { raw: true },
          }],
        },
      },
    }))

    await expect(sendAgentEffectCommand(persistCommand, { env: clientEnv, fetchImpl }))
      .rejects.toMatchObject({ code: 'INVALID_EXECUTOR_RESPONSE' })
  })

  it('aborts a request at the explicit timeout', async () => {
    vi.useFakeTimers()
    const fetchImpl = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => new Promise<Response>(
      (_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      },
    ))
    const pending = sendAgentEffectCommand(command, {
      env: clientEnv,
      fetchImpl,
      timeoutMs: 100,
    })
    const rejection = expect(pending).rejects.toMatchObject({
      code: 'EXECUTOR_TIMEOUT',
      retryable: true,
    })

    await vi.advanceTimersByTimeAsync(101)
    await rejection
    vi.useRealTimers()
  })

  it.each([
    'http://agent-effects.example',
    'https://localhost',
    'https://127.0.0.1',
    'https://10.1.2.3',
    'https://169.254.169.254',
    'https://[::1]',
    'https://user:password@agent-effects.example',
    'https://agent-effects.example/path',
    'https://agent-effects.example?secret=value',
    'https://localhost.',
    'https://service.internal.',
    'https://unapproved.example',
  ])('rejects unsafe executor base URL %s before fetching a token', async (baseUrl) => {
    const fetchImpl = vi.fn()
    await expect(sendAgentEffectCommand(command, {
      env: { ...clientEnv, AGENT_EFFECT_EXECUTOR_URL: baseUrl },
      fetchImpl,
    })).rejects.toMatchObject({ code: 'CLIENT_MISCONFIGURED' })
    expect(oidc.getVercelOidcToken).not.toHaveBeenCalled()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('allows a trusted Vercel deployment hostname without a custom allowlist', async () => {
    const fetchImpl = vi.fn(async () => Response.json(researchCheckpointResponse))
    await expect(sendAgentEffectCommand(command, {
      env: {
        ...clientEnv,
        AGENT_EFFECT_EXECUTOR_URL: 'https://a47-effects-production.vercel.app',
        AGENT_EFFECT_EXECUTOR_ALLOWED_HOSTS: undefined,
      },
      fetchImpl,
    })).resolves.toEqual(researchCheckpointResponse)
  })

  it('surfaces only a validated versioned non-2xx executor error', async () => {
    const fetchImpl = vi.fn(async () => Response.json({
      version: 1,
      ok: false,
      error: {
        code: 'EFFECT_BUSY',
        message: 'The effect is already being executed.',
        errorId: '30000000-0000-4000-8000-000000000003',
        retryable: true,
      },
    }, { status: 409 }))

    await expect(sendAgentEffectCommand(command, { env: clientEnv, fetchImpl }))
      .rejects.toMatchObject({
        code: 'EFFECT_BUSY',
        status: 409,
        errorId: '30000000-0000-4000-8000-000000000003',
        retryable: true,
      })
  })

  it('includes the executor error code in the client error message', () => {
    const error = new AgentEffectClientError('INVALID_HANDLER_RESULT', 500)
    expect(error.message).toContain('INVALID_HANDLER_RESULT')
  })

  it('keeps malformed and oversized non-2xx responses generic', async () => {
    for (const response of [
      new Response('not-json', { status: 503, headers: { 'content-type': 'application/json' } }),
      new Response(JSON.stringify({ padding: 'x'.repeat(70_000) }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      }),
    ]) {
      await expect(sendAgentEffectCommand(command, {
        env: clientEnv,
        fetchImpl: vi.fn(async () => response),
      })).rejects.toMatchObject({
        code: 'EXECUTOR_REJECTED',
        status: 503,
        retryable: true,
      })
    }
  })

  it.each([
    ['redirect', new Response(null, { status: 307, headers: { location: 'https://other.example' } })],
    ['malformed JSON', new Response('{nope', { headers: { 'content-type': 'application/json' } })],
    ['wrong version', Response.json({ ...researchCheckpointResponse, version: 2 })],
    ['unversioned body', Response.json({ ok: true })],
    ['misleading content type', new Response(JSON.stringify(researchCheckpointResponse), {
      headers: { 'content-type': 'text/application/jsonfake' },
    })],
    ['oversized body', new Response(JSON.stringify({ padding: 'x'.repeat(70_000) }), {
      headers: { 'content-type': 'application/json' },
    })],
  ])('rejects %s responses', async (_name, response) => {
    const fetchImpl = vi.fn(async () => response)
    await expect(sendAgentEffectCommand(command, {
      env: clientEnv,
      fetchImpl,
    })).rejects.toBeInstanceOf(AgentEffectClientError)
  })

  it('never includes the OIDC token or executor response body in client errors', async () => {
    const providerSecret = 'provider-secret-must-not-leak'
    const fetchImpl = vi.fn(async () => new Response(
      JSON.stringify({ error: providerSecret, token: TOKEN }),
      { status: 500, headers: { 'content-type': 'application/json' } },
    ))

    let thrown: unknown
    try {
      await sendAgentEffectCommand(command, { env: clientEnv, fetchImpl })
    } catch (error) {
      thrown = error
    }
    const message = thrown instanceof Error ? thrown.message : String(thrown)
    expect(message).not.toContain(TOKEN)
    expect(message).not.toContain(providerSecret)
  })
})
