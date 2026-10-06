import { describe, expect, it } from 'vitest'
import { GET as resourceGet } from '@/app/.well-known/oauth-protected-resource/[[...slug]]/route'
import { GET as asGet } from '@/app/.well-known/oauth-authorization-server/route'

function request(url: string, host: string) {
  return new Request(url, { headers: { host, 'x-forwarded-proto': 'https' } })
}

describe('MCP OAuth discovery', () => {
  it('serves protected resource metadata for the request host', async () => {
    const res = resourceGet(request('https://stg.a47media.com/.well-known/oauth-protected-resource', 'stg.a47media.com'))
    expect(res.status).toBe(200)
    const body = await res.json() as {
      resource: string
      authorization_servers: string[]
      scopes_supported: string[]
    }
    expect(body.resource).toBe('https://stg.a47media.com/api/mcp')
    expect(body.authorization_servers).toEqual(['https://stg.a47media.com'])
    expect(body.scopes_supported).toEqual(['media:read', 'media:write'])
  })

  it('serves authorization server metadata with PKCE and DCR', async () => {
    const res = asGet(request('https://stg.a47media.com/.well-known/oauth-authorization-server', 'stg.a47media.com'))
    const body = await res.json() as {
      issuer: string
      authorization_endpoint: string
      token_endpoint: string
      registration_endpoint: string
      code_challenge_methods_supported: string[]
      scopes_supported: string[]
    }
    expect(body.issuer).toBe('https://stg.a47media.com')
    expect(body.authorization_endpoint).toBe('https://stg.a47media.com/oauth/mcp/authorize')
    expect(body.token_endpoint).toBe('https://stg.a47media.com/oauth/mcp/token')
    expect(body.registration_endpoint).toBe('https://stg.a47media.com/oauth/mcp/register')
    expect(body.code_challenge_methods_supported).toEqual(['S256'])
    expect(body.scopes_supported).toEqual(['media:read', 'media:write', 'offline_access'])
  })
})
