import { afterEach, describe, expect, it } from 'vitest'
import {
  alarmKey,
  dailyBurnFromTopup,
  evaluatePrepaid,
  formatVideoConcurrency,
  ledgerDailyBurn,
  openRouterDailyBurn,
  probeVendorAuth,
  readApifyWallet,
  readFalWallet,
  readMonidWallet,
  readOpenRouterWallet,
  readTopazWallet,
  readVideoConcurrency,
  recoveredWalletArms,
  walletMentionLine,
  walletRunbook,
  type VideoConcurrencySnapshot,
} from './vendor-wallets'

describe('video concurrency on the credit check', () => {
  it('counts Seedance 2.5 separately from the shared provider caps', async () => {
    const client = {
      from(table: string) {
        let selected = ''
        let head = false
        const builder = {
          select(columns: string, options?: { head?: boolean }) {
            selected = columns
            head = Boolean(options?.head)
            return builder
          },
          eq() { return builder },
          in() { return builder },
          not() { return builder },
          then(resolve: (value: unknown) => void) {
            if (table === 'studio_generations') {
              resolve({ count: 1, error: null })
              return
            }
            if (head) {
              resolve({ count: 2, error: null })
              return
            }
            if (selected === 'provider') {
              resolve({ data: [{ provider: 'byteplus' }, { provider: 'fal' }], error: null })
              return
            }
            if (selected === 'account_index') {
              resolve({ data: [{ account_index: 0 }], error: null })
              return
            }
            resolve({
              data: [
                { provider: 'byteplus', status: 'processing' },
                { provider: 'byteplus', status: 'downloading' },
                { provider: 'fal', status: 'processing' },
              ],
              error: null,
            })
          },
        }
        return builder
      },
    }

    const snapshot = await readVideoConcurrency(client as never)
    expect(snapshot.seedance25).toEqual([
      { provider: 'byteplus', rendering: 1, saving: 1 },
      { provider: 'higgsfield', rendering: 0, saving: 0 },
      { provider: 'fal', rendering: 1, saving: 0 },
    ])
    expect(snapshot.providers.find((slot) => slot.provider === 'higgsfield')).toMatchObject({ active: 3, cap: 20 })
    expect(snapshot.providers.find((slot) => slot.provider === 'byteplus')?.active).toBe(1)
    expect(snapshot.providers.find((slot) => slot.provider === 'fal')?.active).toBe(1)
  })

  it('prints the same numbers next to the wallet reading', () => {
    const snapshot: VideoConcurrencySnapshot = {
      seedance25: [
        { provider: 'byteplus', rendering: 2, saving: 0 },
        { provider: 'higgsfield', rendering: 1, saving: 0 },
        { provider: 'fal', rendering: 0, saving: 0 },
      ],
      providers: [
        { provider: 'byteplus', active: 4, cap: 200 },
        { provider: 'higgsfield', active: 1, cap: 20 },
        { provider: 'fal', active: 0, cap: 20 },
        { provider: 'kling', active: 0, cap: 5 },
        { provider: 'dashscope', active: 0, cap: 200 },
      ],
      byteplusAccounts: [{ index: 0, active: 4, cap: 20 }],
    }
    expect(formatVideoConcurrency(snapshot)).toContain('byteplus 2 rendering, 0 saving')
    expect(formatVideoConcurrency(snapshot)).toContain('higgsfield 1/20')
    expect(formatVideoConcurrency(snapshot)).toContain('account 0 4/20')
  })
})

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

  it('does not extrapolate a same-day top-up into a daily burn', () => {
    const now = new Date('2026-10-08T12:00:00.000Z')
    expect(dailyBurnFromTopup(90, 100, '2026-10-08T10:00:00.000Z', now)).toBeNull()
    expect(evaluatePrepaid({ remaining: 90, lastTopup: 100, dailyBurn: null }).level).toBe('ok')
  })

  it('starts the burn clock once a full day has passed', () => {
    const burn = dailyBurnFromTopup(90, 100, '2026-10-07T12:00:00.000Z', new Date('2026-10-08T12:00:00.000Z'))
    expect(burn).toBeCloseTo(10, 5)
    expect(evaluatePrepaid({ remaining: 90, lastTopup: 100, dailyBurn: burn }).level).toBe('ok')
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

  // ENG-1321 — no hard-coded top-up: spend per day is Fal's own last 7 days.
  const now = new Date('2026-10-16T04:00:00.000Z')
  const billing = { status: 200, json: { credits: { current_balance: 16.34, currency: 'USD' } } }

  it('takes spend per day from Fal usage over 7 days and has no "% of top-up"', async () => {
    process.env.FAL_BILLING_KEY = 'admin-key'
    const urls: string[] = []
    const read = await readFalWallet(async (url) => {
      urls.push(url)
      if (url.includes('/v1/account/billing')) return billing
      return { status: 200, json: { summary: [{ cost_total: 40 }, { cost_total: 5.92 }], has_more: false, next_cursor: null } }
    }, now)
    expect(read).toMatchObject({ ok: true, remaining: 16.34, lastTopup: null })
    expect(read.ok === true && read.dailyBurn).toBeCloseTo(45.92 / 7)
    expect(read.ok === true && read.source).toContain('/v1/models/usage (7 days)')
    const usage = new URL(urls[1]!)
    expect(usage.pathname).toBe('/v1/models/usage')
    expect(usage.searchParams.get('expand')).toBe('summary')
    expect(usage.searchParams.get('start')).toBe('2026-10-09T04:00:00.000Z')
    expect(usage.searchParams.get('end')).toBe(now.toISOString())
  })

  it('follows usage pages until has_more is false', async () => {
    process.env.FAL_BILLING_KEY = 'admin-key'
    const read = await readFalWallet(async (url) => {
      if (url.includes('/v1/account/billing')) return billing
      return url.includes('cursor=')
        ? { status: 200, json: { summary: [{ cost_total: 7 }], has_more: false, next_cursor: null } }
        : { status: 200, json: { summary: [{ cost_total: 7 }], has_more: true, next_cursor: 'Mg==' } }
    }, now)
    expect(read.ok === true && read.dailyBurn).toBe(2)
  })

  it('leaves spend per day empty (for the cost-ledger fallback) when usage cannot be read', async () => {
    process.env.FAL_BILLING_KEY = 'admin-key'
    const read = await readFalWallet(async (url) => (url.includes('/v1/account/billing') ? billing : { status: 403, json: null }), now)
    expect(read).toMatchObject({ ok: true, remaining: 16.34, dailyBurn: null, lastTopup: null })
  })

  it('is critical at 2.5 days left and only warn at 5 days, without a top-up amount', () => {
    expect(evaluatePrepaid({ remaining: 16.34, lastTopup: null, dailyBurn: 6.56 }).level).toBe('critical')
    expect(evaluatePrepaid({ remaining: 32.8, lastTopup: null, dailyBurn: 6.56 }).level).toBe('warn')
    expect(evaluatePrepaid({ remaining: 500, lastTopup: null, dailyBurn: 6.56 }).level).toBe('ok')
  })
})

