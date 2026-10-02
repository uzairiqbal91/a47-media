import { randomToken, sha256Hex, timingSafeEqualString } from '@/lib/mcp/oauth/crypto'
import { isAllowedRedirectUri } from '@/lib/mcp/oauth/redirect'
import { insertClient } from '@/lib/mcp/oauth/store'

const AUTH_METHODS = new Set(['none', 'client_secret_post', 'client_secret_basic'])

type RegistrationBody = {
  client_name?: unknown
  redirect_uris?: unknown
  token_endpoint_auth_method?: unknown
  grant_types?: unknown
  response_types?: unknown
}

export type RegistrationResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; error: string; errorDescription: string; status: number }

export async function registerClient(body: RegistrationBody): Promise<RegistrationResult> {
  const redirectUris = Array.isArray(body.redirect_uris)
    ? body.redirect_uris.filter((item): item is string => typeof item === 'string')
    : []
  if (redirectUris.length === 0 || redirectUris.some((uri) => !isAllowedRedirectUri(uri))) {
    return { ok: false, error: 'invalid_redirect_uri', errorDescription: 'redirect_uris are not allowed', status: 400 }
  }

  const method = typeof body.token_endpoint_auth_method === 'string'
    ? body.token_endpoint_auth_method
    : 'none'
  if (!AUTH_METHODS.has(method)) {
    return {
      ok: false,
      error: 'invalid_client_metadata',
      errorDescription: 'token_endpoint_auth_method is not supported',
      status: 400,
    }
  }

  const grantTypes = Array.isArray(body.grant_types) ? body.grant_types : ['authorization_code', 'refresh_token']
  if (grantTypes.some((grant) => grant !== 'authorization_code' && grant !== 'refresh_token')) {
    return { ok: false, error: 'invalid_client_metadata', errorDescription: 'grant_types are not supported', status: 400 }
  }

  const responseTypes = Array.isArray(body.response_types) ? body.response_types : ['code']
  if (responseTypes.some((type) => type !== 'code')) {
    return { ok: false, error: 'invalid_client_metadata', errorDescription: 'response_types must be code', status: 400 }
  }

  const clientName = typeof body.client_name === 'string' && body.client_name.trim()
    ? body.client_name.trim().slice(0, 120)
    : 'MCP client'

  const secret = method === 'none' ? null : randomToken()
  const client = await insertClient({
    clientName,
    redirectUris,
    tokenEndpointAuthMethod: method,
    clientSecretHash: secret ? sha256Hex(secret) : null,
  })

  return {
    ok: true,
    body: {
      client_id: client.clientId,
      client_name: client.clientName,
      redirect_uris: client.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: client.tokenEndpointAuthMethod,
      ...(secret ? { client_secret: secret } : {}),
    },
  }
}

export function clientSecretMatches(storedHash: string | null, presented: string | undefined): boolean {
  if (!storedHash) return !presented
  if (!presented) return false
  return timingSafeEqualString(storedHash, sha256Hex(presented))
}
