import type { AuthInfo } from '@modelcontextprotocol/server'
import { MEDIA_READ_SCOPE } from '@/lib/api/v1/api-key-auth'
import { verifyAccessToken } from '@/lib/mcp/oauth/crypto'
import { mcpIssuer, mcpResourceUrl } from '@/lib/mcp/oauth/metadata'

export async function verifyMcpOAuthAccessToken(
  bearerToken: string,
  origin: string,
): Promise<AuthInfo | undefined> {
  const claims = await verifyAccessToken(bearerToken, {
    issuer: mcpIssuer(origin),
    audience: mcpResourceUrl(origin),
  })
  if (!claims) return undefined
  if (!claims.scopes.includes(MEDIA_READ_SCOPE)) return undefined
  return {
    token: bearerToken,
    scopes: claims.scopes,
    clientId: claims.clientId,
    expiresAt: claims.expiresAt,
    extra: { publisherId: claims.publisherId, authMethod: 'oauth' },
  }
}
