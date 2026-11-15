/**
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServiceClient } from '@/lib/supabase/server'
import { POST as registerPost } from '@/app/oauth/mcp/register/route'
import { POST as tokenPost } from '@/app/oauth/mcp/token/route'
import { pkceS256 } from '@/lib/mcp/oauth/crypto'
import { makeChain } from '../../../../../__tests__/api/v1/test-helpers'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
  createClient: vi.fn(),
}))
// ENG-1986: registration is rate limited first; the limiter has its own tests.
vi.mock('@/lib/api/db-rate-limit', () => ({
  checkDbRateLimit: vi.fn(async () => ({ allowed: true })),
}))

const CLIENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const PUBLISHER_ID = '33333333-3333-4333-8333-333333333333'
const SECRET = 'mcp-oauth-test-secret-mcp-oauth-test-secret'
const VERIFIER = 'a'.repeat(43)
const ORIGIN = 'https://stg.a47media.com'

function install(tables: Record<string, ReturnType<typeof makeChain>>) {
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from: (name: string) => {
      const chain = tables[name]
      if (!chain) throw new Error(`unexpected table ${name}`)
      return chain
    },
  }) as never)
}

describe('MCP OAuth register and token', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.MCP_OAUTH_SIGNING_SECRET = SECRET
  })

  afterEach(() => {
    delete process.env.MCP_OAUTH_SIGNING_SECRET
  })

  it('registers a public Claude client', async () => {
    const clients = makeChain({
      data: {
        client_id: CLIENT_ID,
        client_name: 'Claude',
        redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
        token_endpoint_auth_method: 'none',
        client_secret_hash: null,
        revoked_at: null,
      },
      error: null,
    })
    install({ mcp_oauth_clients: clients })

    const res = await registerPost(new Request(`${ORIGIN}/oauth/mcp/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Claude',
        redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
        token_endpoint_auth_method: 'none',
      }),
    }))
    expect(res.status).toBe(201)
    const body = await res.json() as { client_id: string; token_endpoint_auth_method: string }
    expect(body.client_id).toBe(CLIENT_ID)
    expect(body.token_endpoint_auth_method).toBe('none')
  })

  it('rejects a redirect that is not Claude, ChatGPT, or loopback', async () => {
    const res = await registerPost(new Request(`${ORIGIN}/oauth/mcp/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: ['https://evil.example/callback'],
      }),
    }))
    expect(res.status).toBe(400)
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('exchanges a PKCE code for tokens', async () => {
    const clients = makeChain({
      data: {
        client_id: CLIENT_ID,
        client_name: 'Claude',
        redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
        token_endpoint_auth_method: 'none',
        client_secret_hash: null,
        revoked_at: null,
      },
      error: null,
    })
    const codes = makeChain({
      data: {
        client_id: CLIENT_ID,
        publisher_id: PUBLISHER_ID,
        scopes: ['media:read', 'media:write'],
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_challenge: pkceS256(VERIFIER),
        resource: `${ORIGIN}/api/mcp`,
      },
      error: null,
    })
    const refresh = makeChain({ data: null, error: null })
    install({
      mcp_oauth_clients: clients,
      mcp_oauth_authorization_codes: codes,
      mcp_oauth_refresh_tokens: refresh,
    })

    const res = await tokenPost(new Request(`${ORIGIN}/oauth/mcp/token`, {
      method: 'POST',
      headers: {
        host: 'stg.a47media.com',
        'x-forwarded-proto': 'https',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: 'the-code',
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_verifier: VERIFIER,
        client_id: CLIENT_ID,
      }),
    }))
    expect(res.status).toBe(200)
    const body = await res.json() as { access_token: string; token_type: string; refresh_token: string; scope: string }
    expect(body.token_type).toBe('Bearer')
    expect(body.access_token.split('.')).toHaveLength(3)
    expect(body.refresh_token).toBeTruthy()
    expect(body.scope).toBe('media:read media:write')
    const claims = JSON.parse(Buffer.from(body.access_token.split('.')[1], 'base64url').toString('utf8')) as { scope: string }
    expect(claims.scope).toBe('media:read media:write')
    // ENG-1986: a fresh sign-in starts its own token family.
    expect(refresh.insert).toHaveBeenCalledWith(expect.objectContaining({
      family_id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
    }))
  })

  it('keeps a read-only code read-only', async () => {
    const clients = makeChain({
      data: {
        client_id: CLIENT_ID,
        client_name: 'Claude',
        redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
        token_endpoint_auth_method: 'none',
        client_secret_hash: null,
        revoked_at: null,
      },
      error: null,
    })
    const codes = makeChain({
      data: {
        client_id: CLIENT_ID,
        publisher_id: PUBLISHER_ID,
        scopes: ['media:read'],
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_challenge: pkceS256(VERIFIER),
        resource: `${ORIGIN}/api/mcp`,
      },
      error: null,
    })
    const refresh = makeChain({ data: null, error: null })
    install({
      mcp_oauth_clients: clients,
      mcp_oauth_authorization_codes: codes,
      mcp_oauth_refresh_tokens: refresh,
    })

    const res = await tokenPost(new Request(`${ORIGIN}/oauth/mcp/token`, {
      method: 'POST',
      headers: {
        host: 'stg.a47media.com',
        'x-forwarded-proto': 'https',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: 'the-code',
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_verifier: VERIFIER,
        client_id: CLIENT_ID,
      }),
    }))
    expect(res.status).toBe(200)
    const body = await res.json() as { scope: string }
    expect(body.scope).toBe('media:read')
  })

  it('refresh keeps media:write and does not add it to a read-only grant', async () => {
    const clients = makeChain({
      data: {
        client_id: CLIENT_ID,
        client_name: 'Claude',
        redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
        token_endpoint_auth_method: 'none',
        client_secret_hash: null,
        revoked_at: null,
      },
      error: null,
    })

    async function refresh(scopes: string[]) {
      const tokens = makeChain({
        data: {
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          client_id: CLIENT_ID,
          publisher_id: PUBLISHER_ID,
          scopes,
          resource: `${ORIGIN}/api/mcp`,
        },
        error: null,
      })
      install({
        mcp_oauth_clients: clients,
        mcp_oauth_refresh_tokens: tokens,
      })
      const res = await tokenPost(new Request(`${ORIGIN}/oauth/mcp/token`, {
        method: 'POST',
        headers: {
          host: 'stg.a47media.com',
          'x-forwarded-proto': 'https',
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: 'the-refresh-token',
          client_id: CLIENT_ID,
        }),
      }))
      expect(res.status).toBe(200)
      return res.json() as Promise<{ scope: string }>
    }

    await expect(refresh(['media:read', 'media:write'])).resolves.toMatchObject({ scope: 'media:read media:write' })
    await expect(refresh(['media:read'])).resolves.toMatchObject({ scope: 'media:read' })
  })
})
