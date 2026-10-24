import type { DailyAmount } from '@/lib/ops/spend/byteplus-billing'

/**
 * ENG-1242 — the owner spending page's arithmetic. Pure: no network, no database, so every number
 * the page shows can be checked by a unit test.
 *
 * Two kinds of figure, always labelled on the page:
 *   * `vendor_bill` — the vendor's own billing API (BytePlus, OpenRouter with a management key).
 *   * `our_records` — what our ledgers recorded (FAL, Gemini, DashScope, and OpenRouter without a
 *     management key). These vendors have no billing API connected, so this is our best estimate.
 */

export const SPEND_VENDORS = [
  { key: 'byteplus', label: 'BytePlus', providers: ['byteplus'] },
  { key: 'openrouter', label: 'OpenRouter', providers: ['openrouter'] },
  { key: 'fal', label: 'FAL', providers: ['fal'] },
  { key: 'gemini', label: 'Gemini / Google', providers: ['google', 'gemini'] },
  { key: 'dashscope', label: 'DashScope', providers: ['dashscope'] },
] as const

export type SpendVendor = (typeof SPEND_VENDORS)[number]['key']
export type SpendSource = 'vendor_bill' | 'our_records'

export const UNMATCHED_KEY = 'unmatched'

export function vendorLabel(vendor: SpendVendor): string {
  return SPEND_VENDORS.find((entry) => entry.key === vendor)!.label
}

export function vendorForProvider(provider: string | null | undefined): SpendVendor | null {
  if (!provider) return null
  const entry = SPEND_VENDORS.find((candidate) => (candidate.providers as readonly string[]).includes(provider))
  return entry?.key ?? null
}

/** One row of `owner_spend_by_user`. */
export interface UserSpendRecord {
  provider: string
  userId: string | null
  email: string | null
  day: string
  accountIndex: number | null
  recordedUsd: number
  videoSeconds: number
}

export interface VendorSeries {
  vendor: SpendVendor
  source: SpendSource
  days: DailyAmount[]
  /** Set when the vendor's own figures could not be read. The series is then empty or partial. */
  error: string | null
}

export interface ByteplusAccountSeries {
  index: number
  days: DailyAmount[]
}

// ── Windows ─────────────────────────────────────────────────────────────────────────────────

export const SPEND_RANGES = [
  { key: 'since-april', label: 'Since 1 April' },
  { key: 'month', label: 'This month' },
  { key: '30d', label: 'Last 30 days' },
] as const

export type SpendRangeKey = (typeof SPEND_RANGES)[number]['key'] | 'custom'

export interface SpendWindow {
  key: SpendRangeKey
  /** First day shown, `YYYY-MM-DD` (UTC). */
  fromDay: string
  /** Last day shown, inclusive. */
  toDay: string
}

const DAY_MS = 86_400_000
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

export function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10)
}

export function addDays(day: string, days: number): string {
  return utcDay(new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS))
}

function first(raw: string | string[] | undefined): string | undefined {
  return Array.isArray(raw) ? raw[0] : raw
}

function validDay(raw: string | undefined): string | null {
  if (!raw || !ISO_DAY.test(raw)) return null
  return Number.isFinite(Date.parse(`${raw}T00:00:00Z`)) && utcDay(new Date(`${raw}T00:00:00Z`)) === raw ? raw : null
}

/**
 * `?range=since-april|month|30d`, or `?from=YYYY-MM-DD&to=YYYY-MM-DD` for an exact window (the 12 Oct
 * audit is `from=2026-04-01&to=2026-10-11`). Anything else is "since 1 April".
 */
export function resolveSpendWindow(
  params: { range?: string | string[]; from?: string | string[]; to?: string | string[] },
  now: Date = new Date(),
): SpendWindow {
  const today = utcDay(now)
  const from = validDay(first(params.from))
  const to = validDay(first(params.to))
  if (from && to && from <= to) return { key: 'custom', fromDay: from, toDay: to > today ? today : to }

  const range = first(params.range)
  if (range === 'month') return { key: 'month', fromDay: `${today.slice(0, 7)}-01`, toDay: today }
  if (range === '30d') return { key: '30d', fromDay: addDays(today, -29), toDay: today }
  return { key: 'since-april', fromDay: `${today.slice(0, 4)}-04-01`, toDay: today }
}

export function eachDay(fromDay: string, toDay: string): string[] {
  const days: string[] = []
  for (let day = fromDay; day <= toDay; day = addDays(day, 1)) days.push(day)
  return days
}

export function inWindow<T extends { date: string }>(rows: readonly T[], fromDay: string, toDay: string): T[] {
  return rows.filter((row) => row.date >= fromDay && row.date <= toDay)
}

export function sumDays(days: readonly DailyAmount[]): number {
  return days.reduce((total, day) => total + day.usd, 0)
}

// ── Series ──────────────────────────────────────────────────────────────────────────────────