describe('ledgerDailyBurn (ENG-1321 fallback)', () => {
  it('averages our own recorded costs for the vendor over 7 days', async () => {
    const calls: Array<[string, unknown]> = []
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => { calls.push([column, value]); return query },
      gte: (column: string, value: unknown) => { calls.push([column, value]); return query },
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: [{ cost_usd: '40.5' }, { cost_usd: 23.44 }], error: null }).then(resolve),
    }
    const burn = await ledgerDailyBurn({ from: () => query } as never, 'fal', new Date('2026-10-16T04:00:00.000Z'))
    expect(burn).toBeCloseTo(63.94 / 7)
    expect(calls).toEqual([['provider', 'fal'], ['created_at', '2026-10-09T04:00:00.000Z']])
  })
})

describe('recoveredWalletArms (ENG-1321)', () => {
  it('a reading that worked ends "cannot be read"; the level reached ends the others', () => {
    expect(recoveredWalletArms('ok')).toEqual(['could_not_measure', 'warn', 'critical'])
    expect(recoveredWalletArms('warn')).toEqual(['could_not_measure', 'critical'])
    expect(recoveredWalletArms('critical')).toEqual(['could_not_measure', 'warn'])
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
    expect(alarmKey('monid', 'warn').dedupeKey).toBe('vendor_wallet:monid:warn')
  })
})

