/**
 * Tests for `src/middleware.ts` — ENG-28 www→apex canonicalization.
 *
 * The early 308 branch must fire ONLY on the exact www host (no loop on apex;
 * preview/vercel.app/localhost untouched), preserve path + query, and never
 * let a protocol-relative pathname escape the apex host.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@supabase/ssr', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@supabase/ssr')>()),
  createServerClient: vi.fn(),
}))

import { createServerClient } from '@supabase/ssr'
import { middleware } from '@/middleware'

const getUser = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createServerClient).mockReturnValue({
    auth: { getUser },
  } as never)
  getUser.mockResolvedValue({ data: { user: null } })
})

/**
 * NB: neither Request nor NextRequest auto-populates the `host` header from
 * the URL — production Host/x-forwarded-host headers must be passed explicitly
 * in the headers init (this mirrors what Vercel's edge actually sends).
 */
function req(url: string, headers: Record<string, string> = {}) {
  return new NextRequest(url, { headers })
}

describe('middleware — www→apex canonicalization (ENG-28)', () => {
  it('308s www.a47media.com to apex preserving path + query', async () => {
    const res = await middleware(
      req('https://www.a47media.com/dashboard/settings?tab=billing&success=true', {
        host: 'www.a47media.com',
      })
    )
    expect(res.status).toBe(308)
    expect(res.headers.get('location')).toBe(
      'https://a47media.com/dashboard/settings?tab=billing&success=true'
    )
  })

  it('redirects when only x-forwarded-host is www', async () => {
    const res = await middleware(
      req('https://internal/pricing', { 'x-forwarded-host': 'www.a47media.com' })
    )
    expect(res.status).toBe(308)
    expect(res.headers.get('location')).toBe('https://a47media.com/pricing')
  })

  it('308s POSTs to www API paths too (documents current behavior — webhook senders must be registered on apex)', async () => {
    const res = await middleware(
      new NextRequest('https://www.a47media.com/api/webhook/stripe', {
        method: 'POST',
        headers: { host: 'www.a47media.com' },
        body: '{}',
      })
    )
    expect(res.status).toBe(308)
    expect(res.headers.get('location')).toBe(
      'https://a47media.com/api/webhook/stripe'
    )
  })

  it('never lets a protocol-relative pathname escape the apex host', async () => {
    const res = await middleware(
      req('https://www.a47media.com//evil.com/x', { host: 'www.a47media.com' })
    )
    expect(res.status).toBe(308)
    const location = res.headers.get('location')!
    // The security property is the HOST, not the string: '//evil.com/x' must
    // remain a path on apex (with the old `new URL(path, base)` construction
    // it would have parsed as a protocol-relative URL and escaped to evil.com).
    expect(new URL(location).hostname).toBe('a47media.com')
    expect(new URL(location).pathname).toBe('//evil.com/x')
  })

  it('does not redirect apex', async () => {
    const res = await middleware(req('https://a47media.com/pricing'))
    expect(res.status).not.toBe(308)
  })

  it('does not redirect Vercel preview hosts', async () => {
    const res = await middleware(
      req('https://a47-newsroom-git-eng-28-a47-media.vercel.app/pricing')
    )
    expect(res.status).not.toBe(308)
  })

  it('does not redirect localhost', async () => {
    const res = await middleware(req('http://localhost:3000/pricing'))
    expect(res.status).not.toBe(308)
  })
})

/**
 * A signed-in visitor typing the bare domain should land in the product, not on the
 * pitch page with a "Sign in" button. The bounce is scoped to the exact homepage —
 * the rest of the marketing tree stays readable while signed in.
 */
describe('middleware — signed-in visitors bounce off the marketing homepage', () => {
  const signedIn = () =>
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

  it('sends a signed-in visitor from / to /dashboard', async () => {
    signedIn()
    const res = await middleware(req('https://a47media.com/'))
    expect(res.status).toBe(307)
    expect(new URL(res.headers.get('location')!).pathname).toBe('/dashboard')
  })

  it('leaves a signed-OUT visitor on the homepage', async () => {
    const res = await middleware(req('https://a47media.com/'))
    expect(res.headers.get('location')).toBeNull()
  })

  it('leaves the other marketing pages alone for a signed-in visitor', async () => {
    signedIn()
    for (const path of ['/about-us', '/contact', '/terms-of-service']) {
      const res = await middleware(req(`https://a47media.com${path}`))
      expect(res.headers.get('location'), `${path} must not redirect`).toBeNull()
    }
  })

  it('does not bounce a path that merely starts with a slash', async () => {
    // Guards against a `startsWith('/')` regression, which would match every URL
    // on the site and lock a signed-in user out of everything but /dashboard.
    signedIn()
    const res = await middleware(req('https://a47media.com/privacy-policy'))
    expect(res.headers.get('location')).toBeNull()
  })

  it('still canonicalizes www before the homepage bounce (one redirect, not a chain)', async () => {
    signedIn()
    const res = await middleware(req('https://www.a47media.com/', { host: 'www.a47media.com' }))
    expect(res.status).toBe(308)
    expect(res.headers.get('location')).toBe('https://a47media.com/')
  })
})

