import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { eventClick, eventSlug, isOpenAiAdSource } from '@/lib/analytics/event-links'
import { AD_CLICK_COOKIE, decodeAdClick } from '@/lib/analytics/openai-ads'
import { claimAdSignup, recordAdFirstPayment } from '@/lib/analytics/openai-ads-server'
import { GET } from '@/app/e/[slug]/route'

const NOW = Date.parse('2026-11-22T10:00:00Z')

describe('ENG-2271 event links', () => {
  it('accepts short plain event names only', () => {
    expect(eventSlug('PIVOT')).toBe('pivot')
    expect(eventSlug('kl-ai-meetup-dec')).toBe('kl-ai-meetup-dec')
    for (const bad of ['', 'a', '-pivot', 'pivot!', 'a'.repeat(41), '../admin', null]) expect(eventSlug(bad)).toBeNull()
  })

  it('tags the click as the event, never as a ChatGPT ad', () => {
    expect(eventClick('pivot', NOW)).toEqual({ source: 'event:pivot', oppref: null, campaign: 'pivot', content: null, path: '/e/pivot', at: NOW })
    expect(isOpenAiAdSource('event:pivot')).toBe(false)
    expect(isOpenAiAdSource('chatgpt_ads')).toBe(true)
  })

  it('/e/<event> stores the event click and sends the visitor to sign up', async () => {
    const res = await GET(new NextRequest('https://a47media.com/e/Pivot'), { params: Promise.resolve({ slug: 'Pivot' }) })
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe('https://a47media.com/auth/sign-up')
    const click = decodeAdClick(res.cookies.get(AD_CLICK_COOKIE)?.value)
    expect(click).toMatchObject({ source: 'event:pivot', path: '/e/pivot' })
  })

  it('keeps the link\'s utm_content tag', async () => {
    const res = await GET(new NextRequest('https://a47media.com/e/pivot?utm_content=slide3'), { params: Promise.resolve({ slug: 'pivot' }) })
    expect(decodeAdClick(res.cookies.get(AD_CLICK_COOKIE)?.value)).toMatchObject({ source: 'event:pivot', content: 'slide3' })
  })

  it('never overwrites a ChatGPT ad click still waiting to be claimed', async () => {
    const ad = encodeURIComponent(JSON.stringify({ source: 'chatgpt_ads', oppref: 'abc', campaign: null, content: null, path: '/mcp', at: Date.now() - 60_000 }))
    const req = new NextRequest('https://a47media.com/e/pivot', { headers: { cookie: `${AD_CLICK_COOKIE}=${ad}` } })
    const res = await GET(req, { params: Promise.resolve({ slug: 'pivot' }) })
    expect(res.headers.get('location')).toBe('https://a47media.com/auth/sign-up')
    expect(res.cookies.get(AD_CLICK_COOKIE)).toBeUndefined()
  })

  it('/e/<bad name> goes home and stores nothing', async () => {
    const res = await GET(new NextRequest('https://a47media.com/e/x!'), { params: Promise.resolve({ slug: 'x!' }) })
    expect(res.headers.get('location')).toBe('https://a47media.com/')
    expect(res.cookies.get(AD_CLICK_COOKIE)).toBeUndefined()
  })
})

describe('ENG-2271 event sign-ups and payments stay out of OpenAI reporting', () => {
  const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }))
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_OPENAI_ADS_PIXEL_ID', 'pixel')
    vi.stubEnv('OPENAI_ADS_CAPI_KEY', 'key')
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockClear()
  })
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

  it('records an event sign-up without sending a conversion', async () => {
    const chain = { upsert: vi.fn(() => chain), select: vi.fn(async () => ({ data: [{ user_id: 'u1' }], error: null })), update: vi.fn(() => chain), eq: vi.fn(async () => ({})) }
    const service = { from: vi.fn(() => chain) }
    const outcome = await claimAdSignup(service as never, {
      user: { id: 'u1', email: 'a@b.co', created_at: new Date(NOW).toISOString() },
      click: eventClick('pivot', NOW),
      oppref: null,
      obref: null,
      ipAddress: null,
      userAgent: null,
    })
    expect(outcome).toBe('claimed')
    expect(chain.upsert).toHaveBeenCalledWith(expect.objectContaining({ source: 'event:pivot' }), expect.anything())
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('records an event payer\'s first payment without sending a conversion', async () => {
    const chain = { update: vi.fn(() => chain), eq: vi.fn(() => chain), is: vi.fn(() => chain), select: vi.fn(async () => ({ data: [{ user_id: 'u1', oppref: null, landing_path: '/e/pivot', source: 'event:pivot' }], error: null })) }
    const getUserById = vi.fn()
    const service = { from: vi.fn(() => chain), auth: { admin: { getUserById } } }
    await recordAdFirstPayment(service as never, { publisherId: 'u1', invoiceId: 'in_1', amountCents: 4900, currency: 'usd', paidAtMs: NOW, planId: 'editor' })
    expect(chain.update).toHaveBeenCalledWith(expect.objectContaining({ paid_amount_cents: 4900 }))
    expect(getUserById).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
