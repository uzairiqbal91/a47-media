import { describe, expect, it, vi } from 'vitest'
import { BytePlusArkError } from '@/lib/ai/byteplus-openapi'
import {
  billCacheSeconds,
  billPeriods,
  normalizeBillDate,
  parseBalance,
  readByteplusAccountBill,
  sumBillRowsByDay,
} from '@/lib/ops/spend/byteplus-billing'
import { sumDays } from '@/lib/ops/spend/spend-model'

const credentials = { accessKey: 'ak', secretKey: 'sk' }

describe('BytePlus bill parsing', () => {
  it('reads every date format the billing API uses', () => {
    expect(normalizeBillDate('2026/8/14')).toBe('2026-08-14')
    expect(normalizeBillDate('2026-08-14')).toBe('2026-08-14')
    expect(normalizeBillDate('2026-08-14 00:00:00')).toBe('2026-08-14')
    expect(normalizeBillDate('')).toBeNull()
    expect(normalizeBillDate(undefined)).toBeNull()
  })

  it('lists every month a window touches', () => {
    expect(billPeriods(new Date('2026-04-01T00:00:00Z'), new Date('2026-10-14T00:00:00Z'))).toEqual([
      '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10',
    ])
  })

  it('uses the with-tax amount, falls back to payable, and adds products on the same day', () => {
    const byDay = sumBillRowsByDay([
      { ExpenseDate: '2026/10/1', Product: 'ModelArk', PosttaxAmount: '10.79', PayableAmount: '10' },
      { ExpenseDate: '2026/10/1', Product: 'TOS', PayableAmount: '1.50' },
      { ExpenseBeginTime: '2026-10-02 00:00:00', PosttaxAmount: 2 },
      { ExpenseDate: '2026/10/3' },
    ])
    expect(byDay.get('2026-10-01')).toBeCloseTo(12.29, 6)
    expect(byDay.get('2026-10-02')).toBe(2)
    expect(byDay.has('2026-10-03')).toBe(false)
  })

  it('reads the balance and how much of the credit line is used', () => {
    // The shape QueryBalanceAcct returned for Account 1 on 13 Oct 2026.
    const balance = parseBalance({
      AccountID: 3001004363,
      ArrearsBalance: '345.71',
      AvailableBalance: '2654.29',
      CashBalance: '0',
      CreditLimit: '3000',
      Currency: 'USD',
    })
    expect(balance).toEqual({
      accountId: '3001004363',
      availableUsd: 2654.29,
      creditLimitUsd: 3000,
      arrearsUsd: 345.71,
      cashUsd: 0,
      creditUsedUsd: expect.closeTo(345.71, 6),
    })
    expect(parseBalance({ AccountID: 3000830066, AvailableBalance: '0', CreditLimit: '0' })?.creditUsedUsd).toBeNull()
    expect(parseBalance({})).toBeNull()
  })
})