/**
 * The logout bug hiding behind every redirect in this file.
 *
 * `getUser()` rotates an expiring token and writes the replacement cookies onto the
 * response the cookie handlers keep reassigning. A redirect built from scratch is a
 * DIFFERENT response and silently drops them, so the browser keeps the refresh token
 * that was just rotated out and is signed out on its next request. Asserting the
 * redirect STATUS would not catch this — only the Set-Cookie header does.
 */
describe('middleware — redirects carry a refreshed session', () => {
  /** Mimics @supabase/ssr rotating a token during getUser(). */
  function rotateTokenDuringGetUser(user: { id: string } | null) {
    vi.mocked(createServerClient).mockImplementation(((_url: string, _key: string, opts: {
      cookies: { setAll: (c: Array<{ name: string; value: string; options: Record<string, unknown> }>) => void }
    }) => ({
      auth: {
        getUser: async () => {
          opts.cookies.setAll([{ name: 'sb-access-token', value: 'ROTATED', options: { path: '/' } }])
          return { data: { user } }
        },
      },
    })) as never)
  }

  it('keeps the rotated cookie when bouncing a signed-in visitor off /', async () => {
    rotateTokenDuringGetUser({ id: 'user-1' })
    const res = await middleware(req('https://a47media.com/'))

    expect(new URL(res.headers.get('location')!).pathname).toBe('/dashboard')
    expect(res.cookies.get('sb-access-token')?.value).toBe('ROTATED')
  })

  it('keeps the rotated cookie when bouncing a signed-out visitor off /dashboard', async () => {
    rotateTokenDuringGetUser(null)
    const res = await middleware(req('https://a47media.com/dashboard'))

    expect(new URL(res.headers.get('location')!).pathname).toBe('/auth/login')
    expect(res.cookies.get('sb-access-token')?.value).toBe('ROTATED')
  })

  it('keeps the rotated cookie when bouncing a signed-in visitor off /auth/login', async () => {
    rotateTokenDuringGetUser({ id: 'user-1' })
    const res = await middleware(req('https://a47media.com/auth/login'))

    expect(new URL(res.headers.get('location')!).pathname).toBe('/dashboard')
    expect(res.cookies.get('sb-access-token')?.value).toBe('ROTATED')
  })
})

