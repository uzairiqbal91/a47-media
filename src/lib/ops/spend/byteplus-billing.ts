import { BytePlusArkError, callArk, type ArkCredentials, type OpenApiEndpoint } from '@/lib/ai/byteplus-openapi'
import { portraitCredentialsForAccount } from '@/lib/ai/byteplus-accounts'

/**
 * ENG-1242 — BytePlus's own bill, per account, read with the Billing OpenAPI.
 *
 * The keys are the per-account pairs in `BYTEPLUS_ACCOUNT_AKS` / `_SKS` (position 0 is Account 1,
 * 3001004363; position 1 is Account 2, 3000830066). Both carry `BillingCenterReadOnlyAccess` only:
 * nothing here can change, pay or top up anything.
 *
 * Daily spend is `ListBillDetail` grouped by account and day: one row per day, so a month is one page. The amount is `PosttaxAmount` (tax
 * included, the figure the invoice and the 12 Oct audit use), falling back to `PayableAmount` for
 * a row without it. Balance, credit line and arrears come from `QueryBalanceAcct`.
 *
 * BytePlus rate-limits `ListBillDetail` per account (`AccountFlowLimitExceeded`), so months are read
 * one at a time, a refusal is retried after a short wait, and the page caches each call
 * (`billCacheSeconds`).
 */
export const BYTEPLUS_BILLING_ENDPOINT: OpenApiEndpoint = {
  host: 'open.byteplusapi.com',
  region: 'ap-singapore-1',
  service: 'billing',
  version: '2022-01-01',
}

const PAGE_SIZE = 300
const MAX_PAGES_PER_MONTH = 20
const TIMEOUT_MS = 20_000
const FLOW_LIMIT_CODE = 'AccountFlowLimitExceeded'
const FLOW_RETRY_WAITS_MS = [1_000, 3_000]

export interface DailyAmount {
  date: string
  usd: number
}

export interface ByteplusBalance {
  accountId: string | null
  availableUsd: number
  creditLimitUsd: number
  arrearsUsd: number
  cashUsd: number
  /** How much of the pay-later credit line is in use. Null when the account has no credit line. */
  creditUsedUsd: number | null
}

export type ByteplusAccountBill =
  | { ok: true; index: number; days: DailyAmount[]; balance: ByteplusBalance | null; balanceError: string | null }
  | { ok: false; index: number; error: string }

export type BillingCall = <T>(action: string, payload: Record<string, unknown>, credentials: ArkCredentials) => Promise<T>

const defaultCall: BillingCall = (action, payload, credentials) =>
  callArk(action, payload, credentials, BYTEPLUS_BILLING_ENDPOINT)

function amount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string' || value.trim() === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** `2026/8/14`, `2026-08-14` or `2026-08-14 00:00:00` → `2026-08-14`. */
export function normalizeBillDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const match = raw.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (!match) return null
  return `${match[1]}-${match[2]!.padStart(2, '0')}-${match[3]!.padStart(2, '0')}`
}

/** Every `YYYY-MM` bill period that overlaps [since, until). */
export function billPeriods(since: Date, until: Date): string[] {
  const periods: string[] = []
  const cursor = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), 1))
  while (cursor < until) {
    periods.push(cursor.toISOString().slice(0, 7))
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }
  return periods
}

/**
 * How long a billing call can be reused. The balance moves during the day; bills land a day late,
 * and last month can still be adjusted early in the month, so both stay fresh hourly. Older months
 * are settled.
 */
export function billCacheSeconds(action: string, payload: Record<string, unknown>, now: Date): number {
  if (action !== 'ListBillDetail') return 600
  const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7)
  return String(payload.BillPeriod ?? '') >= lastMonth ? 3600 : 86_400
}

type Sleep = (ms: number) => Promise<void>

const defaultSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function withFlowRetry(call: BillingCall, sleep: Sleep): BillingCall {
  return async (action, payload, credentials) => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await call(action, payload, credentials)
      } catch (error) {
        const wait = FLOW_RETRY_WAITS_MS[attempt]
        if (!(error instanceof BytePlusArkError) || error.code !== FLOW_LIMIT_CODE || wait == null) throw error
        await sleep(wait)
      }
    }
  }
}