/** Our records for one vendor, one amount per day. */
export function dailyFromRecords(records: readonly UserSpendRecord[], vendor: SpendVendor): DailyAmount[] {
  const byDay = new Map<string, number>()
  for (const record of records) {
    if (vendorForProvider(record.provider) !== vendor) continue
    byDay.set(record.day, (byDay.get(record.day) ?? 0) + record.recordedUsd)
  }
  return [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, usd]) => ({ date, usd }))
}

/** The vendor's own days win; our records fill the days the vendor's API does not cover. */
export function overlayDays(vendorDays: readonly DailyAmount[], recordDays: readonly DailyAmount[]): DailyAmount[] {
  const merged = new Map(recordDays.map((day) => [day.date, day.usd]))
  if (vendorDays.length > 0) {
    const firstVendorDay = vendorDays[0]!.date
    const lastVendorDay = vendorDays[vendorDays.length - 1]!.date
    for (const date of [...merged.keys()]) if (date >= firstVendorDay && date <= lastVendorDay) merged.delete(date)
  }
  for (const day of vendorDays) merged.set(day.date, (merged.get(day.date) ?? 0) + day.usd)
  return [...merged.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, usd]) => ({ date, usd }))
}

export function addSeries(...series: ReadonlyArray<readonly DailyAmount[]>): DailyAmount[] {
  const byDay = new Map<string, number>()
  for (const days of series) for (const day of days) byDay.set(day.date, (byDay.get(day.date) ?? 0) + day.usd)
  return [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, usd]) => ({ date, usd }))
}

export type ChartRow = { date: string } & Record<SpendVendor, number>

/** One row per day in the window, every vendor present (0 when nothing was spent). */
export function buildChartRows(series: readonly VendorSeries[], fromDay: string, toDay: string): ChartRow[] {
  const lookup = new Map(series.map((entry) => [entry.vendor, new Map(entry.days.map((day) => [day.date, day.usd]))]))
  return eachDay(fromDay, toDay).map((date) => {
    const row = { date } as ChartRow
    for (const { key } of SPEND_VENDORS) row[key] = Number((lookup.get(key)?.get(date) ?? 0).toFixed(2))
    return row
  })
}

// ── Per person ──────────────────────────────────────────────────────────────────────────────

/** Spread `total` across keys in proportion to their weights. Nothing when no weight is positive. */
export function allocate(total: number, weights: ReadonlyMap<string, number>): Map<string, number> {
  const out = new Map<string, number>()
  let sum = 0
  for (const weight of weights.values()) if (weight > 0) sum += weight
  if (sum <= 0) return out
  for (const [key, weight] of weights) if (weight > 0) out.set(key, (total * weight) / sum)
  return out
}

export interface PersonSpend {
  /** The user id, or `UNMATCHED_KEY` for spend no record ties to a person. */
  key: string
  email: string | null
  byVendor: Record<SpendVendor, number>
  totalUsd: number
}

function emptyByVendor(): Record<SpendVendor, number> {
  return Object.fromEntries(SPEND_VENDORS.map(({ key }) => [key, 0])) as Record<SpendVendor, number>
}

function personKey(record: UserSpendRecord): string {
  return record.userId ?? UNMATCHED_KEY
}

/**
 * Who spent what, per vendor, over the records passed (already cut to the window).
 *
 *   * BytePlus — each account's real bill is spread by the seconds of video each person made on
 *     that account. Videos are what BytePlus bills for, and our video rows go back to March; the
 *     cost ledger only starts on 7 Oct.
 *   * Any other vendor read from its own bill — spread by each person's recorded cost.
 *   * A vendor read from our records — each person's recorded cost, as is.
 *
 * A bill no record can be tied to lands on the "not matched to a person" row, so the column still
 * adds up to the vendor's total.
 */
