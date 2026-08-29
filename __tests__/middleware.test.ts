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
    for (const path of ['/how-it-works', '/company', '/customers', '/contact']) {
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
      cookies: { set: (n: string, v: string, o: Record<string, unknown>) => void }
    }) => ({
      auth: {
        getUser: async () => {
          opts.cookies.set('sb-access-token', 'ROTATED', { path: '/' })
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
