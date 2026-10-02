import { MEDIA_READ_SCOPE, MEDIA_WRITE_SCOPE } from '@/lib/api/v1/api-key-auth'
import { MCP_OAUTH_OFFLINE_SCOPE, MCP_OAUTH_SCOPES } from '@/lib/mcp/oauth/constants'

export function requestedMediaScopes(scope: string | null): string[] | null {
  if (!scope || !scope.trim()) return [MEDIA_READ_SCOPE, MEDIA_WRITE_SCOPE]
  const requested = scope.split(/[\s+]+/).filter((part) => part && part !== MCP_OAUTH_OFFLINE_SCOPE)
  const allowed = requested.filter((part): part is typeof MCP_OAUTH_SCOPES[number] =>
    (MCP_OAUTH_SCOPES as readonly string[]).includes(part),
  )
  if (allowed.length !== requested.length) return null
  if (!allowed.includes(MEDIA_READ_SCOPE)) return null
  return [...new Set(allowed)]
}

export function jwtLooksLike(token: string): boolean {
  const parts = token.split('.')
  return parts.length === 3 && parts.every((part) => part.length > 0)
}
