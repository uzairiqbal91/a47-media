import { afterEach, describe, expect, it } from 'vitest'
import {
  alarmKey,
  dailyBurnFromTopup,
  evaluatePrepaid,
  openRouterDailyBurn,
  probeVendorAuth,
  readApifyWallet,
  readFalWallet,
  readOpenRouterWallet,
  walletMentionLine,
} from './vendor-wallets'

describe('evaluatePrepaid', () => {
  it('warns at 20% of last top-up before days-of-burn', () => {
    const result = evaluatePrepaid({ remaining: 40, lastTopup: 200, dailyBurn: 0.24 })
    expect(result.level).toBe('warn')
  })

  it('goes critical at 10% of last top-up', () => {
    expect(evaluatePrepaid({ remaining: 20, lastTopup: 200, dailyBurn: 0.24 }).level).toBe('critical')
  })

  it('goes critical when remaining is zero even if last top-up is unknown', () => {
    expect(evaluatePrepaid({ remaining: 0, lastTopup: null, dailyBurn: null }).level).toBe('critical')
  })

  it('warns on 7 days of burn when % of last top-up is healthy', () => {
    const result = evaluatePrepaid({ remaining: 180, lastTopup: 200, dailyBurn: 30 })
    expect(result.level).toBe('warn')
    expect(result.daysLeft).toBe(6)
  })

  it('skips the % arm when last top-up is unknown and stays ok with low burn', () => {
    expect(evaluatePrepaid({ remaining: 3006, lastTopup: null, dailyBurn: 12.47 }).level).toBe('ok')
  })

  it('does not treat a Fal 403 as remaining zero — that is a read failure, not this function', () => {
    expect(evaluatePrepaid({ remaining: 195.04, lastTopup: 200, dailyBurn: 1 }).level).toBe('ok')
  })
})

describe('dailyBurnFromTopup', () => {
  it('divides spend since the top-up date by elapsed days', () => {
    const burn = dailyBurnFromTopup(195.04, 200, '2026-09-16T00:00:00.000Z', new Date('2026-09-21T00:00:00.000Z'))
    expect(burn).toBeCloseTo(0.992, 2)
  })
})

describe('openRouterDailyBurn', () => {
  const morning = new Date('2026-09-27T04:00:00.000Z')

  it('ignores a zero monthly total and the partial first UTC day', () => {
    expect(openRouterDailyBurn(0, morning)).toBeNull()
    expect(openRouterDailyBurn(270, new Date('2026-09-01T04:00:00.000Z'))).toBeNull()
  })

  it('divides month spend by the UTC day from day 2', () => {
    expect(openRouterDailyBurn(270, morning)).toBeCloseTo(10, 5)
  })
})

describe('readFalWallet', () => {
  const originalBilling = process.env.FAL_BILLING_KEY
  const originalKey = process.env.FAL_KEY

  afterEach(() => {
    if (originalBilling === undefined) delete process.env.FAL_BILLING_KEY
    else process.env.FAL_BILLING_KEY = originalBilling
    if (originalKey === undefined) delete process.env.FAL_KEY
    else process.env.FAL_KEY = originalKey
  })

  it('maps 403 to forbidden instead of remaining 0', async () => {
    process.env.FAL_KEY = 'test-key'
    delete process.env.FAL_BILLING_KEY
    const read = await readFalWallet(async () => ({
      status: 403,
      json: { error: { message: 'This API key is not permitted to perform this action.' } },
    }))
    expect(read.ok).toBe(false)
    expect(read.ok === false && read.reason).toBe('forbidden')
  })

  it('reads credits.current_balance on 200', async () => {
    process.env.FAL_BILLING_KEY = 'admin-key'
    const read = await readFalWallet(async () => ({
      status: 200,
      json: { username: 'a47-media', credits: { current_balance: 195.04, currency: 'USD' } },
    }))
    expect(read.ok).toBe(true)
    expect(read.ok === true && read.remaining).toBe(195.04)
  })
})

