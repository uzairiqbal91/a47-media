import { MEDIA_READ_SCOPE } from '@/lib/api/v1/api-key-auth'
import { mcpResourceUrl } from '@/lib/mcp/oauth/metadata'
import { isAllowedRedirectUri, registeredRedirectMatches } from '@/lib/mcp/oauth/redirect'
import { requestedMediaScopes, scopeQueryValue } from '@/lib/mcp/oauth/scopes'
import { findClient, type McpOAuthClient } from '@/lib/mcp/oauth/store'

export type AuthorizeRequest = {
  client: McpOAuthClient
  redirectUri: string
  codeChallenge: string
  state: string | null
  resource: string
  scopes: string[]
}

export type AuthorizeParseError = {
  status: number
  error: string
  errorDescription: string
  redirectUri: string | null
  state: string | null
}

export function pageSearchParams(
  raw: Record<string, string | string[] | undefined>,
): URLSearchParams {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(raw)) {
    const values = typeof value === 'string' ? [value] : Array.isArray(value) ? value : []
    for (const part of values) params.append(key, part)
  }
  return params
}

export async function parseAuthorizeRequest(
  params: URLSearchParams,
  origin: string,
): Promise<{ ok: true; value: AuthorizeRequest } | { ok: false; error: AuthorizeParseError }> {
  const state = params.get('state')
  const redirectUri = params.get('redirect_uri')
  const clientId = params.get('client_id')
  const responseType = params.get('response_type')
  const challenge = params.get('code_challenge')
  const method = params.get('code_challenge_method')
  const resource = params.get('resource') ?? mcpResourceUrl(origin)

  if (!redirectUri || !isAllowedRedirectUri(redirectUri)) {
    return {
      ok: false,
      error: {
        status: 400,
        error: 'invalid_request',
        errorDescription: 'redirect_uri is not allowed',
        redirectUri: null,
        state,
      },
    }
  }

  const fail = (error: string, errorDescription: string, status = 302): { ok: false; error: AuthorizeParseError } => ({
    ok: false,
    error: { status, error, errorDescription, redirectUri, state },
  })

  if (responseType !== 'code') return fail('unsupported_response_type', 'response_type must be code')
  if (!clientId) return fail('invalid_request', 'client_id is required')
  if (!challenge || method !== 'S256') return fail('invalid_request', 'PKCE S256 is required')
  if (challenge.length < 43 || challenge.length > 128) return fail('invalid_request', 'code_challenge is invalid')
  if (resource !== mcpResourceUrl(origin)) return fail('invalid_target', 'resource does not match this MCP server')

  const scopes = requestedMediaScopes(scopeQueryValue(params))
  if (!scopes || !scopes.includes(MEDIA_READ_SCOPE)) return fail('invalid_scope', 'scope must include media:read')

  const client = await findClient(clientId)
  if (!client) return fail('invalid_client', 'unknown client_id')
  if (!registeredRedirectMatches(client.redirectUris, redirectUri)) {
    return {
      ok: false,
      error: {
        status: 400,
        error: 'invalid_request',
        errorDescription: 'redirect_uri was not registered for this client',
        redirectUri: null,
        state,
      },
    }
  }

  return {
    ok: true,
    value: {
      client,
      redirectUri,
      codeChallenge: challenge,
      state,
      resource,
      scopes,
    },
  }
}

export function authorizeRedirect(
  redirectUri: string,
  params: Record<string, string | null | undefined>,
): string {
  const url = new URL(redirectUri)
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value)
  }
  return url.toString()
}
