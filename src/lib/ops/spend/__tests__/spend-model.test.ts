import { describe, expect, it } from 'vitest'
import {
  UNMATCHED_KEY,
  allocate,
  buildChartRows,
  buildPersonTable,
  dailyFromRecords,
  evaluateSpendAlerts,
  overlayDays,
  parseLimitInput,
  resolveSpendWindow,
  type UserSpendRecord,
  type VendorSeries,
} from '@/lib/ops/spend/spend-model'

const NOW = new Date('2026-10-13T08:00:00Z')

function record(partial: Partial<UserSpendRecord>): UserSpendRecord {
  return {
    provider: 'byteplus',
    userId: 'u-1',
    email: 'one@a47.ae',
    day: '2026-10-10',
    accountIndex: null,
    recordedUsd: 0,
    videoSeconds: 0,
    ...partial,
  }
}

describe('resolveSpendWindow', () => {
  it('defaults to since 1 April this year', () => {
    expect(resolveSpendWindow({}, NOW)).toEqual({ key: 'since-april', fromDay: '2026-04-01', toDay: '2026-10-13' })
  })

  it('reads the preset ranges', () => {
    expect(resolveSpendWindow({ range: 'month' }, NOW)).toEqual({ key: 'month', fromDay: '2026-10-01', toDay: '2026-10-13' })
    expect(resolveSpendWindow({ range: '30d' }, NOW)).toEqual({ key: '30d', fromDay: '2026-09-14', toDay: '2026-10-13' })
  })

  it('takes an exact window (the audit) and refuses bad dates', () => {
    expect(resolveSpendWindow({ from: '2026-04-01', to: '2026-10-11' }, NOW)).toEqual({ key: 'custom', fromDay: '2026-04-01', toDay: '2026-10-11' })
    expect(resolveSpendWindow({ from: '2026-10-11', to: '2026-04-01' }, NOW).key).toBe('since-april')
    expect(resolveSpendWindow({ from: '2026-02-30', to: '2026-03-01' }, NOW).key).toBe('since-april')
    expect(resolveSpendWindow({ from: '2026-10-01', to: '2027-01-01' }, NOW).toDay).toBe('2026-10-13')
  })
})

describe('allocate', () => {
  it('spreads a bill by weight and adds back up to the bill', () => {
    const shares = allocate(100, new Map([['a', 3], ['b', 1], ['c', 0]]))
    expect(shares.get('a')).toBe(75)
    expect(shares.get('b')).toBe(25)
    expect(shares.has('c')).toBe(false)
  })

  it('gives nothing when nobody has a weight', () => {
    expect(allocate(100, new Map([['a', 0]])).size).toBe(0)
  })
})

describe('buildPersonTable', () => {
  const byteplusBill: VendorSeries = { vendor: 'byteplus', source: 'vendor_bill', days: [{ date: '2026-10-10', usd: 130 }], error: null }

  it('splits each BytePlus account bill by seconds of video on that account', () => {
    const people = buildPersonTable({
      records: [
        record({ userId: 'fahad', email: 'fahad@a47.ae', accountIndex: 0, videoSeconds: 30 }),
        record({ userId: 'ken', email: 'ken@a47.ae', accountIndex: 0, videoSeconds: 10 }),
        record({ userId: 'ken', email: 'ken@a47.ae', accountIndex: 1, videoSeconds: 5 }),
      ],
      series: [byteplusBill],
      byteplusAccounts: [{ index: 0, totalUsd: 100 }, { index: 1, totalUsd: 30 }],
    })
    expect(people.map((row) => [row.email, row.byVendor.byteplus])).toEqual([
      ['fahad@a47.ae', 75],
      ['ken@a47.ae', 55],
    ])
  })

  it('puts a bill no video explains on the "not matched" row so the column still adds up', () => {
    const people = buildPersonTable({
      records: [record({ userId: 'ken', accountIndex: 0, videoSeconds: 10 })],
      series: [byteplusBill],
      byteplusAccounts: [{ index: 0, totalUsd: 100 }, { index: 1, totalUsd: 30 }],
    })
    expect(people.find((row) => row.key === UNMATCHED_KEY)?.byVendor.byteplus).toBe(30)
    expect(people.reduce((sum, row) => sum + row.byVendor.byteplus, 0)).toBe(130)
  })

  it('spreads OpenRouter\'s own bill by each person\'s recorded cost', () => {
    const people = buildPersonTable({
      records: [
        record({ provider: 'openrouter', userId: 'a', recordedUsd: 1 }),
        record({ provider: 'openrouter', userId: 'b', recordedUsd: 3 }),
      ],
      series: [{ vendor: 'openrouter', source: 'vendor_bill', days: [{ date: '2026-10-10', usd: 40 }], error: null }],
      byteplusAccounts: [],
    })
    expect(Object.fromEntries(people.map((row) => [row.key, row.byVendor.openrouter]))).toEqual({ a: 10, b: 30 })
  })

  it('shows our records as they are for vendors with no billing API, mapping google to Gemini', () => {
    const people = buildPersonTable({
      records: [
        record({ provider: 'google', userId: 'a', recordedUsd: 2.5 }),
        record({ provider: 'fal', userId: null, email: null, recordedUsd: 1 }),
        record({ provider: 'tavily', userId: 'a', recordedUsd: 9 }),
      ],
      series: [
        { vendor: 'gemini', source: 'our_records', days: [], error: null },
        { vendor: 'fal', source: 'our_records', days: [], error: null },
      ],
      byteplusAccounts: [],
    })
    expect(people.find((row) => row.key === 'a')).toMatchObject({ totalUsd: 2.5, byVendor: { gemini: 2.5 } })
    expect(people.find((row) => row.key === UNMATCHED_KEY)?.byVendor.fal).toBe(1)
  })
})

