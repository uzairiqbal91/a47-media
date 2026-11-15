/**
 * @vitest-environment node
 *
 * ENG-1986 — MCP sign-in: disconnect connected apps, a replayed refresh token ends the app's access,
 * a wrong-app refresh can't burn the real app's token, the approval screen names the app by its
 * return address, and registration is rate limited.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
  createClient: vi.fn(),
}))
vi.mock('@/lib/api/db-rate-limit', () => ({
  checkDbRateLimit: vi.fn(async () => ({ allowed: true })),
}))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { checkDbRateLimit } from '@/lib/api/db-rate-limit'
import { POST as registerPost, registerRateLimitKey } from '@/app/oauth/mcp/register/route'
import { POST as tokenPost } from '@/app/oauth/mcp/token/route'
import { GET as listGet } from '@/app/api/connected-apps/route'
import { DELETE as disconnectDelete } from '@/app/api/connected-apps/[clientId]/route'
import { isRefreshTokenReplay, REFRESH_REUSE_GRACE_SECONDS } from '@/lib/mcp/oauth/token'
import { approvalAppNames, redirectAppLabel, registeredAppLabel } from '@/lib/mcp/oauth/redirect'

const CLIENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OTHER_CLIENT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const PUBLISHER_ID = '33333333-3333-4333-8333-333333333333'
const ORIGIN = 'https://stg.a47media.com'
const SECRET = 'mcp-oauth-test-secret-mcp-oauth-test-secret'

type Call = { table: string; op: 'select' | 'update' | 'insert'; filters: Array<[string, unknown]>; payload?: unknown }

/** A fake service client: `select` answers from `reads`, `update` from `updates`, and every call is recorded. */
function fakeService(answers: {
  clients?: unknown
  storedToken?: unknown
  rotated?: unknown
  revokedRows?: unknown[]
  liveTokens?: unknown[]
  familyHistory?: unknown[]
  clientRows?: unknown[]
}) {
  const calls: Call[] = []
  const from = (table: string) => {
    let call: Call = { table, op: 'select', filters: [] }
    calls.push(call)
    const answer = () => {
      if (table === 'mcp_oauth_clients') {
        return call.filters.some(([column]) => column === 'client_id' && Array.isArray(call.filters.find(([c]) => c === 'client_id')?.[1]))
          ? { data: answers.clientRows ?? [], error: null }
          : { data: answers.clients ?? null, error: null }
      }
      if (call.op === 'update') {
        return call.filters.some(([column]) => column === 'token_hash')
          ? { data: answers.rotated ?? null, error: null }
          : { data: answers.revokedRows ?? [], error: null }
      }
      if (call.op === 'insert') return { data: null, error: null }
      if (call.filters.some(([column]) => column === 'token_hash')) return { data: answers.storedToken ?? null, error: null }
      if (call.filters.some(([column, value]) => column === 'family_id' && Array.isArray(value))) {
        return { data: answers.familyHistory ?? answers.liveTokens ?? [], error: null }
      }
      return { data: answers.liveTokens ?? [], error: null }
    }
    const chain: Record<string, unknown> = {
      select: () => chain,
      update: (payload: unknown) => { call.op = 'update'; call.payload = payload; return chain },
      insert: (payload: unknown) => { call = { ...call, op: 'insert', payload }; calls[calls.length - 1] = call; return chain },
      eq: (column: string, value: unknown) => { call.filters.push([column, value]); return chain },
      in: (column: string, value: unknown) => { call.filters.push([column, value]); return chain },
      or: (value: string) => { call.filters.push(['or', value]); return chain },
      is: (column: string, value: unknown) => { call.filters.push([column, value]); return chain },
      gt: (column: string, value: unknown) => { call.filters.push([column, value]); return chain },
      maybeSingle: async () => answer(),
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve(answer()).then(resolve, reject),
    }
    return chain
  }
  vi.mocked(createServiceClient).mockImplementation(async () => ({ from }) as never)
  return calls
}

const claudeClient = {
  client_id: CLIENT_ID,
  client_name: 'Claude',
  redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
  token_endpoint_auth_method: 'none',
  client_secret_hash: null,
  revoked_at: null,
}

function refreshRequest(clientId = CLIENT_ID) {
  return new Request(`${ORIGIN}/oauth/mcp/token`, {
    method: 'POST',
    headers: { host: 'stg.a47media.com', 'x-forwarded-proto': 'https', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: 'the-refresh-token', client_id: clientId }),
  })
}

const updatesOn = (calls: Call[], table: string) => calls.filter((call) => call.table === table && call.op === 'update')

beforeEach(() => {
  vi.clearAllMocks()
  process.env.MCP_OAUTH_SIGNING_SECRET = SECRET
})
afterEach(() => {
  delete process.env.MCP_OAUTH_SIGNING_SECRET
})

