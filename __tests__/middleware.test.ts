/**
 * Tests for `src/middleware.ts` — ENG-28 www→apex canonicalization.
 *
 * The early 308 branch must fire ONLY on the exact www host (no loop on apex;
 * preview/vercel.app/localhost untouched), preserve path + query, and never
 * let a protocol-relative pathname escape the apex host.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@supabase/ssr', () => ({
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
