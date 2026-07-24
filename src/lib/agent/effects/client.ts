import { isIP } from 'node:net'
import { getVercelOidcToken } from '@vercel/oidc'

import { getAgentToolRegistration } from '@/lib/agent/tool-registry'

import {
  MAX_AGENT_EFFECT_RESPONSE_BYTES,
  agentEffectCommandSchema,
  agentEffectResponseSchema,
  type AgentEffectCommand,
  type AgentEffectSuccessResponse,
} from './command-contracts'

type ClientEnvironment = Record<string, string | undefined>
type LocalEffectExecutor = (
  input: AgentEffectCommand,
) => Promise<AgentEffectSuccessResponse>

export type AgentEffectClientErrorCode =
  | 'CLIENT_MISCONFIGURED'
  | 'EXECUTOR_AUTH_FAILED'
  | 'EXECUTOR_TIMEOUT'
  | 'EXECUTOR_UNAVAILABLE'
  | 'INVALID_EXECUTOR_RESPONSE'
  | 'EXECUTOR_REJECTED'
  | (string & {})

export class AgentEffectClientError extends Error {
  constructor(
    readonly code: AgentEffectClientErrorCode,
    readonly status = 0,
    readonly errorId?: string,
    readonly retryable = false,
  ) {
    const messages: Record<AgentEffectClientErrorCode, string> = {
      CLIENT_MISCONFIGURED: 'Agent effect client is not configured.',
      EXECUTOR_AUTH_FAILED: 'Agent effect identity could not be created.',
      EXECUTOR_TIMEOUT: 'Agent effect executor timed out.',
      EXECUTOR_UNAVAILABLE: 'Agent effect executor is unavailable.',
      INVALID_EXECUTOR_RESPONSE: 'Agent effect executor returned an invalid response.',
      EXECUTOR_REJECTED: 'Agent effect executor rejected the command.',
    }
    super(messages[code as keyof typeof messages] ?? 'Agent effect executor rejected the command.')
    this.name = 'AgentEffectClientError'
  }
}

function clientConfig(env: ClientEnvironment): {
  endpoint: string
  audience: string
} {
  if (env.A47_DEPLOYMENT_ROLE !== 'control-plane') {
    throw new AgentEffectClientError('CLIENT_MISCONFIGURED')
  }
  const audience = env.AGENT_EFFECT_EXECUTOR_AUDIENCE
  const rawUrl = env.AGENT_EFFECT_EXECUTOR_URL
  if (
    !audience
    || audience.length > 500
    || !/^[\x21-\x7e]+$/.test(audience)
    || !rawUrl
    || rawUrl.length > 2_000
  ) {
    throw new AgentEffectClientError('CLIENT_MISCONFIGURED')
  }
  let base: URL
  try {
    base = new URL(rawUrl)
  } catch {
    throw new AgentEffectClientError('CLIENT_MISCONFIGURED')
  }
  const hostname = base.hostname.toLowerCase().replace(/\.+$/, '')
  const allowedHosts = new Set(
    (env.AGENT_EFFECT_EXECUTOR_ALLOWED_HOSTS ?? '')
      .split(',')
      .map((host) => host.trim().toLowerCase().replace(/\.+$/, ''))
      .filter(Boolean),
  )
  const trustedVercelDeployment = hostname.endsWith('.vercel.app')
  if (
    base.protocol !== 'https:'
    || Boolean(base.username)
    || Boolean(base.password)
    || (base.pathname !== '/' && base.pathname !== '')
    || Boolean(base.search)
    || Boolean(base.hash)
    || isIP(hostname.replace(/^\[|\]$/g, '')) !== 0
    || !hostname.includes('.')
    || hostname === 'localhost'
    || hostname.endsWith('.localhost')
    || hostname.endsWith('.local')
    || hostname.endsWith('.internal')
    || (!allowedHosts.has(hostname) && !trustedVercelDeployment)
  ) {
    throw new AgentEffectClientError('CLIENT_MISCONFIGURED')
  }
  base.hostname = hostname
  return {
    endpoint: new URL('/api/internal/agent-effects', base).toString(),
    audience,
  }
}

async function readBoundedText(response: Response): Promise<string> {
  const contentLength = response.headers.get('content-length')
  if (
    contentLength
    && (!/^\d+$/.test(contentLength)
      || Number(contentLength) > MAX_AGENT_EFFECT_RESPONSE_BYTES)
  ) {
    throw new AgentEffectClientError('INVALID_EXECUTOR_RESPONSE')
  }
  if (!response.body) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ''
  while (true) {
    const chunk = await reader.read()
    if (chunk.done) break
    bytes += chunk.value.byteLength
    if (bytes > MAX_AGENT_EFFECT_RESPONSE_BYTES) {
      await reader.cancel()
      throw new AgentEffectClientError('INVALID_EXECUTOR_RESPONSE')
    }
    text += decoder.decode(chunk.value, { stream: true })
  }
  return text + decoder.decode()
}