describe('middleware — a refreshed session keeps every cookie chunk (ENG-1352)', () => {
  type Chunk = { name: string; value: string; options?: Record<string, unknown> }
  /** Either cookie API @supabase/ssr accepts: it writes a chunked session through `set` once per chunk on the old one. */
  type Cookies = { setAll?: (c: Chunk[]) => void; set?: (name: string, value: string, options?: Record<string, unknown>) => void }
  const chunks = [
    { name: 'sb-x-auth-token.0', value: 'A'.repeat(3180), options: { path: '/', maxAge: 34560000 } },
    { name: 'sb-x-auth-token.1', value: 'B'.repeat(2000), options: { path: '/', maxAge: 34560000 } },
  ]

  function refreshingClient(user: { id: string } | null) {
    vi.mocked(createServerClient).mockImplementation(((_url: string, _key: string, opts: { cookies: Cookies }) => ({
      auth: {
        getUser: async () => {
          if (opts.cookies.setAll) opts.cookies.setAll(chunks)
          else if (opts.cookies.set) for (const c of chunks) opts.cookies.set(c.name, c.value, c.options)
          else throw new Error('the middleware gave Supabase no way to write cookies')
          return { data: { user } }
        },
      },
    })) as never)
  }

  function setCookieNames(res: Response): string[] {
    return res.headers.getSetCookie().map((c) => c.split('=')[0])
  }

  it('sends BOTH chunks of a two-chunk session to the browser', async () => {
    refreshingClient({ id: 'u1' })
    const res = await middleware(req('https://a47media.com/dashboard', { host: 'a47media.com' }))
    expect(setCookieNames(res)).toEqual(['sb-x-auth-token.0', 'sb-x-auth-token.1'])
  })

  it('carries both chunks onto an auth redirect', async () => {
    refreshingClient({ id: 'u1' })
    const res = await middleware(req('https://a47media.com/', { host: 'a47media.com' }))
    expect(res.status).toBe(307)
    expect(setCookieNames(res)).toEqual(['sb-x-auth-token.0', 'sb-x-auth-token.1'])
  })

  it('passes both refreshed chunks on to the page rendering this same request', async () => {
    refreshingClient({ id: 'u1' })
    const res = await middleware(req('https://a47media.com/dashboard', { host: 'a47media.com' }))
    const forwarded = res.headers.get('x-middleware-request-cookie') ?? ''
    expect(forwarded).toContain('sb-x-auth-token.0=')
    expect(forwarded).toContain('sb-x-auth-token.1=')
  })

  it('keeps cookies from an earlier write in the same request, and drops a removed chunk', async () => {
    vi.mocked(createServerClient).mockImplementation(((_url: string, _key: string, opts: { cookies: Cookies }) => ({
      auth: {
        getUser: async () => {
          opts.cookies.setAll?.([{ name: 'sb-x-auth-token-code-verifier', value: '', options: { path: '/', maxAge: 0 } }])
          opts.cookies.setAll?.(chunks)
          return { data: { user: { id: 'u1' } } }
        },
      },
    })) as never)
    const res = await middleware(new NextRequest('https://a47media.com/dashboard', { headers: { host: 'a47media.com', cookie: 'sb-x-auth-token-code-verifier=v1' } }))
    expect(setCookieNames(res)).toEqual(['sb-x-auth-token-code-verifier', 'sb-x-auth-token.0', 'sb-x-auth-token.1'])
    expect(res.headers.get('x-middleware-request-cookie') ?? '').not.toContain('code-verifier')
  })
})

/**
 * ENG-1355 — a browser already holding a damaged session cookie (from before ENG-1352) crashed
 * auth-js ("Cannot create property 'user' on string") and looped between login and the dashboard.
 * The middleware must clear it before Supabase reads it, so the user lands on login once.
 */