/** Sum `ListBillDetail` rows into one amount per day. Rows with no date or amount are skipped. */
export function sumBillRowsByDay(rows: ReadonlyArray<Record<string, unknown>>): Map<string, number> {
  const byDay = new Map<string, number>()
  for (const row of rows) {
    const date = normalizeBillDate(row.ExpenseDate ?? row.ExpenseBeginTime)
    const usd = amount(row.PosttaxAmount) ?? amount(row.PayableAmount)
    if (!date || usd == null) continue
    byDay.set(date, (byDay.get(date) ?? 0) + usd)
  }
  return byDay
}

export function parseBalance(result: Record<string, unknown> | null | undefined): ByteplusBalance | null {
  if (!result) return null
  const availableUsd = amount(result.AvailableBalance)
  const creditLimitUsd = amount(result.CreditLimit) ?? 0
  if (availableUsd == null) return null
  return {
    accountId: result.AccountID == null ? null : String(result.AccountID),
    availableUsd,
    creditLimitUsd,
    arrearsUsd: amount(result.ArrearsBalance) ?? 0,
    cashUsd: amount(result.CashBalance) ?? 0,
    creditUsedUsd: creditLimitUsd > 0 ? Math.max(0, creditLimitUsd - availableUsd) : null,
  }
}

async function withTimeout<T>(work: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out`)), TIMEOUT_MS)
  })
  try {
    return await Promise.race([work, timeout])
  } finally {
    clearTimeout(timer)
  }
}

async function readPeriod(period: string, credentials: ArkCredentials, call: BillingCall): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = []
  for (let page = 0; page < MAX_PAGES_PER_MONTH; page += 1) {
    const result = await call<{ List?: Record<string, unknown>[]; Total?: number }>('ListBillDetail', {
      BillPeriod: period,
      GroupTerm: 3,
      GroupPeriod: 1,
      IgnoreZero: 1,
      NeedRecordNum: 1,
      Limit: PAGE_SIZE,
      Offset: page * PAGE_SIZE,
    }, credentials)
    const list = result?.List ?? []
    rows.push(...list)
    const total = typeof result?.Total === 'number' ? result.Total : null
    if (list.length < PAGE_SIZE || (total != null && rows.length >= total)) return rows
  }
  throw new Error(`more than ${MAX_PAGES_PER_MONTH * PAGE_SIZE} bill rows in ${period}`)
}

async function readPeriods(periods: string[], credentials: ArkCredentials, call: BillingCall): Promise<Record<string, unknown>[][]> {
  const results: Record<string, unknown>[][] = []
  for (const period of periods) results.push(await readPeriod(period, credentials, call))
  return results
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function readByteplusAccountBill(
  index: number,
  since: Date,
  until: Date,
  options: { call?: BillingCall; credentials?: ArkCredentials | null; sleep?: Sleep } = {},
): Promise<ByteplusAccountBill> {
  const credentials = options.credentials === undefined ? portraitCredentialsForAccount(index) : options.credentials
  if (!credentials) {
    return { ok: false, index, error: `No billing key for BytePlus account ${index + 1} (BYTEPLUS_ACCOUNT_AKS / _SKS)` }
  }
  const call = withFlowRetry(options.call ?? defaultCall, options.sleep ?? defaultSleep)
  const sinceDay = since.toISOString().slice(0, 10)
  const untilDay = until.toISOString().slice(0, 10)

  const [periods, balance] = await Promise.allSettled([
    withTimeout(readPeriods(billPeriods(since, until), credentials, call), 'BytePlus bill'),
    withTimeout(call<Record<string, unknown>>('QueryBalanceAcct', {}, credentials), 'BytePlus balance'),
  ])
  if (periods.status === 'rejected') return { ok: false, index, error: message(periods.reason) }

  const days = [...sumBillRowsByDay(periods.value.flat()).entries()]
    .filter(([date]) => date >= sinceDay && date < untilDay)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, usd]) => ({ date, usd }))

  return {
    ok: true,
    index,
    days,
    balance: balance.status === 'fulfilled' ? parseBalance(balance.value) : null,
    balanceError: balance.status === 'rejected' ? message(balance.reason) : null,
  }
}
