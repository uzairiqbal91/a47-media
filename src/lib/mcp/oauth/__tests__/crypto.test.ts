/**
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pkceS256, readConsent, signAccessToken, signConsent, verifyAccessToken } from '../crypto'

const SECRET = 'mcp-oauth-test-secret-mcp-oauth-test-secret'

describe('MCP OAuth crypto', () => {
  beforeEach(() => {
    process.env.MCP_OAUTH_SIGNING_SECRET = SECRET
  })

  afterEach(() => {
    delete process.env.MCP_OAUTH_SIGNING_SECRET
  })

  it('round-trips a consent payload', () => {
    const signed = signConsent({
      clientId: 'client-1',
      clientName: 'Claude',
      redirectUri: 'https://claude.ai/api/mcp/auth_callback',
      codeChallenge: pkceS256('a'.repeat(43)),
      state: 'abc',
      resource: 'https://stg.a47media.com/api/mcp',
      scopes: ['media:read', 'media:write'],
    })
    const read = readConsent(signed)
    expect(read?.clientId).toBe('client-1')
    expect(read?.state).toBe('abc')
    expect(readConsent(`${signed}x`)).toBeNull()
  })

  it('signs and verifies an access token for one resource', async () => {
    const { token } = await signAccessToken({
      publisherId: '33333333-3333-4333-8333-333333333333',
      clientId: 'client-1',
      scopes: ['media:read', 'media:write'],
      issuer: 'https://stg.a47media.com',
      audience: 'https://stg.a47media.com/api/mcp',
    })
    const claims = await verifyAccessToken(token, {
      issuer: 'https://stg.a47media.com',
      audience: 'https://stg.a47media.com/api/mcp',
    })
    expect(claims?.publisherId).toBe('33333333-3333-4333-8333-333333333333')
    expect(claims?.clientId).toBe('client-1')
    await expect(verifyAccessToken(token, {
      issuer: 'https://stg.a47media.com',
      audience: 'https://a47media.com/api/mcp',
    })).resolves.toBeNull()
  })
})
