import { MEDIA_READ_SCOPE, MEDIA_WRITE_SCOPE } from '@/lib/api/v1/api-key-auth'
import { MCP_OAUTH_OFFLINE_SCOPE, MCP_OAUTH_SCOPES } from '@/lib/mcp/oauth/constants'

/** Scope value Claude and ChatGPT copy from the 401 challenge and from discovery. */
export const MCP_OAUTH_REQUESTED_SCOPE = MCP_OAUTH_SCOPES.join(' ')

export function scopeQueryValue(params: URLSearchParams): string | null {
  const joined = params.getAll('scope').join(' ').trim()
  return joined.length > 0 ? joined : null
}

export function requestedMediaScopes(scope: string | null): string[] | null {
  if (!scope || !scope.trim()) return [MEDIA_READ_SCOPE, MEDIA_WRITE_SCOPE]
  const requested = scope.split(/[\s+,]+/).filter((part) => part && part !== MCP_OAUTH_OFFLINE_SCOPE)
  const allowed = requested.filter((part): part is typeof MCP_OAUTH_SCOPES[number] =>
    (MCP_OAUTH_SCOPES as readonly string[]).includes(part),
  )
  if (allowed.length !== requested.length) return null
  if (!allowed.includes(MEDIA_READ_SCOPE)) return null
  return approvedMediaScopes(allowed)
}

/** Scopes kept after the user clicks Allow, and again when the access token is minted. */
export function approvedMediaScopes(granted: readonly string[]): string[] | null {
  const present = new Set(granted)
  const scopes = MCP_OAUTH_SCOPES.filter((scope) => present.has(scope))
  if (!scopes.includes(MEDIA_READ_SCOPE)) return null
  return [...scopes]
}

/**
 * The initial 401 is the scope request MCP clients send to the authorize endpoint.
 * `requiredScopes` stays `media:read` so a read-only token can still list files.
 */
export function advertiseConnectorScopes(response: Response): Response {
  if (response.status !== 401) return response
  const challenge = response.headers.get('www-authenticate')
  if (!challenge?.startsWith('Bearer')) return response
  const scope = `scope="${MCP_OAUTH_REQUESTED_SCOPE}"`
  const next = /scope="[^"]*"/.test(challenge)
    ? challenge.replace(/scope="[^"]*"/, scope)
    : `${challenge}, ${scope}`
  if (next === challenge) return response
  const headers = new Headers(response.headers)
  headers.set('www-authenticate', next)
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

export function jwtLooksLike(token: string): boolean {
  const parts = token.split('.')
  return parts.length === 3 && parts.every((part) => part.length > 0)
}