export function buildPersonTable(input: {
  records: readonly UserSpendRecord[]
  series: readonly VendorSeries[]
  byteplusAccounts: readonly { index: number; totalUsd: number }[]
}): PersonSpend[] {
  const people = new Map<string, PersonSpend>()
  const person = (key: string, email: string | null): PersonSpend => {
    let row = people.get(key)
    if (!row) {
      row = { key, email, byVendor: emptyByVendor(), totalUsd: 0 }
      people.set(key, row)
    }
    if (!row.email && email) row.email = email
    return row
  }
  const emailOf = new Map<string, string | null>()
  for (const record of input.records) if (!emailOf.get(personKey(record))) emailOf.set(personKey(record), record.email)

  const credit = (vendor: SpendVendor, key: string, usd: number) => {
    if (usd === 0) return
    const row = person(key, emailOf.get(key) ?? null)
    row.byVendor[vendor] += usd
    row.totalUsd += usd
  }
  const spread = (vendor: SpendVendor, total: number, weights: Map<string, number>) => {
    if (total === 0) return
    const shares = allocate(total, weights)
    if (shares.size === 0) return credit(vendor, UNMATCHED_KEY, total)
    for (const [key, usd] of shares) credit(vendor, key, usd)
  }

  for (const entry of input.series) {
    const records = input.records.filter((record) => vendorForProvider(record.provider) === entry.vendor)
    if (entry.source === 'our_records') {
      for (const record of records) credit(entry.vendor, personKey(record), record.recordedUsd)
      continue
    }
    if (entry.vendor === 'byteplus') {
      for (const account of input.byteplusAccounts) {
        const weights = new Map<string, number>()
        for (const record of records) {
          if ((record.accountIndex ?? 0) !== account.index) continue
          weights.set(personKey(record), (weights.get(personKey(record)) ?? 0) + record.videoSeconds)
        }
        spread('byteplus', account.totalUsd, weights)
      }
      continue
    }
    const weights = new Map<string, number>()
    for (const record of records) weights.set(personKey(record), (weights.get(personKey(record)) ?? 0) + record.recordedUsd)
    spread(entry.vendor, sumDays(entry.days), weights)
  }

  return [...people.values()]
    .map((row) => ({
      ...row,
      totalUsd: round2(row.totalUsd),
      byVendor: Object.fromEntries(Object.entries(row.byVendor).map(([key, usd]) => [key, round2(usd)])) as Record<SpendVendor, number>,
    }))
    .filter((row) => row.totalUsd !== 0)
    .sort((a, b) => b.totalUsd - a.totalUsd)
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

// ── Alerts ──────────────────────────────────────────────────────────────────────────────────

export interface SpendLimit {
  vendor: SpendVendor
  dailyUsd: number | null
  monthlyUsd: number | null
}

export interface SpendAlert {
  vendor: SpendVendor
  kind: 'daily' | 'monthly' | 'unpaid'
  level: 'warn' | 'critical'
  message: string
}

/** A month-to-date figure at or above this share of the monthly limit is a warning. */
export const MONTHLY_WARN_FRACTION = 0.8

function money(usd: number): string {
  return `$${usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function shortDate(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}

/**
 * Over a daily limit today or yesterday (bills land a day late), over or near the monthly limit
 * this month, or a bill still unpaid. `series` must cover the whole current month.
 */
export function evaluateSpendAlerts(input: {
  series: readonly VendorSeries[]
  limits: readonly SpendLimit[]
  unpaid: readonly { vendor: SpendVendor; account: string; usd: number }[]
  today: string
}): SpendAlert[] {
  const alerts: SpendAlert[] = []
  const monthStart = `${input.today.slice(0, 7)}-01`
  for (const limit of input.limits) {
    const entry = input.series.find((candidate) => candidate.vendor === limit.vendor)
    if (!entry) continue
    const label = vendorLabel(limit.vendor)
    if (limit.dailyUsd != null) {
      for (const day of [addDays(input.today, -1), input.today]) {
        const spent = sumDays(entry.days.filter((row) => row.date === day))
        if (spent > limit.dailyUsd) {
          alerts.push({
            vendor: limit.vendor,
            kind: 'daily',
            level: 'critical',
            message: `${label} spent ${money(spent)} on ${shortDate(day)}, over your daily limit of ${money(limit.dailyUsd)}.`,
          })
        }
      }
    }
    if (limit.monthlyUsd != null) {
      const spent = sumDays(entry.days.filter((row) => row.date >= monthStart && row.date <= input.today))
      if (spent > limit.monthlyUsd) {
        alerts.push({
          vendor: limit.vendor,
          kind: 'monthly',
          level: 'critical',
          message: `${label} has spent ${money(spent)} this month, over your monthly limit of ${money(limit.monthlyUsd)}.`,
        })
      } else if (limit.monthlyUsd > 0 && spent >= limit.monthlyUsd * MONTHLY_WARN_FRACTION) {
        alerts.push({
          vendor: limit.vendor,
          kind: 'monthly',
          level: 'warn',
          message: `${label} has spent ${money(spent)} this month, ${Math.round((spent / limit.monthlyUsd) * 100)}% of your monthly limit of ${money(limit.monthlyUsd)}.`,
        })
      }
    }
  }
  for (const bill of input.unpaid) {
    if (bill.usd <= 0) continue
    alerts.push({
      vendor: bill.vendor,
      kind: 'unpaid',
      level: 'critical',
      message: `${vendorLabel(bill.vendor)} ${bill.account} has ${money(bill.usd)} unpaid.`,
    })
  }
  return alerts
}

/** Parse a limit typed on the page. Blank means "no limit"; anything else must be a number ≥ 0. */
export function parseLimitInput(raw: FormDataEntryValue | null): { ok: true; value: number | null } | { ok: false } {
  if (raw == null) return { ok: true, value: null }
  const text = String(raw).trim().replace(/^\$/, '').replace(/,/g, '')
  if (text === '') return { ok: true, value: null }
  const value = Number(text)
  return Number.isFinite(value) && value >= 0 ? { ok: true, value } : { ok: false }
}
