/**
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest'
import { pageSearchParams } from '@/lib/mcp/oauth/authorize'
import {
  advertiseConnectorScopes,
  approvedMediaScopes,
  MCP_OAUTH_REQUESTED_SCOPE,
  requestedMediaScopes,
  scopeQueryValue,
} from '@/lib/mcp/oauth/scopes'

describe('MCP OAuth scopes', () => {
  it('asks clients for read and write, and keeps an explicit read-only request read-only', () => {
    expect(MCP_OAUTH_REQUESTED_SCOPE).toBe('media:read media:write')
    expect(requestedMediaScopes(null)).toEqual(['media:read', 'media:write'])
    expect(requestedMediaScopes('media:read media:write')).toEqual(['media:read', 'media:write'])
    expect(requestedMediaScopes('media:read+media:write')).toEqual(['media:read', 'media:write'])
    expect(requestedMediaScopes('media:read,media:write offline_access')).toEqual(['media:read', 'media:write'])
    expect(requestedMediaScopes('media:read')).toEqual(['media:read'])
    expect(requestedMediaScopes('media:write')).toBeNull()
    expect(requestedMediaScopes('openid')).toBeNull()
  })

  it('joins repeated scope query params before approval', () => {
    const params = pageSearchParams({
      scope: ['media:read', 'media:write'],
      client_id: 'client',
    })
    expect(scopeQueryValue(params)).toBe('media:read media:write')
    expect(requestedMediaScopes(scopeQueryValue(params))).toEqual(['media:read', 'media:write'])
    expect(requestedMediaScopes(scopeQueryValue(pageSearchParams({ scope: 'media:read' })))).toEqual(['media:read'])
  })

  it('issues write only when the user approved it', () => {
    expect(approvedMediaScopes(['media:write', 'media:read', 'offline_access'])).toEqual(['media:read', 'media:write'])
    expect(approvedMediaScopes(['media:read'])).toEqual(['media:read'])
    expect(approvedMediaScopes(['media:write'])).toBeNull()
  })

  it('puts write on the 401 scope challenge and leaves other responses alone', async () => {
    const denied = new Response(JSON.stringify({ error: 'invalid_token' }), {
      status: 401,
      headers: {
        'content-type': 'application/json',
        'www-authenticate': 'Bearer error="invalid_token", error_description="No authorization provided", scope="media:read", resource_metadata="https://stg.a47media.com/.well-known/oauth-protected-resource/api/mcp"',
      },
    })
    const advertised = advertiseConnectorScopes(denied)
    expect(advertised.headers.get('www-authenticate')).toContain('scope="media:read media:write"')
    expect(advertised.headers.get('www-authenticate')).toContain('resource_metadata=')
    expect(advertised.status).toBe(401)

    const listed = new Response('ok', { status: 200 })
    expect(advertiseConnectorScopes(listed)).toBe(listed)
  })
})
