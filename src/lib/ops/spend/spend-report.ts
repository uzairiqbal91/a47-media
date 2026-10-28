import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import { unstable_cache } from 'next/cache'

import {
  readApifyWallet,
  readFalWallet,
  readMonidWallet,
  readOpenRouterWallet,
  readTopazWallet,
  type WalletProvider,
  type WalletRead,
} from '@/lib/ops/vendor-wallets'
import { callArk, type ArkCredentials } from '@/lib/ai/byteplus-openapi'
import {
  BYTEPLUS_BILLING_ENDPOINT,
  billCacheSeconds,
  readByteplusAccountBill,
  type BillingCall,
  type ByteplusBalance,
} from '@/lib/ops/spend/byteplus-billing'
import { readOpenRouterActivity } from '@/lib/ops/spend/openrouter-activity'
import {
  SPEND_VENDORS,
  addDays,
  addSeries,
  buildChartRows,
  buildPersonTable,
  dailyFromRecords,
  evaluateSpendAlerts,
  inWindow,
  overlayDays,
  sumDays,
  utcDay,
  type ChartRow,
  type PersonSpend,
  type SpendAlert,
  type SpendLimit,
  type SpendSource,
  type SpendVendor,
  type SpendWindow,
  type UserSpendRecord,
  type VendorSeries,
} from '@/lib/ops/spend/spend-model'

/**
 * ENG-1242 — everything `/mission-control/spend` shows, read live on each visit. Call it only after
 * `isOwner()`: it uses the service role and the vendors' billing keys.
 *
 * Every source is read independently, so one vendor failing shows as that vendor's error and never
 * blanks the page. The read always covers the whole current month too, so the monthly alerts are
 * right whatever window is on screen.
 */

export const BYTEPLUS_BILLING_ACCOUNTS = [
  { index: 0, label: 'Account 1', accountId: '3001004363' },
  { index: 1, label: 'Account 2', accountId: '3000830066' },
] as const

export interface VendorSummary {
  vendor: SpendVendor
  label: string
  source: SpendSource
  totalUsd: number
  error: string | null
}

export interface ByteplusAccountSummary {
  label: string
  accountId: string
  totalUsd: number | null
  balance: ByteplusBalance | null
  error: string | null
}

export interface SpendReport {
  window: SpendWindow
  generatedAt: string
  vendors: VendorSummary[]
  chart: ChartRow[]
  people: PersonSpend[]
  peopleError: string | null
  alerts: SpendAlert[]
  byteplusAccounts: ByteplusAccountSummary[]
  wallets: Record<'fal' | 'openrouter' | 'apify' | 'monid' | 'topaz', WalletRead>
  limits: SpendLimit[]
}

/**
 * BytePlus billing calls through Next's data cache, keyed by account, action and request, so page
 * loads within `billCacheSeconds` reuse the answer instead of spending the account's rate limit.
 * Failures are not cached.
 */
function cachedBillingCall(accountId: string, now: Date): BillingCall {
  return <T,>(action: string, payload: Record<string, unknown>, credentials: ArkCredentials) => {
    const body = JSON.stringify(payload)
    const read = unstable_cache(
      () => callArk<T>(action, payload, credentials, BYTEPLUS_BILLING_ENDPOINT),
      ['byteplus-billing', accountId, action, body],
      { revalidate: billCacheSeconds(action, payload, now) },
    )
    return read()
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** A wallet read that throws becomes that vendor's "couldn't read", never a failed page. */
function readWallet(provider: WalletProvider, read: () => Promise<WalletRead>): Promise<WalletRead> {
  return read().catch((error: unknown): WalletRead => ({ ok: false, provider, reason: 'http', detail: message(error) }))
}

function toNumber(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

async function readRecords(service: SupabaseClient, fromDay: string, untilDay: string): Promise<UserSpendRecord[]> {
  const { data, error } = await service.rpc('owner_spend_by_user', {
    p_since: `${fromDay}T00:00:00Z`,
    p_until: `${untilDay}T00:00:00Z`,
  })
  if (error) throw new Error(`spend records read failed: ${error.message}`)
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    provider: String(row.vendor ?? ''),
    userId: typeof row.user_id === 'string' ? row.user_id : null,
    email: typeof row.email === 'string' ? row.email : null,
    day: String(row.day ?? '').slice(0, 10),
    accountIndex: typeof row.account_index === 'number' ? row.account_index : null,
    recordedUsd: toNumber(row.recorded_usd),
    videoSeconds: toNumber(row.video_seconds),
  }))
}

