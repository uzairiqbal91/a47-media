/**
 * Tests for `POST /api/checkout/session` — ENG-28 host-derived return origin.
 *
 * The Stripe success/cancel URLs must point at the host the user is actually
 * browsing (Supabase auth cookies are host-only), derived from the request's
 * x-forwarded-host/host headers, with proto derivation (localhost → http) and
 * the env fallback chain (NEXT_PUBLIC_SITE_URL → VERCEL_URL → localhost:3000)
 * when no host header is present.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))

vi.mock('@/lib/stripe', () => ({
  getStripe: vi.fn(),
  getStripePriceId: vi.fn(),
}))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getStripe, getStripePriceId } from '@/lib/stripe'
import { POST } from '@/app/api/checkout/session/route'

const getUser = vi.fn()
const single = vi.fn()
const createCheckoutSession = vi.fn()

function mockHappyPath() {
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser },
  } as never)
  getUser.mockResolvedValue({
    data: { user: { id: 'user-1', email: 'u@example.com' } },
  })

  vi.mocked(createServiceClient).mockResolvedValue({
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ single }),
      }),
    }),
  } as never)
  single.mockResolvedValue({ data: { balance: 0 }, error: null })

  vi.mocked(getStripePriceId).mockReturnValue('price_test_123')
  vi.mocked(getStripe).mockReturnValue({
    checkout: { sessions: { create: createCheckoutSession } },
  } as never)
  createCheckoutSession.mockResolvedValue({
    url: 'https://checkout.stripe.com/session',
  })
}

/** The route types `req: Request` and only reads headers + json — a plain
 *  Request keeps us honest about which headers are actually present (a
 *  NextRequest would inject a host header from its URL). */
function checkoutRequest(headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/api/checkout/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ tierName: 'Starter' }),
  })
}

async function createdSuccessUrl(): Promise<string> {
  expect(createCheckoutSession).toHaveBeenCalledOnce()
  const args = createCheckoutSession.mock.calls[0][0] as { success_url: string }
  return args.success_url
}

beforeEach(() => {
  vi.clearAllMocks()
  mockHappyPath()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('POST /api/checkout/session — getSiteUrl host derivation (ENG-28)', () => {
  it('uses x-forwarded-host + x-forwarded-proto verbatim when both are present', async () => {
    const res = await POST(
      checkoutRequest({
        'x-forwarded-host': 'a47media.com',
        'x-forwarded-proto': 'https',
      })
    )
    expect(res.status).toBe(200)
    expect(await createdSuccessUrl()).toBe(
      'https://a47media.com/dashboard/settings?tab=billing&success=true'
    )
  })

  it('prefers x-forwarded-host over host', async () => {
    const res = await POST(
      checkoutRequest({
        'x-forwarded-host': 'a47media.com',
        host: 'ignored.example',
        'x-forwarded-proto': 'https',
      })
    )
    expect(res.status).toBe(200)
    expect(await createdSuccessUrl()).toContain('https://a47media.com/')
  })

  it('falls back to the host header and defaults non-localhost to https', async () => {
    const res = await POST(checkoutRequest({ host: 'a47media.com' }))
    expect(res.status).toBe(200)
    expect(await createdSuccessUrl()).toContain('https://a47media.com/')
  })

  it('defaults proto to http for localhost hosts', async () => {
    const res = await POST(checkoutRequest({ host: 'localhost:3000' }))
    expect(res.status).toBe(200)
    expect(await createdSuccessUrl()).toContain('http://localhost:3000/')
  })

  it('defaults proto to http for 127.0.0.1 hosts', async () => {
    const res = await POST(checkoutRequest({ host: '127.0.0.1:3000' }))
    expect(res.status).toBe(200)
    expect(await createdSuccessUrl()).toContain('http://127.0.0.1:3000/')
  })

  it('uses NEXT_PUBLIC_SITE_URL when no host headers are present', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://a47media.com')
    vi.stubEnv('VERCEL_URL', '')
    const res = await POST(checkoutRequest())
    expect(res.status).toBe(200)
    expect(await createdSuccessUrl()).toContain('https://a47media.com/')
  })

  it('falls back to VERCEL_URL when NEXT_PUBLIC_SITE_URL is unset', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', '')
    vi.stubEnv('VERCEL_URL', 'preview-abc.vercel.app')
    const res = await POST(checkoutRequest())
    expect(res.status).toBe(200)
    expect(await createdSuccessUrl()).toContain('https://preview-abc.vercel.app/')
  })

  it('falls back to http://localhost:3000 when nothing else is available', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', '')
    vi.stubEnv('VERCEL_URL', '')
    const res = await POST(checkoutRequest())
    expect(res.status).toBe(200)
    expect(await createdSuccessUrl()).toContain('http://localhost:3000/')
  })
})

describe('POST /api/checkout/session — sandboxed deploys (ENG-725)', () => {
  it('returns 503 before the price lookup when a sandbox has no Stripe test key', async () => {
    vi.stubEnv('PREVIEW_FORCE_VENDOR_MOCK', 'true')
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'cursor/eng-725-x')
    vi.stubEnv('STRIPE_SECRET_KEY', '')
    vi.mocked(getStripePriceId).mockReturnValue(undefined as never)

    const res = await POST(checkoutRequest({ host: 'localhost:3000' }))

    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ stripeMode: 'unset' })
    expect(createCheckoutSession).not.toHaveBeenCalled()
  })

  it('leaves the staging branch demo on its normal checkout path', async () => {
    vi.stubEnv('PREVIEW_FORCE_VENDOR_MOCK', 'true')
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'staging')

    const res = await POST(checkoutRequest({ host: 'stg.a47media.com' }))

    expect(res.status).toBe(200)
  })

  it('refuses a pack whose extra usage (credits × 15 cents) would pass the $100k ceiling (ENG-1142)', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_123')
    mockHappyPath()
    // Starter = 60 credits = 900 cents; 9,999,200 + 900 > 10,000,000.
    single.mockResolvedValue({ data: { balance: 9_999_200 }, error: null })

    const res = await POST(checkoutRequest({ host: 'localhost:3000' }))

    expect(res.status).toBe(400)
    expect(createCheckoutSession).not.toHaveBeenCalled()
  })

  it('still sells a pack under the ceiling and keeps the pack credits in metadata (ENG-1142)', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_123')
    mockHappyPath()
    single.mockResolvedValue({ data: { balance: 9_999_100 }, error: null })

    const res = await POST(checkoutRequest({ host: 'localhost:3000' }))

    expect(res.status).toBe(200)
    expect(createCheckoutSession).toHaveBeenCalledWith(expect.objectContaining({
      metadata: expect.objectContaining({ credits: '60' }),
    }))
  })
})