describe('walletRunbook', () => {
  it('names who tops up Apify vs Monid', () => {
    const runbook = walletRunbook()
    expect(runbook).toContain('Apify')
    expect(runbook).toContain('console.apify.com')
    expect(runbook).toContain('Monid')
    expect(runbook).toContain('app.monid.ai')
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

describe('readMonidWallet (ENG-1159)', () => {
  const originalKey = process.env.MONID_API_KEY
  const originalBase = process.env.MONID_API_BASE_URL
  const originalTopup = process.env.MONID_LAST_TOPUP_USD
  const originalTopupAt = process.env.MONID_LAST_TOPUP_AT

  afterEach(() => {
    if (originalKey === undefined) delete process.env.MONID_API_KEY
    else process.env.MONID_API_KEY = originalKey
    if (originalBase === undefined) delete process.env.MONID_API_BASE_URL
    else process.env.MONID_API_BASE_URL = originalBase
    if (originalTopup === undefined) delete process.env.MONID_LAST_TOPUP_USD
    else process.env.MONID_LAST_TOPUP_USD = originalTopup
    if (originalTopupAt === undefined) delete process.env.MONID_LAST_TOPUP_AT
    else process.env.MONID_LAST_TOPUP_AT = originalTopupAt
  })

  const provenBalance = {
    balance: { value: 2.85, currency: 'USD' },
    held: { value: 0.10, currency: 'USD' },
  }

  it('reads balance.value from the proven 200 (held is extra, not remaining)', async () => {
    process.env.MONID_API_KEY = 'monid-key'
    delete process.env.MONID_LAST_TOPUP_USD
    delete process.env.MONID_LAST_TOPUP_AT
    const read = await readMonidWallet(async (url, headers) => {
      expect(headers.Authorization).toBe('Bearer monid-key')
      if (url.endsWith('/v1/wallet/balance')) {
        expect(url).toBe('https://api.monid.ai/v1/wallet/balance')
        return { status: 200, json: provenBalance }
      }
      return { status: 404, json: { code: 404, message: 'Not found' } }
    })
    expect(read).toMatchObject({ ok: true, provider: 'monid', remaining: 2.85, lastTopup: null, dailyBurn: null })
    expect(evaluatePrepaid({ remaining: 2.85, lastTopup: null, dailyBurn: null }).level).toBe('ok')
  })

  it('reads a string balance.value and scores remaining against the last Stripe top-up', async () => {
    process.env.MONID_API_KEY = 'monid-key'
    delete process.env.MONID_LAST_TOPUP_USD
    delete process.env.MONID_LAST_TOPUP_AT
    const read = await readMonidWallet(async (url, headers) => {
      expect(headers.Authorization).toBe('Bearer monid-key')
      expect(headers['X-Monid-Client']).toBe('a47-newsroom')
      if (url.endsWith('/v1/wallet/balance')) {
        expect(url).toBe('https://api.monid.ai/v1/wallet/balance')
        return { status: 200, json: { balance: { value: '2', currency: 'USD' }, held: { value: '0.10', currency: 'USD' } } }
      }
      expect(url).toBe('https://api.monid.ai/v1/wallet/activities?limit=25')
      return {
        status: 200,
        json: {
          items: [{ id: 'act_1', type: 'Top-Up', amount: 10, currency: 'USD', createdAt: '2026-08-29T00:00:00.000Z' }],
          cursor: null,
        },
      }
    }, new Date('2026-10-08T00:00:00.000Z'))
    expect(read).toMatchObject({ ok: true, provider: 'monid', remaining: 2, lastTopup: 10 })
    expect((read as { dailyBurn: number }).dailyBurn).toBeCloseTo(0.2, 2)
    const ok = read as { remaining: number; lastTopup: number; dailyBurn: number }
    expect(evaluatePrepaid(ok).level).toBe('warn')
  })

  it('unwraps a data envelope so balance.value still reads', async () => {
    process.env.MONID_API_KEY = 'monid-key'
    delete process.env.MONID_LAST_TOPUP_USD
    delete process.env.MONID_LAST_TOPUP_AT
    const read = await readMonidWallet(async (url) => {
      if (url.includes('/balance')) return { status: 200, json: { data: provenBalance } }
      return { status: 200, json: { items: [] } }
    })
    expect(read).toMatchObject({ ok: true, provider: 'monid', remaining: 2.85 })
  })

  it('reads amount.value on a top-up activity without treating a burn as last top-up', async () => {
    process.env.MONID_API_KEY = 'monid-key'
    delete process.env.MONID_LAST_TOPUP_USD
    delete process.env.MONID_LAST_TOPUP_AT
    const read = await readMonidWallet(async (url) => {
      if (url.includes('/balance')) return { status: 200, json: provenBalance }
      return {
        status: 200,
        json: {
          items: [
            { type: 'run_charge', amount: { value: 0.05, currency: 'USD' }, createdAt: '2026-10-07T00:00:00.000Z' },
            { type: 'top_up', amount: { value: 10, currency: 'USD' }, createdAt: '2026-08-29T00:00:00.000Z' },
          ],
        },
      }
    }, new Date('2026-10-08T00:00:00.000Z'))
    expect(read).toMatchObject({ ok: true, remaining: 2.85, lastTopup: 10 })
  })

  it('a same-day top-up with a small spend stays healthy on percent, not a false critical', async () => {
    process.env.MONID_API_KEY = 'monid-key'
    delete process.env.MONID_LAST_TOPUP_USD
    delete process.env.MONID_LAST_TOPUP_AT
    const read = await readMonidWallet(async (url) => {
      if (url.includes('/balance')) return { status: 200, json: { balance: { value: 90, currency: 'USD' } } }
      return {
        status: 200,
        json: { items: [{ type: 'Top-Up', amount: 100, currency: 'USD', createdAt: '2026-10-08T10:00:00.000Z' }] },
      }
    }, new Date('2026-10-08T12:00:00.000Z'))
    expect(read).toMatchObject({ ok: true, remaining: 90, lastTopup: 100, dailyBurn: null })
    if (!read.ok) return
    expect(evaluatePrepaid({ remaining: read.remaining, lastTopup: read.lastTopup, dailyBurn: read.dailyBurn }).level).toBe('ok')
  })

  it('a 402 on balance is remaining 0 (critical), never a healthy skip', async () => {
    process.env.MONID_API_KEY = 'monid-key'
    const read = await readMonidWallet(async (url) => {
      if (url.includes('/balance')) return { status: 402, json: { code: 402, message: 'Payment required' } }
      return { status: 200, json: { items: [] } }
    })
    expect(read).toMatchObject({ ok: true, provider: 'monid', remaining: 0 })
    expect(evaluatePrepaid({ remaining: 0, lastTopup: null, dailyBurn: null }).level).toBe('critical')
  })

  it('a missing or rejected key is reported, never read as plenty', async () => {
    delete process.env.MONID_API_KEY
    expect(await readMonidWallet(async () => ({ status: 200, json: {} }))).toMatchObject({ ok: false, reason: 'missing_key' })
    process.env.MONID_API_KEY = 'bad'
    expect(await readMonidWallet(async () => ({ status: 401, json: {} }))).toMatchObject({ ok: false, reason: 'forbidden' })
    expect(await readMonidWallet(async (url) => {
      if (url.includes('/balance')) return { status: 200, json: { balance: {} } }
      return { status: 200, json: { items: [] } }
    })).toMatchObject({ ok: false, reason: 'parse' })
  })
})

describe('readTopazWallet (ENG-1250)', () => {
  const original = process.env.TOPAZ_API_KEY
  afterEach(() => {
    if (original === undefined) delete process.env.TOPAZ_API_KEY
    else process.env.TOPAZ_API_KEY = original
  })

  it('reads credits as USD at $0.10 and burns from the 30-day usage', async () => {
    process.env.TOPAZ_API_KEY = 'topaz-key'
    const seen: string[] = []
    const read = await readTopazWallet(async (url, headers) => {
      seen.push(url)
      expect(headers['X-API-Key']).toBe('topaz-key')
      if (url.endsWith('/credits/balance')) return { status: 200, json: { available_credits: 420, reserved_credits: 0, total_credits: 420 } }
      return { status: 200, json: { total_credits: 60 } }
    })
    expect(read).toMatchObject({ ok: true, provider: 'topaz', lastTopup: 50 })
    if (!read.ok) throw new Error('expected ok')
    expect(read.remaining).toBeCloseTo(42)
    expect(read.dailyBurn).toBeCloseTo(0.2)
    expect(seen[1]).toContain('/credit-usage?period=30d')
  })

  it('reports a missing or rejected key', async () => {
    delete process.env.TOPAZ_API_KEY
    await expect(readTopazWallet(async () => ({ status: 200, json: {} }))).resolves.toMatchObject({ ok: false, reason: 'missing_key' })
    process.env.TOPAZ_API_KEY = 'bad'
    await expect(readTopazWallet(async () => ({ status: 401, json: null }))).resolves.toMatchObject({ ok: false, reason: 'forbidden' })
  })
})