describe('daily series', () => {
  it('fills every day of the window, with 0 for quiet days', () => {
    const rows = buildChartRows(
      [{ vendor: 'byteplus', source: 'vendor_bill', days: [{ date: '2026-10-02', usd: 12.345 }], error: null }],
      '2026-10-01',
      '2026-10-03',
    )
    expect(rows).toEqual([
      { date: '2026-10-01', byteplus: 0, openrouter: 0, fal: 0, gemini: 0, dashscope: 0 },
      { date: '2026-10-02', byteplus: 12.35, openrouter: 0, fal: 0, gemini: 0, dashscope: 0 },
      { date: '2026-10-03', byteplus: 0, openrouter: 0, fal: 0, gemini: 0, dashscope: 0 },
    ])
  })

  it('lets the vendor\'s days win and keeps our records for days the vendor does not cover yet', () => {
    const records = dailyFromRecords(
      [
        record({ provider: 'openrouter', day: '2026-09-01', recordedUsd: 1 }),
        record({ provider: 'openrouter', day: '2026-10-12', recordedUsd: 2 }),
        record({ provider: 'openrouter', day: '2026-10-13', recordedUsd: 4 }),
      ],
      'openrouter',
    )
    expect(overlayDays([{ date: '2026-10-12', usd: 2.5 }], records)).toEqual([
      { date: '2026-09-01', usd: 1 },
      { date: '2026-10-12', usd: 2.5 },
      { date: '2026-10-13', usd: 4 },
    ])
  })
})

describe('evaluateSpendAlerts', () => {
  const series: VendorSeries[] = [
    {
      vendor: 'byteplus',
      source: 'vendor_bill',
      days: [
        { date: '2026-09-30', usd: 500 },
        { date: '2026-10-11', usd: 40 },
        { date: '2026-10-12', usd: 60 },
      ],
      error: null,
    },
  ]

  it('fires when a low daily limit is set (the "test alert")', () => {
    const alerts = evaluateSpendAlerts({ series, limits: [{ vendor: 'byteplus', dailyUsd: 1, monthlyUsd: null }], unpaid: [], today: '2026-10-13' })
    expect(alerts).toEqual([
      { vendor: 'byteplus', kind: 'daily', level: 'critical', message: 'BytePlus spent $60.00 on 12 Oct, over your daily limit of $1.00.' },
    ])
  })

  it('counts only this month for the monthly limit, and warns at 80%', () => {
    const over = evaluateSpendAlerts({ series, limits: [{ vendor: 'byteplus', dailyUsd: null, monthlyUsd: 99 }], unpaid: [], today: '2026-10-13' })
    expect(over).toEqual([expect.objectContaining({ kind: 'monthly', level: 'critical', message: expect.stringContaining('$100.00 this month') })])
    const near = evaluateSpendAlerts({ series, limits: [{ vendor: 'byteplus', dailyUsd: null, monthlyUsd: 120 }], unpaid: [], today: '2026-10-13' })
    expect(near).toEqual([expect.objectContaining({ kind: 'monthly', level: 'warn', message: expect.stringContaining('83%') })])
  })

  it('stays quiet under the limits and with no limits set', () => {
    expect(evaluateSpendAlerts({ series, limits: [{ vendor: 'byteplus', dailyUsd: 100, monthlyUsd: 1000 }], unpaid: [], today: '2026-10-13' })).toEqual([])
    expect(evaluateSpendAlerts({ series, limits: [], unpaid: [], today: '2026-10-13' })).toEqual([])
  })

  it('flags an unpaid BytePlus bill', () => {
    const alerts = evaluateSpendAlerts({
      series,
      limits: [],
      unpaid: [{ vendor: 'byteplus', account: 'Account 1', usd: 345.71 }, { vendor: 'byteplus', account: 'Account 2', usd: 0 }],
      today: '2026-10-13',
    })
    expect(alerts).toEqual([{ vendor: 'byteplus', kind: 'unpaid', level: 'critical', message: 'BytePlus Account 1 has $345.71 unpaid.' }])
  })
})

describe('parseLimitInput', () => {
  it('accepts blank as "no limit" and a typed amount with $ or commas', () => {
    expect(parseLimitInput('')).toEqual({ ok: true, value: null })
    expect(parseLimitInput(null)).toEqual({ ok: true, value: null })
    expect(parseLimitInput('$1,500')).toEqual({ ok: true, value: 1500 })
    expect(parseLimitInput('0.5')).toEqual({ ok: true, value: 0.5 })
  })

  it('refuses anything that is not an amount', () => {
    expect(parseLimitInput('-1')).toEqual({ ok: false })
    expect(parseLimitInput('abc')).toEqual({ ok: false })
  })
})