describe('readByteplusAccountBill', () => {
  it('pages through a long month and keeps only days inside the window', async () => {
    const page = (n: number, day: string) =>
      Array.from({ length: n }, () => ({ ExpenseDate: day, PosttaxAmount: '1' }))
    const call = vi.fn(async (action: string, payload: Record<string, unknown>) => {
      if (action === 'QueryBalanceAcct') return { AvailableBalance: '10', CreditLimit: '0' }
      if (payload.BillPeriod === '2026-09') {
        return payload.Offset === 0 ? { List: page(300, '2026/9/30'), Total: 305 } : { List: page(5, '2026/9/30'), Total: 305 }
      }
      return { List: [...page(2, '2026/10/1'), ...page(4, '2026/10/14')], Total: 6 }
    }) as never

    const bill = await readByteplusAccountBill(0, new Date('2026-09-30T00:00:00Z'), new Date('2026-10-14T00:00:00Z'), { call, credentials })

    expect(bill.ok).toBe(true)
    if (!bill.ok) return
    expect(bill.days).toEqual([
      { date: '2026-09-30', usd: 305 },
      { date: '2026-10-01', usd: 2 },
    ])
    expect((call as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter(([action]) => action === 'ListBillDetail')).toHaveLength(3)
  })

  it('matches the 12 Oct audit: Account 1 $4,124.74, Account 2 $149.78 (1 Apr – 11 Oct, tax included)', async () => {
    // Daily rows spread so they sum to the audit, plus spend on 12 Oct that the audit window excludes.
    const months = ['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10']
    const fixture = (target: number) => (period: string) => {
      const share = Math.round((target / months.length) * 100) / 100
      const last = Math.round((target - share * (months.length - 1)) * 100) / 100
      const usd = period === '2026-10' ? last : share
      const [y, m] = period.split('-')
      const rows = [
        { ExpenseDate: `${y}/${Number(m)}/5`, PosttaxAmount: (usd / 2).toFixed(4) },
        { ExpenseDate: `${y}/${Number(m)}/9`, PosttaxAmount: (usd / 2).toFixed(4) },
      ]
      if (period === '2026-10') rows.push({ ExpenseDate: '2026/10/12', PosttaxAmount: '99.00' })
      return rows
    }
    const read = async (target: number) => {
      const rows = fixture(target)
      const call = (async (action: string, payload: Record<string, unknown>) =>
        action === 'QueryBalanceAcct' ? {} : { List: rows(String(payload.BillPeriod)), Total: 3 }) as never
      const bill = await readByteplusAccountBill(0, new Date('2026-04-01T00:00:00Z'), new Date('2026-10-12T00:00:00Z'), { call, credentials })
      if (!bill.ok) throw new Error(bill.error)
      return Math.round(sumDays(bill.days) * 100) / 100
    }
    expect(await read(4124.74)).toBe(4124.74)
    expect(await read(149.78)).toBe(149.78)
  })

  it('reports a missing key instead of guessing', async () => {
    const bill = await readByteplusAccountBill(1, new Date('2026-10-01T00:00:00Z'), new Date('2026-10-02T00:00:00Z'), { credentials: null })
    expect(bill).toEqual({ ok: false, index: 1, error: expect.stringContaining('No billing key') })
  })

  it('turns a refused bill into an error and keeps a balance failure separate', async () => {
    const refused = (async () => { throw new Error('AccessDenied') }) as never
    const failed = await readByteplusAccountBill(0, new Date('2026-10-01T00:00:00Z'), new Date('2026-10-02T00:00:00Z'), { call: refused, credentials })
    expect(failed).toEqual({ ok: false, index: 0, error: 'AccessDenied' })

    const balanceOnly = (async (action: string) => {
      if (action === 'QueryBalanceAcct') throw new Error('balance down')
      return { List: [], Total: 0 }
    }) as never
    const partial = await readByteplusAccountBill(0, new Date('2026-10-01T00:00:00Z'), new Date('2026-10-02T00:00:00Z'), { call: balanceOnly, credentials })
    expect(partial).toMatchObject({ ok: true, balance: null, balanceError: 'balance down' })
  })

  it('asks for one line per day for the whole account, not per product', async () => {
    const call = vi.fn(async (action: string) => (action === 'QueryBalanceAcct' ? {} : { List: [], Total: 0 })) as never
    await readByteplusAccountBill(0, new Date('2026-10-01T00:00:00Z'), new Date('2026-10-02T00:00:00Z'), { call, credentials })
    const bill = (call as unknown as { mock: { calls: [string, Record<string, unknown>][] } }).mock.calls.find(([action]) => action === 'ListBillDetail')
    expect(bill?.[1]).toMatchObject({ GroupTerm: 3, GroupPeriod: 1 })
  })

  it('reads one month at a time', async () => {
    let inFlight = 0
    let most = 0
    const call = (async (action: string) => {
      if (action === 'QueryBalanceAcct') return {}
      inFlight += 1
      most = Math.max(most, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight -= 1
      return { List: [], Total: 0 }
    }) as never
    const bill = await readByteplusAccountBill(0, new Date('2026-04-01T00:00:00Z'), new Date('2026-10-14T00:00:00Z'), { call, credentials })
    expect(bill.ok).toBe(true)
    expect(most).toBe(1)
  })

  it('waits and retries when BytePlus says requests are too fast', async () => {
    const sleep = vi.fn(async () => {})
    let refusals = 2
    const call = (async (action: string) => {
      if (action === 'QueryBalanceAcct') return {}
      if (refusals > 0) {
        refusals -= 1
        throw new BytePlusArkError('AccountFlowLimitExceeded', 'too fast')
      }
      return { List: [{ ExpenseDate: '2026/10/1', PosttaxAmount: '3' }], Total: 1 }
    }) as never
    const bill = await readByteplusAccountBill(0, new Date('2026-10-01T00:00:00Z'), new Date('2026-10-02T00:00:00Z'), { call, credentials, sleep })
    expect(bill).toMatchObject({ ok: true, days: [{ date: '2026-10-01', usd: 3 }] })
    expect(sleep).toHaveBeenCalledTimes(2)
  })

  it('gives up after a few refusals and does not retry other errors', async () => {
    const sleep = vi.fn(async () => {})
    const tooFast = (async (action: string) => {
      if (action === 'QueryBalanceAcct') return {}
      throw new BytePlusArkError('AccountFlowLimitExceeded', 'too fast')
    }) as never
    const limited = await readByteplusAccountBill(0, new Date('2026-10-01T00:00:00Z'), new Date('2026-10-02T00:00:00Z'), { call: tooFast, credentials, sleep })
    expect(limited).toEqual({ ok: false, index: 0, error: 'too fast' })
    expect(sleep).toHaveBeenCalledTimes(2)

    sleep.mockClear()
    const denied = (async () => { throw new BytePlusArkError('AccessDenied', 'denied') }) as never
    await readByteplusAccountBill(0, new Date('2026-10-01T00:00:00Z'), new Date('2026-10-02T00:00:00Z'), { call: denied, credentials, sleep })
    expect(sleep).not.toHaveBeenCalled()
  })
})

describe('billCacheSeconds', () => {
  const now = new Date('2026-10-13T12:00:00Z')

  it('keeps the balance 10 minutes', () => {
    expect(billCacheSeconds('QueryBalanceAcct', {}, now)).toBe(600)
  })

  it('keeps this month and last month an hour, older months a day', () => {
    expect(billCacheSeconds('ListBillDetail', { BillPeriod: '2026-10' }, now)).toBe(3600)
    expect(billCacheSeconds('ListBillDetail', { BillPeriod: '2026-09' }, now)).toBe(3600)
    expect(billCacheSeconds('ListBillDetail', { BillPeriod: '2026-08' }, now)).toBe(86_400)
    expect(billCacheSeconds('ListBillDetail', { BillPeriod: '2025-12' }, new Date('2026-01-05T00:00:00Z'))).toBe(3600)
  })
})
