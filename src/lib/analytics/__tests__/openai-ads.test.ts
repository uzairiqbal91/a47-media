import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  adClickFromSearchParams,
  decodeAdClick,
  encodeAdClick,
  isSignupFromClick,
} from '../openai-ads'
import { buildConversionBody, recordAdFirstPayment, reportableTimestamp } from '../openai-ads-server'

const NOW = Date.parse('2026-11-19T10:00:00Z')
const sha = (v: string) => createHash('sha256').update(v).digest('hex')

describe('adClickFromSearchParams', () => {
  it('captures an OpenAI ad click (oppref) with its UTM tags', () => {
    const click = adClickFromSearchParams(new URLSearchParams('oppref=abc123&utm_campaign=launch&utm_content=film'), '/mcp', NOW)
    expect(click).toEqual({ source: 'chatgpt_ads', oppref: 'abc123', campaign: 'launch', content: 'film', path: '/mcp', at: NOW })
  })

  it('accepts a hand-tagged utm_source=chatgpt link without oppref', () => {
    expect(adClickFromSearchParams(new URLSearchParams('utm_source=ChatGPT'), '/mcp', NOW)?.oppref).toBeNull()
  })

  it('ignores ordinary visits and other ad sources', () => {
    expect(adClickFromSearchParams(new URLSearchParams(''), '/mcp', NOW)).toBeNull()
    expect(adClickFromSearchParams(new URLSearchParams('utm_source=google'), '/mcp', NOW)).toBeNull()
  })
})

describe('ad click cookie', () => {
  it('round-trips and rejects junk', () => {
    const click = adClickFromSearchParams(new URLSearchParams('oppref=x'), '/mcp', NOW)!
    expect(decodeAdClick(encodeAdClick(click))).toEqual(click)
    expect(decodeAdClick('not-json')).toBeNull()
    expect(decodeAdClick(encodeURIComponent('{"oppref":"x"}'))).toBeNull()
  })
})

describe('isSignupFromClick', () => {
  const click = { at: NOW }
  it('counts an account created after the click', () => {
    expect(isSignupFromClick(new Date(NOW + 10 * 60_000).toISOString(), click)).toBe(true)
  })
  it('does not count an existing account that logs in after the click', () => {
    expect(isSignupFromClick(new Date(NOW - 3 * 24 * 3600_000).toISOString(), click)).toBe(false)
  })
  it('does not count an account created after the 30-day window', () => {
    expect(isSignupFromClick(new Date(NOW + 31 * 24 * 3600_000).toISOString(), click)).toBe(false)
  })
})

describe('reportableTimestamp', () => {
  it('keeps recent times and clamps old or future ones to now', () => {
    expect(reportableTimestamp(NOW - 60_000, NOW)).toBe(NOW - 60_000)
    expect(reportableTimestamp(NOW - 8 * 24 * 3600_000, NOW)).toBe(NOW)
    expect(reportableTimestamp(NOW + 60_000, NOW)).toBe(NOW)
  })
})

describe('buildConversionBody', () => {
  it('hashes the email and user id and carries oppref, value and plan', () => {
    const body = buildConversionBody({
      id: 'first_paid_u1', type: 'subscription_created', timestampMs: NOW, oppref: 'abc',
      sourceUrl: 'https://a47media.com/dashboard/settings', email: '  Pat@Example.com ', userId: 'u1',
      amountCents: 2900, currency: 'usd', planId: 'creator',
    }, true)
    expect(body.validate_only).toBe(true)
    const [event] = body.events
    expect(event).toMatchObject({ id: 'first_paid_u1', type: 'subscription_created', oppref: 'abc', action_source: 'web' })
    expect(event.user).toEqual({ external_ids_sha256: [sha('u1')], emails_sha256: [sha('pat@example.com')] })
    expect(event.data).toEqual({ type: 'plan_enrollment', amount: 2900, currency: 'USD', plan_id: 'creator' })
  })

  it('omits oppref and value when there are none', () => {
    const [event] = buildConversionBody({
      id: 'signup_u1', type: 'registration_completed', timestampMs: NOW, oppref: null,
      sourceUrl: 'https://a47media.com/mcp', userId: 'u1',
    }, false).events
    expect(event).not.toHaveProperty('oppref')
    expect(event.data).toEqual({ type: 'customer_action' })
  })
})

describe('recordAdFirstPayment', () => {
  afterEach(() => vi.unstubAllEnvs())

  function serviceReturning(rows: unknown[]) {
    const chain = {
      update: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      is: vi.fn(() => chain),
      select: vi.fn(async () => ({ data: rows, error: null })),
    }
    return {
      from: vi.fn(() => chain),
      auth: { admin: { getUserById: vi.fn(async () => ({ data: { user: { email: 'a@b.co' } } })) } },
      chain,
    }
  }

  it('does nothing for a zero-amount invoice', async () => {
    const service = serviceReturning([])
    await recordAdFirstPayment(service as never, { publisherId: 'u1', invoiceId: 'in_1', amountCents: 0, currency: 'usd', paidAtMs: NOW, planId: null })
    expect(service.from).not.toHaveBeenCalled()
  })

  it('only marks a row whose first payment is still unrecorded, and never throws without config', async () => {
    vi.stubEnv('OPENAI_ADS_CAPI_KEY', '')
    const service = serviceReturning([{ user_id: 'u1', oppref: 'abc', landing_path: '/mcp' }])
    await expect(recordAdFirstPayment(service as never, { publisherId: 'u1', invoiceId: 'in_1', amountCents: 2900, currency: 'usd', paidAtMs: NOW, planId: 'creator' })).resolves.toBeUndefined()
    expect(service.chain.is).toHaveBeenCalledWith('paid_at', null)
    expect(service.chain.eq).toHaveBeenCalledWith('user_id', 'u1')
  })
})