describe('refresh guards', () => {
  it('checks the app before rotating: a wrong-app refresh leaves the real token unused', async () => {
    const calls = fakeService({
      clients: { ...claudeClient, client_id: OTHER_CLIENT },
      storedToken: { id: 'tok-1', client_id: CLIENT_ID, publisher_id: PUBLISHER_ID, revoked_at: null, expires_at: '2099-01-01T00:00:00Z', family_id: 'fam-1' },
    })
    const res = await tokenPost(refreshRequest(OTHER_CLIENT))
    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ error: 'invalid_grant' })
    expect(updatesOn(calls, 'mcp_oauth_refresh_tokens')).toHaveLength(0)
  })

  it('a used token replayed later ends only that one sign-in, not the person\'s other sign-ins', async () => {
    const usedLongAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString()
    const calls = fakeService({
      clients: claudeClient,
      storedToken: { id: 'tok-1', client_id: CLIENT_ID, publisher_id: PUBLISHER_ID, revoked_at: usedLongAgo, expires_at: '2099-01-01T00:00:00Z', family_id: 'fam-1' },
      revokedRows: [{ id: 'one' }],
    })
    const res = await tokenPost(refreshRequest())
    expect(res.status).toBe(400)
    const revokes = updatesOn(calls, 'mcp_oauth_refresh_tokens')
    expect(revokes).toHaveLength(1)
    expect(revokes[0].filters).toEqual(expect.arrayContaining([['or', 'family_id.eq.fam-1,id.eq.fam-1'], ['revoked_at', null]]))
    expect(revokes[0].filters).not.toEqual(expect.arrayContaining([['client_id', CLIENT_ID]]))
    expect(revokes[0].payload).toMatchObject({ revoked_at: expect.any(String) })
  })

  it('a token from before families is its own family', async () => {
    const usedLongAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString()
    const calls = fakeService({
      clients: claudeClient,
      storedToken: { id: 'old-tok', client_id: CLIENT_ID, publisher_id: PUBLISHER_ID, revoked_at: usedLongAgo, expires_at: '2099-01-01T00:00:00Z', family_id: null },
    })
    await tokenPost(refreshRequest())
    expect(updatesOn(calls, 'mcp_oauth_refresh_tokens')[0].filters).toEqual(expect.arrayContaining([['or', 'family_id.eq.old-tok,id.eq.old-tok']]))
  })

  it('a normal refresh keeps the token in its sign-in family', async () => {
    const calls = fakeService({
      clients: claudeClient,
      storedToken: { id: 'tok-1', client_id: CLIENT_ID, publisher_id: PUBLISHER_ID, revoked_at: null, expires_at: '2099-01-01T00:00:00Z', family_id: 'fam-1' },
      rotated: { id: 'tok-1', client_id: CLIENT_ID, publisher_id: PUBLISHER_ID, scopes: ['media:read'], resource: `${ORIGIN}/api/mcp`, family_id: 'fam-1' },
    })
    const res = await tokenPost(refreshRequest())
    expect(res.status).toBe(200)
    const insert = calls.find((call) => call.table === 'mcp_oauth_refresh_tokens' && call.op === 'insert')
    expect(insert?.payload).toMatchObject({ family_id: 'fam-1' })
  })

  it('a used token replayed within the race window is refused without ending access', async () => {
    const justUsed = new Date(Date.now() - 5 * 1000).toISOString()
    const calls = fakeService({
      clients: claudeClient,
      storedToken: { id: 'tok-1', client_id: CLIENT_ID, publisher_id: PUBLISHER_ID, revoked_at: justUsed, expires_at: '2099-01-01T00:00:00Z', family_id: 'fam-1' },
    })
    const res = await tokenPost(refreshRequest())
    expect(res.status).toBe(400)
    expect(updatesOn(calls, 'mcp_oauth_refresh_tokens')).toHaveLength(0)
  })

  it('isRefreshTokenReplay only fires after the grace window', () => {
    const now = Date.parse('2026-11-14T12:00:00Z')
    expect(isRefreshTokenReplay(null, now)).toBe(false)
    expect(isRefreshTokenReplay(new Date(now - (REFRESH_REUSE_GRACE_SECONDS - 1) * 1000).toISOString(), now)).toBe(false)
    expect(isRefreshTokenReplay(new Date(now - (REFRESH_REUSE_GRACE_SECONDS + 1) * 1000).toISOString(), now)).toBe(true)
    expect(isRefreshTokenReplay('not a date', now)).toBe(false)
  })
})

