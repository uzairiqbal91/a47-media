import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  GA_MEASUREMENT_ID,
  LEAVE_WAIT_MS,
  authEventForUser,
  contactMethodForHref,
  decodeAuthEvent,
  encodeAuthEvent,
  analyticsAccountType,
  generationKindForUrl,
  identifyUser,
  trackEvent,
  trackEventBeforeLeaving,
  trackEventOnce,
} from '../gtag'

const NOW = Date.parse('2026-09-14T10:00:00Z')
const minutesAgo = (m: number) => new Date(NOW - m * 60 * 1000).toISOString()

describe('authEventForUser', () => {
  it('reports a Google account created moments ago as a sign_up', () => {
    expect(
      authEventForUser({ created_at: minutesAgo(1), app_metadata: { provider: 'google' } }, NOW),
    ).toEqual({ name: 'sign_up', method: 'google' })
  })

  it('reports an older Google account as a login', () => {
    expect(
      authEventForUser({ created_at: minutesAgo(60), app_metadata: { provider: 'google' } }, NOW),
    ).toEqual({ name: 'login', method: 'google' })
  })

  it('ignores email/password accounts — the sign-up page already counted them', () => {
    expect(
      authEventForUser({ created_at: minutesAgo(1), app_metadata: { provider: 'email' } }, NOW),
    ).toBeNull()
    expect(authEventForUser({ created_at: minutesAgo(1) }, NOW)).toBeNull()
  })

  it('treats an unparseable created_at as a login rather than a sign_up', () => {
    expect(
      authEventForUser({ created_at: 'not-a-date', app_metadata: { provider: 'google' } }, NOW),
    ).toEqual({ name: 'login', method: 'google' })
  })
})

describe('auth event cookie', () => {
  it('round-trips through the cookie value', () => {
    const event = { name: 'sign_up' as const, method: 'google' }
    expect(decodeAuthEvent(encodeAuthEvent(event))).toEqual(event)
  })

  it('rejects anything that is not one of the two auth events', () => {
    expect(decodeAuthEvent(undefined)).toBeNull()
    expect(decodeAuthEvent('')).toBeNull()
    expect(decodeAuthEvent('purchase:google')).toBeNull()
    expect(decodeAuthEvent('login')).toBeNull()
  })
})

describe('contactMethodForHref', () => {
  it('names mailto links and cal.com booking links', () => {
    expect(contactMethodForHref('mailto:ali@a47.ae')).toBe('email')
    expect(contactMethodForHref('https://cal.com/alirizvi-a47/30min')).toBe('cal_link')
    expect(contactMethodForHref('https://app.cal.com/x')).toBe('cal_link')
  })

  it('ignores ordinary links, anchors and look-alike hosts', () => {
    expect(contactMethodForHref('/contact')).toBeNull()
    expect(contactMethodForHref('#pricing')).toBeNull()
    expect(contactMethodForHref('https://a47news.ai')).toBeNull()
    expect(contactMethodForHref('https://notcal.com/x')).toBeNull()
    expect(contactMethodForHref(null)).toBeNull()
  })
})

describe('dataLayer shim', () => {
  afterEach(() => {
    delete window.dataLayer
  })

  it('pushes gtag commands as arguments objects, the shape gtag.js consumes', () => {
    trackEvent('contact_request', { method: 'email' })
    identifyUser('user-123', true)

    const layer = window.dataLayer ?? []
    expect(layer).toHaveLength(3)
    for (const entry of layer) {
      expect(Object.prototype.toString.call(entry)).toBe('[object Arguments]')
    }
    expect(Array.from(layer[0] as ArrayLike<unknown>)).toEqual([
      'event',
      'contact_request',
      { method: 'email' },
    ])
    expect(Array.from(layer[1] as ArrayLike<unknown>)).toEqual([
      'set',
      'user_properties',
      { account_type: 'staff' },
    ])
    expect(Array.from(layer[2] as ArrayLike<unknown>)).toEqual(['set', { user_id: 'user-123' }])
  })
})

describe('ENG-2252 free-to-paid events', () => {
  afterEach(() => {
    delete window.dataLayer
    window.localStorage.clear()
  })

  const pushed = () => (window.dataLayer ?? []).map((entry) => Array.from(entry as ArrayLike<unknown>))

  it('labels accounts the free-plan gate blocked, so reports can leave out throwaway sign-ups', () => {
    expect(analyticsAccountType(true, true)).toBe('staff')
    expect(analyticsAccountType(false, true)).toBe('blocked')
    expect(analyticsAccountType(false)).toBe('client')
  })

  it('sends the plan as a user property', () => {
    identifyUser('user-1', false, { plan: 'free', freeUsageBlocked: false })
    expect(pushed()[0]).toEqual(['set', 'user_properties', { account_type: 'client', plan: 'free' }])
  })

  it('leaves the account properties alone when a layout does not know the plan', () => {
    identifyUser('user-1', false)
    expect(pushed()).toEqual([['set', { user_id: 'user-1' }]])
  })

  it('names the studio from the submit path', () => {
    expect(generationKindForUrl('/api/v1/ai-images')).toBe('image')
    expect(generationKindForUrl('/api/v1/ai-videos')).toBe('video')
    expect(generationKindForUrl('/api/audio-scenes')).toBe('other')
  })

  it('gives an event sent right before leaving the site time to go out', async () => {
    vi.useFakeTimers()
    window.google_tag_manager = { [GA_MEASUREMENT_ID]: {} }
    try {
      const left = vi.fn()
      const hidden = vi.fn()
      window.addEventListener('pagehide', hidden, { once: true })
      const leaving = trackEventBeforeLeaving('begin_checkout', { plan: 'editor' }).then(left)
      expect(pushed()).toEqual([['event', 'begin_checkout', { plan: 'editor' }]])
      await vi.advanceTimersByTimeAsync(LEAVE_WAIT_MS - 1)
      // Told the page is leaving, so the tag sends now, with time left for the request.
      expect(hidden).toHaveBeenCalledOnce()
      expect(left).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      await leaving
      expect(left).toHaveBeenCalledOnce()
    } finally {
      delete window.google_tag_manager
      vi.useRealTimers()
    }
  })

  it('does not wait when the tag is blocked or absent', async () => {
    window.google_tag_manager = {}
    await trackEventBeforeLeaving('begin_checkout', { plan: 'editor' })
    delete window.google_tag_manager
    await trackEventBeforeLeaving('begin_checkout', { plan: 'editor' })
    expect(pushed()).toHaveLength(2)
  })

  it('reports a once-only event a single time per key', () => {
    trackEventOnce('usage_limit_reached', '2026-11-29', { plan: 'free' })
    trackEventOnce('usage_limit_reached', '2026-11-29', { plan: 'free' })
    trackEventOnce('usage_limit_reached', '2026-12-06', { plan: 'free' })
    expect(pushed()).toEqual([
      ['event', 'usage_limit_reached', { plan: 'free' }],
      ['event', 'usage_limit_reached', { plan: 'free' }],
    ])
  })
})
