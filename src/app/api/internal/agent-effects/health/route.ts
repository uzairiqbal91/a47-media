import { AGENT_EFFECT_PROTOCOL_VERSION } from '@/lib/agent/effects/command-contracts'
import {
  AgentEffectOidcError,
  verifyAgentEffectRequest,
  type VerifiedAgentEffectIdentity,
} from '@/lib/agent/effects/oidc'

export const runtime = 'nodejs'

type HealthEnvironment = Record<string, string | undefined>

function safeBuildId(env: HealthEnvironment): string {
  const candidate = env.VERCEL_GIT_COMMIT_SHA ?? env.VERCEL_DEPLOYMENT_ID
  if (!candidate || !/^[A-Za-z0-9._-]{1,200}$/.test(candidate)) return 'unknown'
  return candidate
}

export async function handleAgentEffectHealthRequest(
  request: Request,
  options: {
    verifyRequest?: (request: Request) => Promise<VerifiedAgentEffectIdentity>
    env?: HealthEnvironment
  } = {},
): Promise<Response> {
  try {
    await (options.verifyRequest ?? verifyAgentEffectRequest)(request)
  } catch (error) {
    const oidcError = error instanceof AgentEffectOidcError
      ? error
      : new AgentEffectOidcError('UNAUTHORIZED')
    return Response.json(
      { error: oidcError.message },
      {
        status: oidcError.status,
        headers: { 'cache-control': 'no-store' },
      },
    )
  }
  const env = options.env ?? process.env
  if (env.A47_DEPLOYMENT_ROLE !== 'agent-effect-executor') {
    return Response.json(
      { error: 'Executor is not configured' },
      { status: 503, headers: { 'cache-control': 'no-store' } },
    )
  }
  return Response.json(
    {
      role: 'agent-effect-executor',
      protocolVersion: AGENT_EFFECT_PROTOCOL_VERSION,
      buildId: safeBuildId(env),
    },
    {
      status: 200,
      headers: {
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    },
  )
}

export async function GET(request: Request): Promise<Response> {
  return handleAgentEffectHealthRequest(request)
}
