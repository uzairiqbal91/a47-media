import {
  createRemoteJWKSet,
  jwtVerify,
  type JWTVerifyGetKey,
} from 'jose'

const VERCEL_OIDC_JWKS = createRemoteJWKSet(
  new URL('https://oidc.vercel.com/.well-known/jwks'),
)
const TOKEN_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/
const MAX_OIDC_TOKEN_LENGTH = 16 * 1024

export type AgentEffectOidcErrorCode =
  | 'UNAUTHORIZED'
  | 'EXECUTOR_MISCONFIGURED'

export class AgentEffectOidcError extends Error {
  readonly status: number

  constructor(readonly code: AgentEffectOidcErrorCode) {
    super(code === 'UNAUTHORIZED' ? 'Unauthorized' : 'Executor is not configured')
    this.name = 'AgentEffectOidcError'
    this.status = code === 'UNAUTHORIZED' ? 401 : 503
  }
}

type OidcEnvironment = Record<string, string | undefined>

type VerifierConfig = Readonly<{
  audience: string
  issuer: string
  subject: string
  projectId: string
  environment: string
}>

function requiredConfig(
  env: OidcEnvironment,
  name: string,
  pattern: RegExp,
): string {
  const value = env[name]
  if (!value || value.length > 500 || !pattern.test(value)) {
    throw new AgentEffectOidcError('EXECUTOR_MISCONFIGURED')
  }
  return value
}

function verifierConfig(env: OidcEnvironment): VerifierConfig {
  if (env.A47_DEPLOYMENT_ROLE !== 'agent-effect-executor') {
    throw new AgentEffectOidcError('EXECUTOR_MISCONFIGURED')
  }
  const slugPattern = /^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$/
  const team = requiredConfig(env, 'AGENT_EFFECT_OIDC_TEAM_SLUG', slugPattern)
  const project = requiredConfig(
    env,
    'AGENT_EFFECT_CONTROL_PLANE_PROJECT_SLUG',
    slugPattern,
  )
  const projectId = requiredConfig(
    env,
    'AGENT_EFFECT_CONTROL_PLANE_PROJECT_ID',
    /^[A-Za-z0-9_-]{3,200}$/,
  )
  const environment = requiredConfig(
    env,
    'AGENT_EFFECT_CONTROL_PLANE_ENVIRONMENT',
    /^[A-Za-z0-9_-]{1,100}$/,
  )
  const audience = requiredConfig(
    env,
    'AGENT_EFFECT_EXECUTOR_AUDIENCE',
    /^[\x21-\x7e]{1,500}$/,
  )
  return {
    audience,
    issuer: `https://oidc.vercel.com/${team}`,
    subject: `owner:${team}:project:${project}:environment:${environment}`,
    projectId,
    environment,
  }
}

export function extractAgentEffectOidcToken(headers: Headers): string {
  const authorization = headers.get('authorization')
  const trusted = headers.get('x-vercel-trusted-oidc-idp-token')
  if (!authorization || !trusted || authorization.includes(',') || trusted.includes(',')) {
    throw new AgentEffectOidcError('UNAUTHORIZED')
  }
  const match = /^Bearer ([^\s]+)$/.exec(authorization)
  const bearer = match?.[1]
  if (
    !bearer
    || bearer !== trusted
    || bearer.length > MAX_OIDC_TOKEN_LENGTH
    || !TOKEN_PATTERN.test(bearer)
  ) {
    throw new AgentEffectOidcError('UNAUTHORIZED')
  }
  return bearer
}

export type VerifiedAgentEffectIdentity = Readonly<{
  subject: string
  projectId: string
  environment: string
}>

export async function verifyAgentEffectOidcToken(
  token: string,
  options: {
    env?: OidcEnvironment
    jwks?: JWTVerifyGetKey
  } = {},
): Promise<VerifiedAgentEffectIdentity> {
  const config = verifierConfig(options.env ?? process.env)
  if (
    !token
    || token.length > MAX_OIDC_TOKEN_LENGTH
    || !TOKEN_PATTERN.test(token)
  ) {
    throw new AgentEffectOidcError('UNAUTHORIZED')
  }
  try {
    const { payload } = await jwtVerify(token, options.jwks ?? VERCEL_OIDC_JWKS, {
      algorithms: ['RS256'],
      issuer: config.issuer,
      audience: config.audience,
      subject: config.subject,
      maxTokenAge: '10 minutes',
      requiredClaims: ['exp', 'iat', 'owner_id', 'project_id', 'environment'],
    })
    if (
      payload.project_id !== config.projectId
      || payload.environment !== config.environment
      || typeof payload.owner_id !== 'string'
      || payload.owner_id.length === 0
    ) {
      throw new AgentEffectOidcError('UNAUTHORIZED')
    }
    return {
      subject: config.subject,
      projectId: config.projectId,
      environment: config.environment,
    }
  } catch (error) {
    if (error instanceof AgentEffectOidcError) throw error
    throw new AgentEffectOidcError('UNAUTHORIZED')
  }
}

export async function verifyAgentEffectRequest(
  request: Request,
  options: {
    env?: OidcEnvironment
    jwks?: JWTVerifyGetKey
  } = {},
): Promise<VerifiedAgentEffectIdentity> {
  const token = extractAgentEffectOidcToken(request.headers)
  return verifyAgentEffectOidcToken(token, options)
}
