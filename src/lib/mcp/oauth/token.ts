import { pkceS256, signAccessToken, timingSafeEqualString } from '@/lib/mcp/oauth/crypto'
import { approvedMediaScopes } from '@/lib/mcp/oauth/scopes'
import { mcpIssuer, mcpResourceUrl } from '@/lib/mcp/oauth/metadata'
import { clientSecretMatches } from '@/lib/mcp/oauth/register'
import {
  consumeAuthorizationCode,
  findClient,
  insertRefreshToken,
  rotateRefreshToken,
} from '@/lib/mcp/oauth/store'

export type TokenSuccess = {
  access_token: string
  token_type: 'Bearer'
  expires_in: number
  refresh_token: string
  scope: string
}

export type TokenFailure = { error: string; errorDescription: string; status: number }

type TokenForm = {
  grantType: string | null
  code: string | null
  redirectUri: string | null
  codeVerifier: string | null
  refreshToken: string | null
  clientId: string | null
  clientSecret: string | null
  resource: string | null
}

export function parseTokenForm(body: URLSearchParams, authorization: string | null): TokenForm {
  let clientId = body.get('client_id')
  let clientSecret = body.get('client_secret')
  if (authorization?.startsWith('Basic ')) {
    try {
      const decoded = Buffer.from(authorization.slice(6), 'base64').toString('utf8')
      const colon = decoded.indexOf(':')
      if (colon >= 0) {
        clientId = decoded.slice(0, colon)
        clientSecret = decoded.slice(colon + 1)
      }
    } catch {
      // ignore malformed basic
    }
  }
  return {
    grantType: body.get('grant_type'),
    code: body.get('code'),
    redirectUri: body.get('redirect_uri'),
    codeVerifier: body.get('code_verifier'),
    refreshToken: body.get('refresh_token'),
    clientId,
    clientSecret,
    resource: body.get('resource'),
  }
}

export async function issueTokens(form: TokenForm, origin: string): Promise<TokenSuccess | TokenFailure> {
  if (!form.clientId) return { error: 'invalid_client', errorDescription: 'client_id is required', status: 401 }
  const client = await findClient(form.clientId)
  if (!client) return { error: 'invalid_client', errorDescription: 'unknown client', status: 401 }
  if (client.tokenEndpointAuthMethod === 'none') {
    if (form.clientSecret) return { error: 'invalid_client', errorDescription: 'public client must not send a secret', status: 401 }
  } else if (!clientSecretMatches(client.clientSecretHash, form.clientSecret ?? undefined)) {
    return { error: 'invalid_client', errorDescription: 'client authentication failed', status: 401 }
  }

  if (form.grantType === 'authorization_code') return exchangeCode(form, origin)
  if (form.grantType === 'refresh_token') return refresh(form, origin)
  return { error: 'unsupported_grant_type', errorDescription: 'grant_type is not supported', status: 400 }
}

async function exchangeCode(form: TokenForm, origin: string): Promise<TokenSuccess | TokenFailure> {
  if (!form.code || !form.redirectUri || !form.codeVerifier) {
    return { error: 'invalid_request', errorDescription: 'code, redirect_uri, and code_verifier are required', status: 400 }
  }
  if (form.codeVerifier.length < 43 || form.codeVerifier.length > 128) {
    return { error: 'invalid_request', errorDescription: 'code_verifier is invalid', status: 400 }
  }
  const row = await consumeAuthorizationCode(form.code)
  if (!row) return { error: 'invalid_grant', errorDescription: 'code is invalid or expired', status: 400 }
  if (row.clientId !== form.clientId) return { error: 'invalid_grant', errorDescription: 'code was issued to another client', status: 400 }
  if (row.redirectUri !== form.redirectUri) return { error: 'invalid_grant', errorDescription: 'redirect_uri does not match', status: 400 }
  if (!timingSafeEqualString(row.codeChallenge, pkceS256(form.codeVerifier))) {
    return { error: 'invalid_grant', errorDescription: 'PKCE verification failed', status: 400 }
  }
  const resource = form.resource ?? row.resource
  if (resource !== row.resource || resource !== mcpResourceUrl(origin)) {
    return { error: 'invalid_target', errorDescription: 'resource does not match', status: 400 }
  }
  return mint(row, origin)
}

async function refresh(form: TokenForm, origin: string): Promise<TokenSuccess | TokenFailure> {
  if (!form.refreshToken) return { error: 'invalid_request', errorDescription: 'refresh_token is required', status: 400 }
  const row = await rotateRefreshToken(form.refreshToken)
  if (!row) return { error: 'invalid_grant', errorDescription: 'refresh_token is invalid or expired', status: 400 }
  if (row.clientId !== form.clientId) return { error: 'invalid_grant', errorDescription: 'refresh_token was issued to another client', status: 400 }
  const resource = form.resource ?? row.resource
  if (resource !== row.resource || resource !== mcpResourceUrl(origin)) {
    return { error: 'invalid_target', errorDescription: 'resource does not match', status: 400 }
  }
  return mint(row, origin)
}

async function mint(
  row: { clientId: string; publisherId: string; scopes: string[]; resource: string },
  origin: string,
): Promise<TokenSuccess | TokenFailure> {
  const scopes = approvedMediaScopes(row.scopes)
  if (!scopes) return { error: 'invalid_grant', errorDescription: 'code is missing media:read', status: 400 }
  const { token, expiresIn } = await signAccessToken({
    publisherId: row.publisherId,
    clientId: row.clientId,
    scopes,
    issuer: mcpIssuer(origin),
    audience: row.resource,
  })
  const refreshToken = await insertRefreshToken({
    clientId: row.clientId,
    publisherId: row.publisherId,
    scopes,
    resource: row.resource,
  })
  return {
    access_token: token,
    token_type: 'Bearer',
    expires_in: expiresIn,
    refresh_token: refreshToken,
    scope: scopes.join(' '),
  }
}