function validateSuccessResponse(
  raw: unknown,
  registration: {
    safeOutputSchema: {
      safeParse(value: unknown):
        | { success: true; data: unknown }
        | { success: false }
    }
  },
): AgentEffectSuccessResponse {
  const parsed = agentEffectResponseSchema.safeParse(raw)
  if (!parsed.success || !parsed.data.ok) {
    throw new AgentEffectClientError('INVALID_EXECUTOR_RESPONSE')
  }
  if (parsed.data.state === 'succeeded') {
    const output = registration.safeOutputSchema.safeParse(parsed.data.result)
    if (!output.success) {
      throw new AgentEffectClientError('INVALID_EXECUTOR_RESPONSE')
    }
    return { ...parsed.data, result: output.data }
  }
  return parsed.data
}

export async function sendAgentEffectCommand(
  input: AgentEffectCommand,
  options: {
    env?: ClientEnvironment
    fetchImpl?: typeof fetch
    localExecute?: LocalEffectExecutor
    timeoutMs?: number
  } = {},
): Promise<AgentEffectSuccessResponse> {
  const command = agentEffectCommandSchema.safeParse(input)
  if (!command.success) throw new AgentEffectClientError('CLIENT_MISCONFIGURED')
  const registration = getAgentToolRegistration(command.data.toolName)
  if (!registration) throw new AgentEffectClientError('CLIENT_MISCONFIGURED')

  const env = options.env ?? process.env
  if (!env.AGENT_EFFECT_EXECUTOR_URL?.trim()) {
    if (
      env.A47_DEPLOYMENT_ROLE
      && env.A47_DEPLOYMENT_ROLE !== 'control-plane'
    ) {
      throw new AgentEffectClientError('CLIENT_MISCONFIGURED')
    }
    try {
      const execute = options.localExecute
        ?? (await import('./default-executor')).executeDefaultAgentEffectCommand
      return validateSuccessResponse(
        await execute(command.data),
        registration,
      )
    } catch (error) {
      if (error instanceof AgentEffectClientError) throw error
      const { AgentEffectExecutorError } = await import('./executor')
      if (error instanceof AgentEffectExecutorError) {
        throw new AgentEffectClientError(
          error.code,
          error.status,
          error.errorId,
          error.status === 429
            || error.status >= 500
            || error.code === 'EFFECT_BUSY',
        )
      }
      throw new AgentEffectClientError('EXECUTOR_REJECTED')
    }
  }

  const config = clientConfig(env)
  let token: string
  try {
    token = await getVercelOidcToken({ audience: config.audience })
  } catch {
    throw new AgentEffectClientError('EXECUTOR_AUTH_FAILED')
  }
  if (!token || token.length > 16 * 1024 || /[\s,]/.test(token)) {
    throw new AgentEffectClientError('EXECUTOR_AUTH_FAILED')
  }

  const timeoutMs = options.timeoutMs ?? registration.timeoutMs
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 300_000) {
    throw new AgentEffectClientError('CLIENT_MISCONFIGURED')
  }
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  let response: Response
  try {
    response = await (options.fetchImpl ?? fetch)(config.endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        authorization: `Bearer ${token}`,
        'x-vercel-trusted-oidc-idp-token': token,
        'content-type': 'application/json',
      },
      body: JSON.stringify(command.data),
      signal: controller.signal,
    })
  } catch {
    throw new AgentEffectClientError(
      controller.signal.aborted ? 'EXECUTOR_TIMEOUT' : 'EXECUTOR_UNAVAILABLE',
    )
  } finally {
    clearTimeout(timeout)
  }

  if (response.redirected || response.status >= 300) {
    if (response.redirected || response.status < 400) {
      throw new AgentEffectClientError('EXECUTOR_REJECTED', response.status)
    }
    try {
      const contentType = response.headers.get('content-type') ?? ''
      if (!/^application\/json(?:\s*;|$)/i.test(contentType)) throw new Error()
      const parsed = agentEffectResponseSchema.safeParse(
        JSON.parse(await readBoundedText(response)),
      )
      if (!parsed.success || parsed.data.ok) throw new Error()
      throw new AgentEffectClientError(
        parsed.data.error.code,
        response.status,
        parsed.data.error.errorId,
        parsed.data.error.retryable,
      )
    } catch (error) {
      if (error instanceof AgentEffectClientError
        && error.code !== 'INVALID_EXECUTOR_RESPONSE') throw error
      throw new AgentEffectClientError(
        response.status === 401 ? 'EXECUTOR_AUTH_FAILED' : 'EXECUTOR_REJECTED',
        response.status,
        undefined,
        response.status === 429 || response.status >= 500,
      )
    }
  }
  const contentType = response.headers.get('content-type') ?? ''
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    throw new AgentEffectClientError('INVALID_EXECUTOR_RESPONSE')
  }
  let raw: unknown
  try {
    raw = JSON.parse(await readBoundedText(response))
  } catch (error) {
    if (error instanceof AgentEffectClientError) throw error
    throw new AgentEffectClientError('INVALID_EXECUTOR_RESPONSE')
  }
  return validateSuccessResponse(raw, registration)
}
