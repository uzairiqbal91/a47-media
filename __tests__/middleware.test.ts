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