export async function loadSpendLimits(service: SupabaseClient): Promise<SpendLimit[]> {
  const { data, error } = await service.from('owner_spend_limits').select('vendor, daily_usd, monthly_usd')
  if (error) throw new Error(`spend limits read failed: ${error.message}`)
  const known = new Set<string>(SPEND_VENDORS.map(({ key }) => key))
  return ((data ?? []) as Array<{ vendor: string; daily_usd: unknown; monthly_usd: unknown }>)
    .filter((row) => known.has(row.vendor))
    .map((row) => ({
      vendor: row.vendor as SpendVendor,
      dailyUsd: row.daily_usd == null ? null : toNumber(row.daily_usd),
      monthlyUsd: row.monthly_usd == null ? null : toNumber(row.monthly_usd),
    }))
}

export async function loadSpendReport(service: SupabaseClient, window: SpendWindow, now: Date = new Date()): Promise<SpendReport> {
  const today = utcDay(now)
  const monthStart = `${today.slice(0, 7)}-01`
  const yesterday = addDays(today, -1)
  const readFrom = [window.fromDay, monthStart, yesterday].sort()[0]!
  const readUntil = addDays(today, 1)
  const since = new Date(`${readFrom}T00:00:00Z`)
  const until = new Date(`${readUntil}T00:00:00Z`)

  const [bills, activity, records, limits, fal, openrouter, apify, monid, topaz] = await Promise.all([
    Promise.all(
      BYTEPLUS_BILLING_ACCOUNTS.map((account) =>
        readByteplusAccountBill(account.index, since, until, { call: cachedBillingCall(account.accountId, now) }),
      ),
    ),
    readOpenRouterActivity(),
    readRecords(service, readFrom, readUntil).then(
      (rows) => ({ rows, error: null as string | null }),
      (error: unknown) => ({ rows: [] as UserSpendRecord[], error: message(error) }),
    ),
    loadSpendLimits(service).catch((error: unknown) => {
      console.error('[spend] limits read failed:', error)
      return [] as SpendLimit[]
    }),
    readWallet('fal', () => readFalWallet()),
    readWallet('openrouter', () => readOpenRouterWallet()),
    readWallet('apify', () => readApifyWallet()),
    readWallet('monid', () => readMonidWallet()),
    readWallet('topaz', () => readTopazWallet()),
  ])

  const billErrors = bills.flatMap((bill, i) => (bill.ok ? [] : [`${BYTEPLUS_BILLING_ACCOUNTS[i]!.label}: ${bill.error}`]))
  const series: VendorSeries[] = SPEND_VENDORS.map(({ key }) => {
    if (key === 'byteplus') {
      return {
        vendor: key,
        source: 'vendor_bill',
        days: addSeries(...bills.map((bill) => (bill.ok ? bill.days : []))),
        error: billErrors.length > 0 ? billErrors.join('; ') : null,
      }
    }
    const recorded = dailyFromRecords(records.rows, key)
    if (key === 'openrouter' && activity?.ok) {
      return { vendor: key, source: 'vendor_bill', days: overlayDays(activity.days, recorded), error: null }
    }
    return {
      vendor: key,
      source: 'our_records',
      days: recorded,
      error: records.error ?? (key === 'openrouter' && activity && !activity.ok ? activity.error : null),
    }
  })

  const shown = series.map((entry) => ({ ...entry, days: inWindow(entry.days, window.fromDay, window.toDay) }))
  const shownRecords = records.rows.filter((row) => row.day >= window.fromDay && row.day <= window.toDay)
  const accountTotals = bills.map((bill, i) => ({
    index: BYTEPLUS_BILLING_ACCOUNTS[i]!.index,
    totalUsd: bill.ok ? sumDays(inWindow(bill.days, window.fromDay, window.toDay)) : 0,
  }))

  return {
    window,
    generatedAt: now.toISOString(),
    vendors: shown.map((entry) => ({
      vendor: entry.vendor,
      label: SPEND_VENDORS.find(({ key }) => key === entry.vendor)!.label,
      source: entry.source,
      totalUsd: sumDays(entry.days),
      error: entry.error,
    })),
    chart: buildChartRows(shown, window.fromDay, window.toDay),
    people: buildPersonTable({ records: shownRecords, series: shown, byteplusAccounts: accountTotals }),
    peopleError: records.error,
    alerts: evaluateSpendAlerts({
      series,
      limits,
      unpaid: bills.flatMap((bill, i) =>
        bill.ok && bill.balance ? [{ vendor: 'byteplus' as const, account: BYTEPLUS_BILLING_ACCOUNTS[i]!.label, usd: bill.balance.arrearsUsd }] : [],
      ),
      today,
    }),
    byteplusAccounts: bills.map((bill, i) => ({
      label: BYTEPLUS_BILLING_ACCOUNTS[i]!.label,
      accountId: BYTEPLUS_BILLING_ACCOUNTS[i]!.accountId,
      totalUsd: bill.ok ? accountTotals[i]!.totalUsd : null,
      balance: bill.ok ? bill.balance : null,
      error: bill.ok ? bill.balanceError : bill.error,
    })),
    wallets: { fal, openrouter, apify, monid, topaz },
    limits,
  }
}
