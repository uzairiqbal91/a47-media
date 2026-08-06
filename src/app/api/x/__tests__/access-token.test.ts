import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/**
 * The bug was that this route REPORTED SUCCESS WHEN IT FAILED.
 *
 * `.upsert()` does not throw — it resolves with `{ error }`. The old code ignored that and fell
 * through to `return { message: "Authentication successful! Token saved." }`. So the route told
 * the user their X account was connected while writing nothing at all to the database.
 *
 * A test that only checks the happy path cannot see that. Every test below drives a FAILURE and
 * asserts the route admits it — which is the property that was missing.
 */

const mockGetUser = vi.fn()
const mockUpsert = vi.fn()
const mockUpload = vi.fn()
const mockCookieGet = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: mockGetUser } }),
  createServiceClient: async () => ({
    from: () => ({ upsert: mockUpsert }),
    storage: { from: () => ({ upload: mockUpload }) },
  }),
}))

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: mockCookieGet, set: vi.fn() }),
}))

vi.mock('@/lib/social/oauth-tokens-storage', () => ({ OAUTH_TOKENS_BUCKET: 'oauth-tokens' }))

const { POST } = await import('../access-token/route')

const OK_TOKEN = { access_token: 'tok', refresh_token: 'ref', expires_in: 7200 }
const OK_PROFILE = { data: { id: '123', username: 'a47media' } }

function request() {
  return new Request('https://a47media.com/api/x/access-token', {
    method: 'POST',
    body: JSON.stringify({ code: 'auth-code', state: 'the-state' }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any
}

/** Both X calls succeed unless a test overrides them. Error bodies are wider than the
 * happy-path shapes — failure fixtures pass `title` / `error_description` / `error`. */
function mockX({
  token = OK_TOKEN as Record<string, unknown>,
  tokenOk = true,
  profile = OK_PROFILE as Record<string, unknown>,
  profileOk = true,
}: {
  token?: Record<string, unknown>
  tokenOk?: boolean
  profile?: Record<string, unknown>
  profileOk?: boolean
} = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.includes('/oauth2/token')
        ? { ok: tokenOk, status: tokenOk ? 200 : 400, json: async () => token }
        : { ok: profileOk, status: profileOk ? 200 : 403, json: async () => profile },
    ),
  )
}

beforeEach(() => {
  // These are module-level vi.fn()s, so their CALL HISTORY survives restoreAllMocks() — without
  // this, "not.toHaveBeenCalled()" sees a call from a previous test and fails for the wrong reason.
  for (const m of [mockGetUser, mockUpsert, mockUpload, mockCookieGet]) m.mockReset()

  vi.stubEnv('X_CLIENT_ID', 'cid')
  vi.stubEnv('X_CLIENT_SECRET', 'secret')
  vi.stubEnv('X_REDIRECT_URI', 'https://a47media.com/dashboard/settings/x-callback')

  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
  mockCookieGet.mockImplementation((k: string) =>
    k === 'x_oauth_state' ? { value: 'the-state' } : { value: 'verifier' },
  )
  mockUpload.mockResolvedValue({ error: null })
  mockUpsert.mockResolvedValue({ error: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  mockX()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('POST /api/x/access-token', () => {
  it('connects on the happy path', async () => {
    const res = await POST(request())
    expect(res.status).toBe(200)
    expect(mockUpsert).toHaveBeenCalledOnce()
  })

  it('DOES NOT report success when the database write fails — the headline bug', async () => {
    // This is exactly what a 42P10 looked like: upsert resolves with an error, and the old code
    // returned "Authentication successful! Token saved." anyway. The user saw a success toast and
    // a disconnected account, with nothing in the logs.
    mockUpsert.mockResolvedValue({
      error: { code: '42P10', message: 'no unique or exclusion constraint matching...' },
    })

    const res = await POST(request())
    const body = await res.json()

    expect(res.status).toBe(500)
    expect(body.message).toBeUndefined() // NOT "Authentication successful!"
    expect(body.error).toMatch(/could not save/i)
    // And it must be findable afterwards.
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('42P10'))
  })

  it('refuses when X rejects the profile read — no blank-username connection', async () => {
    // A 403 on /2/users/me is the classic "App is not attached to a Project" failure. The old code
    // read `profileData.data?.id` -> undefined and saved a connection with a NULL username: a row
    // that looks connected and cannot post.
    mockX({ profileOk: false, profile: { title: 'Unauthorized', detail: 'Not permitted' } })

    const res = await POST(request())

    expect(res.status).toBe(502)
    expect(mockUpsert).not.toHaveBeenCalled() // nothing half-written
  })

  it('surfaces X’s own words when the token exchange is rejected', async () => {
    mockX({ tokenOk: false, token: { error_description: 'Value passed for the redirect uri did not match' } })

    const res = await POST(request())
    const body = await res.json()

    expect(res.status).toBe(502)
    expect(body.error).toMatch(/redirect uri did not match/i)
  })

  it('logs the redirect_uri on rejection — the thing that identifies a portal mismatch', async () => {
    // X never says WHICH uri it expected. Ours is a public URL, so print it: the whole diagnosis
    // is a character-by-character diff against the X Developer Portal.
    mockX({ tokenOk: false, token: { error: 'invalid_request' } })

    await POST(request())

    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('https://a47media.com/dashboard/settings/x-callback'),
    )
  })

  it('fails loudly when X_REDIRECT_URI is unset, instead of sending X the string "undefined"', async () => {
    // `process.env.X_REDIRECT_URI!` type-checks and then sends `redirect_uri=undefined`, which X
    // rejects with a generic error that never mentions the URI. An unset variable and a mistyped
    // one were indistinguishable.
    vi.stubEnv('X_REDIRECT_URI', '')

    const res = await POST(request())

    expect(res.status).toBe(500)
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('not configured'),
      expect.stringContaining('X_REDIRECT_URI'),
    )
  })
})
