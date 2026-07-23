// @vitest-environment node

import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JSONWebKeySet,
} from 'jose'
import { beforeAll, describe, expect, it } from 'vitest'

import {
  AgentEffectOidcError,
  extractAgentEffectOidcToken,
  verifyAgentEffectOidcToken,
} from '../oidc'

const TEAM = 'a47-team'
const PROJECT = 'a47-control-plane'
const PROJECT_ID = 'prj_control_plane_123'
const ENVIRONMENT = 'production'
const AUDIENCE = 'urn:a47:agent-effect-executor'
const ISSUER = `https://oidc.vercel.com/${TEAM}`
const SUBJECT =
  `owner:${TEAM}:project:${PROJECT}:environment:${ENVIRONMENT}`

const verifierEnv = {
  A47_DEPLOYMENT_ROLE: 'agent-effect-executor',
  AGENT_EFFECT_EXECUTOR_AUDIENCE: AUDIENCE,
  AGENT_EFFECT_OIDC_TEAM_SLUG: TEAM,
  AGENT_EFFECT_CONTROL_PLANE_PROJECT_SLUG: PROJECT,
  AGENT_EFFECT_CONTROL_PLANE_PROJECT_ID: PROJECT_ID,
  AGENT_EFFECT_CONTROL_PLANE_ENVIRONMENT: ENVIRONMENT,
} satisfies Record<string, string>

let privateKey: CryptoKey
let jwks: ReturnType<typeof createLocalJWKSet>

beforeAll(async () => {
  const pair = await generateKeyPair('RS256')
  privateKey = pair.privateKey
  const publicJwk = await exportJWK(pair.publicKey)
  const keySet: JSONWebKeySet = {
    keys: [{ ...publicJwk, alg: 'RS256', kid: 'test-key', use: 'sig' }],
  }
  jwks = createLocalJWKSet(keySet)
})

async function token(
  overrides: {
    issuer?: string
    audience?: string
    subject?: string
    projectId?: string
    environment?: string
    expirationTime?: number
    issuedAt?: number
    notBefore?: number | null
  } = {},
): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  let builder = new SignJWT({
    owner_id: 'team_owner_123',
    project_id: overrides.projectId ?? PROJECT_ID,
    environment: overrides.environment ?? ENVIRONMENT,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key', typ: 'JWT' })
    .setIssuer(overrides.issuer ?? ISSUER)
    .setAudience(overrides.audience ?? AUDIENCE)
    .setSubject(overrides.subject ?? SUBJECT)
    .setIssuedAt(overrides.issuedAt ?? now)
    .setExpirationTime(overrides.expirationTime ?? now + 60)
  if (overrides.notBefore !== null) {
    builder = builder.setNotBefore(overrides.notBefore ?? now - 5)
  }
  return builder.sign(privateKey)
}

describe('agent effect OIDC verification', () => {
  it('accepts the exact team issuer, custom audience, subject, project, and environment', async () => {
    await expect(verifyAgentEffectOidcToken(await token(), {
      env: verifierEnv,
      jwks,
    })).resolves.toMatchObject({
      subject: SUBJECT,
      projectId: PROJECT_ID,
      environment: ENVIRONMENT,
    })
  })

  it.each([
    ['expired token', () => token({ expirationTime: Math.floor(Date.now() / 1000) - 1 })],
    ['wrong audience', () => token({ audience: 'urn:a47:wrong' })],
    ['wrong issuer', () => token({ issuer: 'https://oidc.vercel.com/other-team' })],
    ['wrong subject', () => token({ subject: `owner:${TEAM}:project:other:environment:${ENVIRONMENT}` })],
    ['wrong project', () => token({ projectId: 'prj_wrong' })],
    ['wrong environment', () => token({ environment: 'preview' })],
  ])('rejects %s with a bounded generic error', async (_name, makeToken) => {
    const bearer = await makeToken()
    const result = verifyAgentEffectOidcToken(bearer, { env: verifierEnv, jwks })

    await expect(result).rejects.toBeInstanceOf(AgentEffectOidcError)
    await expect(result).rejects.toThrow('Unauthorized')
    await expect(result).rejects.not.toThrow(bearer)
  })

  it('fails closed when the deployment role is wrong', async () => {
    await expect(verifyAgentEffectOidcToken(await token(), {
      env: { ...verifierEnv, A47_DEPLOYMENT_ROLE: 'control-plane' },
      jwks,
    })).rejects.toMatchObject({ code: 'EXECUTOR_MISCONFIGURED' })
  })

  it('fails closed when any verifier configuration is missing', async () => {
    for (const name of Object.keys(verifierEnv)) {
      const env = { ...verifierEnv }
      delete env[name as keyof typeof env]
      await expect(verifyAgentEffectOidcToken(await token(), {
        env,
        jwks,
      })).rejects.toMatchObject({ code: 'EXECUTOR_MISCONFIGURED' })
    }
  })

  it.each([
    ['missing nbf', () => token({ notBefore: null })],
    ['future nbf', () => token({ notBefore: Math.floor(Date.now() / 1000) + 60 })],
  ])('rejects %s', async (_name, makeToken) => {
    await expect(verifyAgentEffectOidcToken(await makeToken(), {
      env: verifierEnv,
      jwks,
    })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('accepts an unexpired token issued eleven minutes ago', async () => {
    const now = Math.floor(Date.now() / 1000)
    await expect(verifyAgentEffectOidcToken(await token({
      issuedAt: now - (11 * 60),
      notBefore: now - (11 * 60),
      expirationTime: now + (49 * 60),
    }), {
      env: verifierEnv,
      jwks,
    })).resolves.toMatchObject({ subject: SUBJECT })
  })
})

describe('agent effect OIDC headers', () => {
  it('requires the same token in both trusted headers', async () => {
    const bearer = await token()
    const request = new Request('https://executor.example/api/internal/agent-effects', {
      headers: {
        authorization: `Bearer ${bearer}`,
        'x-vercel-trusted-oidc-idp-token': bearer,
      },
    })

    expect(extractAgentEffectOidcToken(request.headers)).toBe(bearer)
  })

  it.each([
    [{}, 'missing headers'],
    [{ authorization: 'Bearer abc.def.ghi' }, 'missing trusted header'],
    [{
      authorization: 'Bearer abc.def.ghi',
      'x-vercel-trusted-oidc-idp-token': 'different.token.value',
    }, 'different tokens'],
    [{
      authorization: 'Bearer abc.def.ghi, Bearer second.token.value',
      'x-vercel-trusted-oidc-idp-token': 'abc.def.ghi',
    }, 'coalesced duplicate authorization'],
    [{
      authorization: 'Bearer abc.def.ghi',
      'x-vercel-trusted-oidc-idp-token': 'abc.def.ghi, second.token.value',
    }, 'coalesced duplicate trusted token'],
  ])('rejects %s (%s)', (headers, _name) => {
    expect(() => extractAgentEffectOidcToken(new Headers(headers))).toThrow('Unauthorized')
  })
})