describe('readOpenRouterWallet', () => {
  const originalInference = process.env.OPENROUTER_API_KEY
  const originalManagement = process.env.OPENROUTER_MANAGEMENT_KEY
  const morning = new Date('2026-09-27T04:00:00.000Z')

  afterEach(() => {
    if (originalInference === undefined) delete process.env.OPENROUTER_API_KEY
    else process.env.OPENROUTER_API_KEY = originalInference
    if (originalManagement === undefined) delete process.env.OPENROUTER_MANAGEMENT_KEY
    else process.env.OPENROUTER_MANAGEMENT_KEY = originalManagement
  })

  it('subtracts total_usage from total_credits and burns the month, not today', async () => {
    process.env.OPENROUTER_MANAGEMENT_KEY = 'management-key'
    process.env.OPENROUTER_API_KEY = 'inference-key'
    const read = await readOpenRouterWallet(async (url, headers) => {
      if (url.endsWith('/credits')) {
        expect(headers.Authorization).toBe('Bearer management-key')
        return { status: 200, json: { data: { total_credits: 50, total_usage: 0 } } }
      }
      expect(headers.Authorization).toBe('Bearer inference-key')
      return { status: 200, json: { data: { usage_daily: 2, usage_monthly: 270 } } }
    }, morning)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.remaining).toBe(50)
    expect(read.dailyBurn).toBeCloseTo(10, 5)
    expect(evaluatePrepaid({ remaining: read.remaining, lastTopup: read.lastTopup, dailyBurn: read.dailyBurn }).level).toBe('warn')
    expect(read.lastTopup).toBeNull()
  })

  it('still warns when usage_daily is zero but the month has spend', async () => {
    process.env.OPENROUTER_MANAGEMENT_KEY = 'management-key'
    process.env.OPENROUTER_API_KEY = 'inference-key'
    const read = await readOpenRouterWallet(async (url) => {
      if (url.endsWith('/credits')) {
        return { status: 200, json: { data: { total_credits: 50, total_usage: 0 } } }
      }
      return { status: 200, json: { data: { usage_daily: 0, usage_monthly: 270 } } }
    }, morning)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.dailyBurn).toBeCloseTo(10, 5)
    expect(evaluatePrepaid({ remaining: 50, lastTopup: null, dailyBurn: read.dailyBurn }).level).toBe('warn')
  })

  it('refuses /credits on the inference key and does not score a balance', async () => {
    process.env.OPENROUTER_MANAGEMENT_KEY = 'management-key'
    process.env.OPENROUTER_API_KEY = 'inference-key'
    let keyCalled = false
    const read = await readOpenRouterWallet(async (url, headers) => {
      if (url.endsWith('/credits')) {
        expect(headers.Authorization).toBe('Bearer management-key')
        expect(headers.Authorization).not.toBe('Bearer inference-key')
        return { status: 403, json: { error: 'Only management keys can perform this operation' } }
      }
      keyCalled = true
      return { status: 200, json: { data: { usage_monthly: 270 } } }
    }, morning)
    expect(read.ok).toBe(false)
    if (read.ok) return
    expect(read.reason).toBe('forbidden')
    expect(read.detail).toContain('OPENROUTER_MANAGEMENT_KEY')
    expect(keyCalled).toBe(false)
  })
})

describe('probeVendorAuth', () => {
  const original = process.env.FAL_KEY
  afterEach(() => {
    if (original === undefined) delete process.env.FAL_KEY
    else process.env.FAL_KEY = original
  })

  it('skips a thrown probe instead of calling the key dead', async () => {
    process.env.FAL_KEY = 'fal-key'
    const probes = await probeVendorAuth(async () => {
      throw new Error('https://api.fal.ai/v1/models timed out')
    })
    const fal = probes.find((probe) => probe.provider === 'fal')
    expect(fal).toEqual({ provider: 'fal', status: 'skipped', detail: 'probe unreachable' })
    expect(JSON.stringify(probes)).not.toContain('api.fal.ai')
  })
})

describe('walletMentionLine', () => {
  it('embeds Ken, Andre, and Haris Linear user ids', () => {
    const line = walletMentionLine()
    expect(line).toContain('8d6050fd-d50c-4c4f-a312-4395c438ea39')
    expect(line).toContain('89505921-38f6-4bf3-a6ed-5cf6b02387e4')
    expect(line).toContain('55aada3c-ca83-44de-9730-01fd3af924a4')
  })
})

describe('alarmKey', () => {
  it('uses static keys so a daily cron cannot mint a new ticket every morning', () => {
    expect(alarmKey('fal', 'warn').dedupeKey).toBe('vendor_wallet:fal:warn')
  })
})

describe('readApifyWallet (ENG-1148)', () => {
  const original = process.env.APIFY_TOKEN
  afterEach(() => {
    if (original === undefined) delete process.env.APIFY_TOKEN
    else process.env.APIFY_TOKEN = original
  })

  it('reads the cap and this month\'s use; remaining is measured against the cap', async () => {
    process.env.APIFY_TOKEN = 'apify-token'
    const read = await readApifyWallet(async (url, headers) => {
      expect(url).toBe('https://api.apify.com/v2/users/me/limits')
      expect(headers.Authorization).toBe('Bearer apify-token')
      return { status: 200, json: { data: { limits: { maxMonthlyUsageUsd: 29 }, current: { monthlyUsageUsd: 27.5 }, monthlyUsageCycle: { startAt: '2026-09-27T00:00:00.000Z' } } } }
    }, new Date('2026-10-07T00:00:00.000Z'))
    expect(read).toMatchObject({ ok: true, provider: 'apify', remaining: 1.5, lastTopup: 29 })
    expect((read as { dailyBurn: number }).dailyBurn).toBeCloseTo(2.75, 2)
    const ok = read as { remaining: number; lastTopup: number; dailyBurn: number }
    expect(evaluatePrepaid(ok).level).toBe('critical')
  })

  it('a missing token or a rejected one is reported, never read as plenty', async () => {
    delete process.env.APIFY_TOKEN
    const savedLegacy = process.env.APIFY_API_KEY
    delete process.env.APIFY_API_KEY
    expect(await readApifyWallet(async () => ({ status: 200, json: {} }))).toMatchObject({ ok: false, reason: 'missing_key' })
    if (savedLegacy !== undefined) process.env.APIFY_API_KEY = savedLegacy
    process.env.APIFY_TOKEN = 'bad'
    expect(await readApifyWallet(async () => ({ status: 401, json: {} }))).toMatchObject({ ok: false, reason: 'forbidden' })
    expect(await readApifyWallet(async () => ({ status: 200, json: { data: {} } }))).toMatchObject({ ok: false, reason: 'parse' })
  })
})