describe('middleware — a damaged session cookie is cleared, not looped on (ENG-1355)', () => {
  const session = JSON.stringify({ access_token: 'at', refresh_token: 'rt', expires_at: 2_000_000_000, user: { id: 'u1' } })
  const encoded = 'base64-' + Buffer.from(session).toString('base64url')

  function withCookies(path: string, cookies: Record<string, string>) {
    const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ')
    return new NextRequest(`https://a47media.com${path}`, { headers: { host: 'a47media.com', cookie } })
  }
  /** name -> true when the response tells the browser to delete it. */
  function deletions(res: Response): Record<string, boolean> {
    return Object.fromEntries(
      res.headers.getSetCookie().map((c) => [c.split('=')[0], /Max-Age=0/i.test(c) && c.split(';')[0].endsWith('=')])
    )
  }
  /** The cookies Supabase was handed to read. */
  function seenBySupabase(): string[] {
    const opts = vi.mocked(createServerClient).mock.calls[0][2] as { cookies: { getAll: () => Array<{ name: string }> } }
    return opts.cookies.getAll().map((c) => c.name)
  }

  it('a lone second chunk: lands on login with that cookie cleared', async () => {
    const res = await middleware(withCookies('/dashboard', { 'sb-x-auth-token.1': 'B'.repeat(200) }))
    expect(res.status).toBe(307)
    expect(new URL(res.headers.get('location')!).pathname).toBe('/auth/login')
    expect(deletions(res)).toEqual({ 'sb-x-auth-token.1': true })
    expect(seenBySupabase()).toEqual([])
  })

  it('a value that is a bare string, not a session: cleared before Supabase reads it', async () => {
    const res = await middleware(withCookies('/dashboard', { 'sb-x-auth-token': 'eyJhbGciOi.bare.token' }))
    expect(new URL(res.headers.get('location')!).pathname).toBe('/auth/login')
    expect(deletions(res)).toEqual({ 'sb-x-auth-token': true })
    expect(seenBySupabase()).toEqual([])
    expect(res.headers.get('x-middleware-request-cookie') ?? '').not.toContain('sb-x-auth-token')
  })

  it('an encoded value that decodes to a JSON string (the crash in the logs): cleared', async () => {
    const asString = 'base64-' + Buffer.from(JSON.stringify('sb-x-auth-token=' + session)).toString('base64url')
    const res = await middleware(withCookies('/dashboard', { 'sb-x-auth-token': asString }))
    expect(deletions(res)).toEqual({ 'sb-x-auth-token': true })
  })

  it('a chunked session whose halves do not join into a session: every chunk cleared', async () => {
    const res = await middleware(withCookies('/dashboard', { 'sb-x-auth-token.0': encoded.slice(0, 40), 'sb-x-auth-token.1': 'garbage' }))
    expect(deletions(res)).toEqual({ 'sb-x-auth-token.0': true, 'sb-x-auth-token.1': true })
  })

  it('on the login page itself: no redirect, the cookie is cleared so they can sign in', async () => {
    const res = await middleware(withCookies('/auth/login', { 'sb-x-auth-token.1': 'B' }))
    expect(res.headers.get('location')).toBeNull()
    expect(deletions(res)).toEqual({ 'sb-x-auth-token.1': true })
  })

  it('leaves a healthy session alone, whole or chunked', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    const whole = await middleware(withCookies('/dashboard', { 'sb-x-auth-token': encoded }))
    expect(whole.headers.getSetCookie()).toEqual([])
    expect(seenBySupabase()).toEqual(['sb-x-auth-token'])

    vi.mocked(createServerClient).mockClear()
    const half = Math.ceil(encoded.length / 2)
    const chunked = await middleware(
      withCookies('/dashboard', { 'sb-x-auth-token.0': encoded.slice(0, half), 'sb-x-auth-token.1': encoded.slice(half) })
    )
    expect(chunked.headers.getSetCookie()).toEqual([])
    expect(chunked.headers.get('location')).toBeNull()
    expect(seenBySupabase()).toEqual(['sb-x-auth-token.0', 'sb-x-auth-token.1'])
  })

  it('a healthy whole session with stale chunks beside it: only the stale chunks go', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    const res = await middleware(
      withCookies('/dashboard', { 'sb-x-auth-token': encoded, 'sb-x-auth-token.1': 'stale', 'sb-x-auth-token-code-verifier': 'v1' })
    )
    expect(res.headers.get('location')).toBeNull()
    expect(deletions(res)).toEqual({ 'sb-x-auth-token.1': true })
    expect(seenBySupabase()).toEqual(['sb-x-auth-token', 'sb-x-auth-token-code-verifier'])
  })

  it('a session Supabase writes on the same request wins over the clearing', async () => {
    vi.mocked(createServerClient).mockImplementation(((_url: string, _key: string, opts: {
      cookies: { setAll: (c: Array<{ name: string; value: string; options: Record<string, unknown> }>) => void }
    }) => ({
      auth: {
        getUser: async () => {
          opts.cookies.setAll([{ name: 'sb-x-auth-token', value: encoded, options: { path: '/' } }])
          return { data: { user: { id: 'u1' } } }
        },
      },
    })) as never)
    const res = await middleware(withCookies('/dashboard', { 'sb-x-auth-token': 'not-a-session' }))
    expect(res.cookies.get('sb-x-auth-token')?.value).toBe(encoded)
  })
})

describe('middleware — Markdown for agents (ENG-2298)', () => {
  const rewriteOf = (res: Response) => {
    const target = res.headers.get('x-middleware-rewrite')
    return target ? new URL(target) : null
  }

  it('rewrites Accept: text/markdown on the homepage to /agent-markdown, before any auth work', async () => {
    const res = await middleware(req('https://a47media.com/', { host: 'a47media.com', accept: 'text/markdown' }))
    const target = rewriteOf(res)!
    expect(target.pathname).toBe('/agent-markdown')
    expect(res.headers.get('x-middleware-request-x-a47-agent-path')).toBe('/')
    expect(getUser).not.toHaveBeenCalled()
  })

  it('rewrites a missing path, top-level or deeper, so it gets a Markdown 404', async () => {
    for (const path of ['/__ora-404-probe-buzagkjb', '/about-us/x']) {
      const res = await middleware(req(`https://a47media.com${path}`, { host: 'a47media.com', accept: 'text/markdown' }))
      expect(rewriteOf(res)?.pathname, path).toBe('/agent-markdown')
      expect(res.headers.get('x-middleware-request-x-a47-agent-path'), path).toBe(path)
    }
  })

  it('sends browsers on to the HTML page', async () => {
    const res = await middleware(req('https://a47media.com/', { host: 'a47media.com', accept: 'text/html' }))
    expect(rewriteOf(res)).toBeNull()
    expect(res.headers.get('x-middleware-next')).toBe('1')
  })

  it('still sends a signed-in visitor on the homepage to the dashboard', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    const res = await middleware(req('https://a47media.com/', { host: 'a47media.com', accept: 'text/html' }))
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe('https://a47media.com/dashboard')
  })
})