describe('the approval screen names the app by its return address', () => {
  it('an app calling itself "A47 Support" with a ChatGPT return address is shown as ChatGPT', () => {
    expect(approvalAppNames('https://chatgpt.com/connector_platform_oauth_redirect', 'A47 Support'))
      .toEqual({ label: 'ChatGPT', claimedName: 'A47 Support' })
  })

  it('labels each known host and hides a claimed name that only repeats the label', () => {
    expect(redirectAppLabel('https://claude.ai/api/mcp/auth_callback')).toBe('Claude')
    expect(redirectAppLabel('https://chatgpt.com/connector/oauth/abc123')).toBe('ChatGPT')
    expect(redirectAppLabel('cursor://anysphere.cursor-mcp/oauth/callback')).toBe('Cursor')
    expect(redirectAppLabel('http://127.0.0.1:8787/callback')).toBe('An app on your computer')
    expect(redirectAppLabel('https://evil.example/callback')).toBe('An unknown app')
    expect(approvalAppNames('https://claude.ai/api/mcp/auth_callback', ' claude ')).toEqual({ label: 'Claude', claimedName: null })
    expect(approvalAppNames('https://claude.ai/api/mcp/auth_callback', 'x'.repeat(200)).claimedName).toHaveLength(60)
    // Every return address must agree; Cursor's own addresses plus its desktop loopback is the one allowed mix.
    expect(registeredAppLabel(['https://evil.example/cb', 'https://claude.com/api/mcp/auth_callback'])).toBe('An unknown app')
    expect(registeredAppLabel(['https://claude.ai/api/mcp/auth_callback', 'http://127.0.0.1:8787/callback'])).toBe('An unknown app')
    expect(registeredAppLabel(['cursor://anysphere.cursor-mcp/oauth/callback', 'https://www.cursor.com/agents/mcp/oauth/callback', 'http://localhost:8787/callback'])).toBe('Cursor')
    expect(registeredAppLabel(['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'])).toBe('Claude')
    expect(registeredAppLabel(['http://127.0.0.1:8787/callback'])).toBe('An app on your computer')
  })
})

describe('registration is rate limited', () => {
  it('refuses with 429 and Retry-After, before reading the body or writing anything', async () => {
    vi.mocked(checkDbRateLimit).mockResolvedValueOnce({ allowed: false, retryAfterSec: 42, window: { windowSeconds: 60, max: 30 } })
    const res = await registerPost(new Request(`${ORIGIN}/oauth/mcp/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9, 10.0.0.1' },
      body: JSON.stringify({ client_name: 'A47 Support', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] }),
    }))
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('42')
    expect(checkDbRateLimit).toHaveBeenCalledWith('mcp-oauth-register:203.0.113.9', expect.any(Array))
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('keys by the first forwarded address', () => {
    expect(registerRateLimitKey(new Headers({ 'x-forwarded-for': '198.51.100.1, 10.0.0.2' }))).toBe('mcp-oauth-register:198.51.100.1')
    expect(registerRateLimitKey(new Headers({ 'x-real-ip': '198.51.100.7' }))).toBe('mcp-oauth-register:198.51.100.7')
    expect(registerRateLimitKey(new Headers())).toBe('mcp-oauth-register:unknown')
  })
})

describe('Connected apps routes', () => {
  function signedIn(userId: string | null) {
    vi.mocked(createClient).mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null } }) },
    } as never)
  }

  it('needs a signed-in person', async () => {
    signedIn(null)
    expect((await listGet()).status).toBe(401)
    expect((await disconnectDelete(new Request('http://x'), { params: Promise.resolve({ clientId: CLIENT_ID }) })).status).toBe(401)
  })

  it('lists only this person\'s live apps, labelled by return address', async () => {
    signedIn(PUBLISHER_ID)
    const calls = fakeService({
      // One live token (refreshed on 10 Nov) whose sign-in started on 1 Nov.
      liveTokens: [{ id: 'tok-9', client_id: CLIENT_ID, created_at: '2026-11-10T00:00:00Z', family_id: 'fam-1' }],
      familyHistory: [
        { family_id: 'fam-1', created_at: '2026-11-01T00:00:00Z' },
        { family_id: 'fam-1', created_at: '2026-11-05T00:00:00Z' },
        { family_id: 'fam-1', created_at: '2026-11-10T00:00:00Z' },
      ],
      clientRows: [{ client_id: CLIENT_ID, client_name: 'A47 Support', redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'] }],
    })
    const res = await listGet()
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      apps: [{
        clientId: CLIENT_ID,
        label: 'ChatGPT',
        claimedName: 'A47 Support',
        connectedAt: '2026-11-01T00:00:00Z',
        lastSignInAt: '2026-11-10T00:00:00Z',
      }],
    })
    const tokenRead = calls.find((call) => call.table === 'mcp_oauth_refresh_tokens')
    expect(tokenRead?.filters).toEqual(expect.arrayContaining([['publisher_id', PUBLISHER_ID], ['revoked_at', null]]))
  })

  it('disconnect revokes only this person\'s tokens for that app, and 404s when there are none', async () => {
    signedIn(PUBLISHER_ID)
    let calls = fakeService({ revokedRows: [{ id: 'one' }] })
    const ok = await disconnectDelete(new Request('http://x'), { params: Promise.resolve({ clientId: CLIENT_ID }) })
    expect(ok.status).toBe(200)
    expect(updatesOn(calls, 'mcp_oauth_refresh_tokens')[0].filters).toEqual(expect.arrayContaining([
      ['publisher_id', PUBLISHER_ID],
      ['client_id', CLIENT_ID],
      ['revoked_at', null],
    ]))

    calls = fakeService({ revokedRows: [] })
    expect((await disconnectDelete(new Request('http://x'), { params: Promise.resolve({ clientId: CLIENT_ID }) })).status).toBe(404)
    expect((await disconnectDelete(new Request('http://x'), { params: Promise.resolve({ clientId: 'not-an-id' }) })).status).toBe(404)
    expect(calls.length).toBe(1)
  })
})
