import type { SupabaseClient } from '@supabase/supabase-js'

import { accountConcurrencyLimit, getAccountCount, getAccountCounts } from '@/lib/ai/byteplus-accounts'
import { countActiveByProvider, getProviderConcurrencyCap } from '@/lib/ai/provider-concurrency'
import { countHiggsfieldActive, HIGGSFIELD_SHARED_SLOTS } from '@/lib/ai/seedance-face-route'
import { TOPAZ_USD_PER_CREDIT } from '@/lib/usage/prices'
import { PING_USERS } from '@/lib/ops/urgent-alerts'

/**
 * ENG-731 — vendor prepaid remaining + threshold math.
 *
 * New because: no vendor-wallet reader existed. The editorial watchdog is ingest health, not
 * billing. Settings → Usage is user Studio credits, not these wallets.
 *
 * Prepaid remaining: OpenRouter (`/credits`), Fal billing (Admin key), Apify monthly cap,
 * and Monid (`GET /v1/wallet/balance`). PAYG vendors have no remaining % — auth probes +
 * generate-path 402 only.
 */

export const WALLET_KIND = 'vendor_wallet'

export { PING_USERS }

export const PING_ASSIGNEE_ID = PING_USERS[0].id
export const PING_SUBSCRIBER_IDS = PING_USERS.map((user) => user.id)

export function walletMentionLine(): string {
  return PING_USERS.map((user) => `<user id="${user.id}">${user.label}</user>`).join(' ')
}

export const WARN_FRACTION = 0.2
export const CRITICAL_FRACTION = 0.1
export const WARN_DAYS = 7
export const CRITICAL_DAYS = 3

const FETCH_MS = 12_000
const DAY_MS = 24 * 60 * 60 * 1000
/** ENG-1321 — Fal's spend per day is the average of this many days of real spend. */
export const FAL_BURN_WINDOW_DAYS = 7
const FAL_USAGE_MAX_PAGES = 10

export type ThresholdLevel = 'ok' | 'warn' | 'critical'

export interface PrepaidEvaluation {
  level: ThresholdLevel
  daysLeft: number | null
  reasons: string[]
}

export function evaluatePrepaid(input: {
  remaining: number
  lastTopup: number | null
  dailyBurn: number | null
}): PrepaidEvaluation {
  const reasons: string[] = []
  const daysLeft =
    input.dailyBurn != null && input.dailyBurn > 0 ? input.remaining / input.dailyBurn : null
  const fraction =
    input.lastTopup != null && input.lastTopup > 0 ? input.remaining / input.lastTopup : null

  if (input.remaining <= 0) {
    return { level: 'critical', daysLeft, reasons: ['remaining is at or below zero'] }
  }
  if (fraction != null && fraction <= CRITICAL_FRACTION) {
    reasons.push(`remaining is ${(fraction * 100).toFixed(1)}% of last top-up`)
  }
  if (daysLeft != null && daysLeft <= CRITICAL_DAYS) {
    reasons.push(`${daysLeft.toFixed(1)} days of burn left`)
  }
  if (reasons.length > 0) return { level: 'critical', daysLeft, reasons }

  if (fraction != null && fraction <= WARN_FRACTION) {
    reasons.push(`remaining is ${(fraction * 100).toFixed(1)}% of last top-up`)
  }
  if (daysLeft != null && daysLeft <= WARN_DAYS) {
    reasons.push(`${daysLeft.toFixed(1)} days of burn left`)
  }
  if (reasons.length > 0) return { level: 'warn', daysLeft, reasons }
  return { level: 'ok', daysLeft, reasons: [] }
}

export function dailyBurnFromTopup(remaining: number, lastTopup: number, topupAtIso: string, now = new Date()): number | null {
  const started = Date.parse(topupAtIso)
  if (!Number.isFinite(started)) return null
  const days = (now.getTime() - started) / (24 * 60 * 60 * 1000)
  // Same floor as Apify: a partial first day turns a small spend into a false critical.
  if (days < 1) return null
  const spent = lastTopup - remaining
  if (spent <= 0) return 0
  return spent / days
}

/** ENG-1148 / ENG-1159 — Apify is a capped monthly account; Monid is a prepaid USD wallet. */
export type WalletProvider = 'fal' | 'openrouter' | 'apify' | 'monid' | 'topaz'

export type WalletRead =
  | {
      ok: true
      provider: WalletProvider
      remaining: number
      dailyBurn: number | null
      lastTopup: number | null
      source: string
    }
  | {
      ok: false
      provider: WalletProvider
      reason: 'missing_key' | 'forbidden' | 'http' | 'parse'
      detail: string
    }

export type AuthProbe =
  | { provider: string; status: 'ok' | 'auth_failed'; httpStatus: number }
  | { provider: string; status: 'skipped'; detail: string }

type JsonFetch = (url: string, headers: Record<string, string>) => Promise<{ status: number; json: unknown }>

async function defaultJsonFetch(url: string, headers: Record<string, string>): Promise<{ status: number; json: unknown }> {
  const response = await fetch(url, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(FETCH_MS),
  })
  const json = await response.json().catch(() => null)
  return { status: response.status, json }
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function moneyValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function monidRemainingFromJson(json: unknown): number | null {
  if (!json || typeof json !== 'object') return null
  const root = json as Record<string, unknown>
  const payload =
    root.balance == null && root.data != null && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root
  const balance = payload.balance
  if (!balance || typeof balance !== 'object' || Array.isArray(balance)) return null
  return moneyValue((balance as { value?: unknown }).value)
}

function envFloat(name: string): number | null {
  const raw = process.env[name]?.trim()
  if (!raw) return null
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : null
}

/**
 * ENG-1321 — Fal's money left comes from its billing API; its spend per day from its usage API
 * (the same Admin `FAL_BILLING_KEY`), averaged over {@link FAL_BURN_WINDOW_DAYS} days. Nothing is
 * hard-coded: a top-up shows on the next check with no code or Vercel change. Fal has no "% of last
 * top-up" rule (`lastTopup` is null); it is critical at ≤ 3 days left or $0, warn at ≤ 7 days.
 * When the usage API cannot be read, `dailyBurn` is null and the cron falls back to our own Fal
 * costs ({@link ledgerDailyBurn}).
 */
export async function readFalWallet(fetchJson: JsonFetch = defaultJsonFetch, now = new Date()): Promise<WalletRead> {
  const key = process.env.FAL_BILLING_KEY?.trim() || process.env.FAL_KEY?.trim()
  if (!key) return { ok: false, provider: 'fal', reason: 'missing_key', detail: 'FAL_BILLING_KEY and FAL_KEY are unset' }
  const headers = { Authorization: `Key ${key}`, Accept: 'application/json' }

  const { status, json } = await fetchJson('https://api.fal.ai/v1/account/billing?expand=credits', headers)
  if (status === 401 || status === 403) {
    return {
      ok: false,
      provider: 'fal',
      reason: 'forbidden',
      detail: 'Fal billing requires an Admin-scope FAL_BILLING_KEY (generate FAL_KEY is API-scope)',
    }
  }
  if (status !== 200) {
    return { ok: false, provider: 'fal', reason: 'http', detail: `Fal billing HTTP ${status}` }
  }
  const remaining = num((json as { credits?: { current_balance?: unknown } } | null)?.credits?.current_balance)
  if (remaining == null) {
    return { ok: false, provider: 'fal', reason: 'parse', detail: 'Fal billing JSON had no credits.current_balance' }
  }
  const dailyBurn = await falDailyBurn(fetchJson, headers, now)
  return {
    ok: true,
    provider: 'fal',
    remaining,
    lastTopup: null,
    dailyBurn,
    source: dailyBurn == null
      ? 'GET /v1/account/billing?expand=credits'
      : `GET /v1/account/billing?expand=credits + /v1/models/usage (${FAL_BURN_WINDOW_DAYS} days)`,
  }
}

/** Sum of `cost_total` over the last {@link FAL_BURN_WINDOW_DAYS} days ÷ days, or null if unreadable. */
export async function falDailyBurn(
  fetchJson: JsonFetch,
  headers: Record<string, string>,
  now = new Date(),
): Promise<number | null> {
  try {
    const start = new Date(now.getTime() - FAL_BURN_WINDOW_DAYS * DAY_MS).toISOString()
    let total = 0
    let cursor: string | null = null
    for (let page = 0; page < FAL_USAGE_MAX_PAGES; page += 1) {
      const params = new URLSearchParams({
        start,
        end: now.toISOString(),
        expand: 'summary',
        bound_to_timeframe: 'false',
        limit: '100',
      })
      if (cursor) params.set('cursor', cursor)
      const { status, json } = await fetchJson(`https://api.fal.ai/v1/models/usage?${params}`, headers)
      if (status !== 200) return null
      const body = json as { summary?: unknown; has_more?: unknown; next_cursor?: unknown } | null
      if (!Array.isArray(body?.summary)) return null
      for (const item of body.summary as Array<{ cost_total?: unknown; cost?: unknown } | null>) {
        total += num(item?.cost_total) ?? num(item?.cost) ?? 0
      }
      if (body.has_more !== true || typeof body.next_cursor !== 'string') return total / FAL_BURN_WINDOW_DAYS
      cursor = body.next_cursor
    }
    return null
  } catch {
    return null
  }
}

/**
 * Fallback spend per day from our own cost records (`workspace_cost_ledger`, ENG-1141) over the
 * last {@link FAL_BURN_WINDOW_DAYS} days. Null when the read fails.
 */
export async function ledgerDailyBurn(
  service: SupabaseClient,
  provider: string,
  now = new Date(),
): Promise<number | null> {
  const since = new Date(now.getTime() - FAL_BURN_WINDOW_DAYS * DAY_MS).toISOString()
  const { data, error } = await service
    .from('workspace_cost_ledger')
    .select('cost_usd')
    .eq('provider', provider)
    .gte('created_at', since)
  if (error) return null
  const total = ((data ?? []) as Array<{ cost_usd: unknown }>).reduce(
    (sum, row) => sum + (moneyValue(row.cost_usd) ?? 0),
    0,
  )
  return total / FAL_BURN_WINDOW_DAYS
}

/**
 * ENG-1148 — the Apify account (our Instagram / TikTok reader). It has no prepaid balance but a
 * monthly spending CAP; on 8 Oct it ran out at 00:34 UTC ($29.28 of $29) and every watch-list read
 * and morning video failed until Andre raised it. Read from the free account-limits endpoint (no
 * actor run, no charge): remaining = cap − this month's usage, compared against the cap, with the
 * burn averaged over the days of the current usage cycle.
 */
export async function readApifyWallet(fetchJson: JsonFetch = defaultJsonFetch, now = new Date()): Promise<WalletRead> {
  const token = process.env.APIFY_TOKEN?.trim() || process.env.APIFY_API_KEY?.trim()
  if (!token) return { ok: false, provider: 'apify', reason: 'missing_key', detail: 'APIFY_TOKEN and APIFY_API_KEY are unset' }
  const { status, json } = await fetchJson('https://api.apify.com/v2/users/me/limits', {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  })
  if (status === 401 || status === 403) {
    return { ok: false, provider: 'apify', reason: 'forbidden', detail: 'The Apify token was rejected by /v2/users/me/limits' }
  }
  if (status !== 200) return { ok: false, provider: 'apify', reason: 'http', detail: `Apify limits HTTP ${status}` }
  const data = (json as { data?: { limits?: { maxMonthlyUsageUsd?: unknown }; current?: { monthlyUsageUsd?: unknown }; monthlyUsageCycle?: { startAt?: unknown } } } | null)?.data
  const cap = num(data?.limits?.maxMonthlyUsageUsd)
  const used = num(data?.current?.monthlyUsageUsd)
  if (cap == null || used == null) {
    return { ok: false, provider: 'apify', reason: 'parse', detail: 'Apify limits JSON had no limits.maxMonthlyUsageUsd or current.monthlyUsageUsd' }
  }
  const startAt = typeof data?.monthlyUsageCycle?.startAt === 'string' ? data.monthlyUsageCycle.startAt : null
  const days = startAt ? (now.getTime() - Date.parse(startAt)) / (24 * 60 * 60 * 1000) : NaN
  return {
    ok: true,
    provider: 'apify',
    remaining: cap - used,
    lastTopup: cap,
    dailyBurn: Number.isFinite(days) && days >= 1 ? used / days : null,
    source: 'GET /v2/users/me/limits',
  }
}

/**
 * ENG-1159 — Monid is the backup social reader (Facebook / Instagram / TikTok after Apify).
 * Prepaid USD wallet: remaining is `GET /v1/wallet/balance` (`balance.value`). Last top-up
 * comes from `GET /v1/wallet/activities` when that schema is a clear top-up, else null
 * (`evaluatePrepaid` is still critical at remaining <= 0). Optional env:
 * `MONID_LAST_TOPUP_USD` / `MONID_LAST_TOPUP_AT`. HTTP 402 on this GET is remaining 0.
 */
export async function readMonidWallet(fetchJson: JsonFetch = defaultJsonFetch, now = new Date()): Promise<WalletRead> {
  const key = process.env.MONID_API_KEY?.trim()
  if (!key) return { ok: false, provider: 'monid', reason: 'missing_key', detail: 'MONID_API_KEY is unset' }
  const base = (process.env.MONID_API_BASE_URL?.trim() || 'https://api.monid.ai').replace(/\/+$/, '')
  const headers = {
    Authorization: `Bearer ${key}`,
    Accept: 'application/json',
    'X-Monid-Client': 'a47-newsroom',
  }
  const { status, json } = await fetchJson(`${base}/v1/wallet/balance`, headers)
  if (status === 401 || status === 403) {
    return { ok: false, provider: 'monid', reason: 'forbidden', detail: 'The Monid key was rejected by /v1/wallet/balance' }
  }
  if (status !== 200 && status !== 402) {
    return { ok: false, provider: 'monid', reason: 'http', detail: `Monid wallet HTTP ${status}` }
  }
  const remaining = status === 402 ? 0 : monidRemainingFromJson(json)
  if (remaining == null) {
    return { ok: false, provider: 'monid', reason: 'parse', detail: 'Monid wallet JSON had no balance.value' }
  }
  const last = await readMonidLastTopup(fetchJson, base, headers)
  const lastTopup = envFloat('MONID_LAST_TOPUP_USD') ?? last.amount
  const topupAt = process.env.MONID_LAST_TOPUP_AT?.trim() || last.at
  const usedActivities = last.amount != null || last.at != null
  return {
    ok: true,
    provider: 'monid',
    remaining,
    lastTopup,
    dailyBurn: lastTopup != null && topupAt ? dailyBurnFromTopup(remaining, lastTopup, topupAt, now) : null,
    source: status === 402
      ? 'GET /v1/wallet/balance (HTTP 402)'
      : usedActivities
        ? 'GET /v1/wallet/balance + /v1/wallet/activities'
        : 'GET /v1/wallet/balance',
  }
}

/**
 * ENG-1250 — Topaz prepaid API credits, read as USD at the Developer plan's $0.10 a credit. The
 * burn is the last 30 days' credit use from Topaz's own usage report.
 */
export async function readTopazWallet(fetchJson: JsonFetch = defaultJsonFetch): Promise<WalletRead> {
  const key = process.env.TOPAZ_API_KEY?.trim()
  if (!key) return { ok: false, provider: 'topaz', reason: 'missing_key', detail: 'TOPAZ_API_KEY is unset' }
  const headers = { 'X-API-Key': key, Accept: 'application/json' }
  const base = 'https://api.topazlabs.com/account/v1'
  const { status, json } = await fetchJson(`${base}/credits/balance`, headers)
  if (status === 401 || status === 403) {
    return { ok: false, provider: 'topaz', reason: 'forbidden', detail: 'The Topaz key was rejected by /credits/balance' }
  }
  if (status !== 200) return { ok: false, provider: 'topaz', reason: 'http', detail: `Topaz balance HTTP ${status}` }
  const credits = num((json as { available_credits?: unknown } | null)?.available_credits)
  if (credits == null) {
    return { ok: false, provider: 'topaz', reason: 'parse', detail: 'Topaz balance JSON had no available_credits' }
  }
  let dailyBurn: number | null = null
  try {
    const usage = await fetchJson(`${base}/credit-usage?period=30d`, headers)
    const used = usage.status === 200 ? num((usage.json as { total_credits?: unknown } | null)?.total_credits) : null
    if (used != null) dailyBurn = (used * TOPAZ_USD_PER_CREDIT) / 30
  } catch {
    dailyBurn = null
  }
  const topupCredits = envFloat('TOPAZ_LAST_TOPUP_CREDITS') ?? 500
  return {
    ok: true,
    provider: 'topaz',
    remaining: credits * TOPAZ_USD_PER_CREDIT,
    lastTopup: topupCredits * TOPAZ_USD_PER_CREDIT,
    dailyBurn,
    source: 'GET /account/v1/credits/balance + /credit-usage?period=30d',
  }
}

function monidActivityAmount(value: unknown): number | null {
  const direct = moneyValue(value)
  if (direct != null) return direct
  if (value && typeof value === 'object' && !Array.isArray(value) && 'value' in value) {
    return moneyValue((value as { value?: unknown }).value)
  }
  return null
}

async function readMonidLastTopup(
  fetchJson: JsonFetch,
  base: string,
  headers: Record<string, string>,
): Promise<{ amount: number | null; at: string | null }> {
  try {
    const { status, json } = await fetchJson(`${base}/v1/wallet/activities?limit=25`, headers)
    if (status !== 200) return { amount: null, at: null }
    const items = json && typeof json === 'object' ? (json as { items?: unknown }).items : null
    if (!Array.isArray(items) || items.length === 0) return { amount: null, at: null }
    const match = items.find((item) => {
      const type = item && typeof item === 'object' && 'type' in item && typeof item.type === 'string' ? item.type : ''
      return /top[-_]?up|credit|deposit/i.test(type)
    })
    if (!match || typeof match !== 'object') return { amount: null, at: null }
    const row = match as { amount?: unknown; createdAt?: unknown; created_at?: unknown }
    const amount = monidActivityAmount(row.amount)
    const atRaw = typeof row.createdAt === 'string' ? row.createdAt : typeof row.created_at === 'string' ? row.created_at : null
    const at = atRaw && Number.isFinite(Date.parse(atRaw)) ? atRaw : null
    return { amount: amount != null && amount > 0 ? amount : null, at }
  } catch {
    return { amount: null, at: null }
  }
}

export async function readOpenRouterWallet(
  fetchJson: JsonFetch = defaultJsonFetch,
  now = new Date(),
): Promise<WalletRead> {
  const managementKey = process.env.OPENROUTER_MANAGEMENT_KEY?.trim()
  if (!managementKey) {
    return { ok: false, provider: 'openrouter', reason: 'missing_key', detail: 'OPENROUTER_MANAGEMENT_KEY is unset' }
  }
  const credits = await fetchJson('https://openrouter.ai/api/v1/credits', {
    Authorization: `Bearer ${managementKey}`,
    Accept: 'application/json',
  })
  if (credits.status === 401 || credits.status === 403) {
    return {
      ok: false,
      provider: 'openrouter',
      reason: 'forbidden',
      detail: 'OPENROUTER_MANAGEMENT_KEY was rejected by OpenRouter /credits',
    }
  }
  if (credits.status !== 200) {
    return { ok: false, provider: 'openrouter', reason: 'http', detail: `OpenRouter /credits HTTP ${credits.status}` }
  }
  const data = (credits.json as { data?: { total_credits?: unknown; total_usage?: unknown } } | null)?.data
  const totalCredits = num(data?.total_credits)
  const totalUsage = num(data?.total_usage)
  if (totalCredits == null || totalUsage == null) {
    return { ok: false, provider: 'openrouter', reason: 'parse', detail: 'OpenRouter /credits missing total_credits or total_usage' }
  }
  const remaining = totalCredits - totalUsage
  return {
    ok: true,
    provider: 'openrouter',
    remaining,
    lastTopup: envFloat('OPENROUTER_LAST_TOPUP_USD'),
    dailyBurn: await openRouterMonthlyBurn(fetchJson, now),
    source: 'GET /api/v1/credits + /api/v1/key',
  }
}

async function openRouterMonthlyBurn(fetchJson: JsonFetch, now: Date): Promise<number | null> {
  const inferenceKey = process.env.OPENROUTER_API_KEY?.trim()
  if (!inferenceKey) return null
  try {
    const keyInfo = await fetchJson('https://openrouter.ai/api/v1/key', {
      Authorization: `Bearer ${inferenceKey}`,
      Accept: 'application/json',
    })
    if (keyInfo.status !== 200) return null
    const usageMonthly = num(
      (keyInfo.json as { data?: { usage_monthly?: unknown } } | null)?.data?.usage_monthly,
    )
    return openRouterDailyBurn(usageMonthly, now)
  } catch {
    return null
  }
}

export function openRouterDailyBurn(usageMonthly: number | null, now = new Date()): number | null {
  if (now.getUTCDate() < 2) return null
  if (usageMonthly == null || usageMonthly <= 0) return null
  return usageMonthly / now.getUTCDate()
}

export async function probeVendorAuth(fetchJson: JsonFetch = defaultJsonFetch): Promise<AuthProbe[]> {
  const probes: Array<{ provider: string; run: () => Promise<AuthProbe> }> = [
    {
      provider: 'fal',
      run: async () => {
        const key = process.env.FAL_KEY?.trim()
        if (!key) return { provider: 'fal', status: 'skipped', detail: 'FAL_KEY unset' }
        const { status } = await fetchJson('https://api.fal.ai/v1/models?limit=1', {
          Authorization: `Key ${key}`,
          Accept: 'application/json',
        })
        return status === 401 || status === 403
          ? { provider: 'fal', status: 'auth_failed', httpStatus: status }
          : { provider: 'fal', status: 'ok', httpStatus: status }
      },
    },
    {
      provider: 'byteplus',
      run: async () => {
        const key = process.env.BYTEPLUS_MODELARK_API_KEY?.trim()
          || process.env.ARK_API_KEY?.trim()
          || process.env.BYTEPLUS_API_KEY?.trim()
        if (!key) return { provider: 'byteplus', status: 'skipped', detail: 'Ark key unset' }
        const { status } = await fetchJson('https://ark.ap-southeast.bytepluses.com/api/v3/models', {
          Authorization: `Bearer ${key}`,
        })
        return status === 401 || status === 403
          ? { provider: 'byteplus', status: 'auth_failed', httpStatus: status }
          : { provider: 'byteplus', status: 'ok', httpStatus: status }
      },
    },
    {
      provider: 'dashscope',
      run: async () => {
        const key = process.env.DASHSCOPE_API_KEY?.trim()
        if (!key) return { provider: 'dashscope', status: 'skipped', detail: 'DASHSCOPE_API_KEY unset' }
        const { status } = await fetchJson('https://dashscope-intl.aliyuncs.com/compatible-mode/v1/models', {
          Authorization: `Bearer ${key}`,
        })
        return status === 401 || status === 403
          ? { provider: 'dashscope', status: 'auth_failed', httpStatus: status }
          : { provider: 'dashscope', status: 'ok', httpStatus: status }
      },
    },
    {
      provider: 'gemini',
      run: async () => {
        const key = process.env.GEMINI_API_KEY?.trim()
        if (!key) return { provider: 'gemini', status: 'skipped', detail: 'GEMINI_API_KEY unset' }
        const { status } = await fetchJson(
          `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}&pageSize=1`,
          {},
        )
        return status === 401 || status === 403
          ? { provider: 'gemini', status: 'auth_failed', httpStatus: status }
          : { provider: 'gemini', status: 'ok', httpStatus: status }
      },
    },
    {
      provider: 'ilmu',
      run: async () => {
        const key = process.env.ILMU_API_KEY?.trim()
        if (!key) return { provider: 'ilmu', status: 'skipped', detail: 'ILMU_API_KEY unset' }
        const { status } = await fetchJson('https://api.ilmu.ai/v1/models', {
          Authorization: `Bearer ${key}`,
        })
        return status === 401 || status === 403
          ? { provider: 'ilmu', status: 'auth_failed', httpStatus: status }
          : { provider: 'ilmu', status: 'ok', httpStatus: status }
      },
    },
    {
      provider: 'higgsfield',
      run: async () => {
        const key = process.env.HIGGSFIELD_API_KEY?.trim()
        if (!key || !key.includes(':')) {
          return { provider: 'higgsfield', status: 'skipped', detail: 'HIGGSFIELD_API_KEY unset or not ID:SECRET' }
        }
        const { status } = await fetchJson('https://api.higgsfield.ai/models?search=seedance', {
          Authorization: `Key ${key}`,
          Accept: 'application/json',
        })
        return status === 401 || status === 403
          ? { provider: 'higgsfield', status: 'auth_failed', httpStatus: status }
          : { provider: 'higgsfield', status: 'ok', httpStatus: status }
      },
    },
  ]

  const settled = await Promise.allSettled(probes.map((probe) => probe.run()))
  return settled.map((result, index) => {
    if (result.status === 'fulfilled') return result.value
    return {
      provider: probes[index]!.provider,
      status: 'skipped' as const,
      detail: 'probe unreachable',
    }
  })
}

export function alarmKey(provider: string, arm: 'warn' | 'critical' | 'could_not_measure' | 'auth'): {
  kind: string
  dedupeKey: string
} {
  return { kind: WALLET_KIND, dedupeKey: `vendor_wallet:${provider}:${arm}` }
}

export type WalletArm = 'warn' | 'critical' | 'could_not_measure' | 'auth'

/**
 * ENG-1321 — the arms a successful read proves are over: a read that worked ends "cannot be read",
 * and the level reached ends the other levels (critical supersedes warn; ok ends both).
 */
export function recoveredWalletArms(level: ThresholdLevel): WalletArm[] {
  if (level === 'ok') return ['could_not_measure', 'warn', 'critical']
  if (level === 'warn') return ['could_not_measure', 'critical']
  return ['could_not_measure', 'warn']
}

/**
 * ENG-1321 — close a vendor's open or noted alerts that the latest check shows are fixed, so a
 * top-up stops the reminders without anyone pressing a button. A later recurrence reopens the row
 * (and emails again) through `reportOpsAlert`'s normal reopen. Returns the dedupe keys it closed.
 */
export async function resolveRecoveredWalletAlarms(
  service: SupabaseClient,
  provider: string,
  arms: WalletArm[],
  note: string,
  now = new Date(),
): Promise<string[]> {
  const keys = arms.map((arm) => alarmKey(provider, arm).dedupeKey)
  const { data, error } = await service
    .from('ops_alerts')
    .select('id, dedupe_key, context')
    .eq('kind', WALLET_KIND)
    .in('dedupe_key', keys)
    .in('status', ['open', 'acked'])
  if (error) {
    console.error('[vendor-wallets] recovered-alarm read failed:', error.message)
    return []
  }
  const closed: string[] = []
  for (const row of (data ?? []) as Array<{ id: string; dedupe_key: string; context: unknown }>) {
    const context = row.context && typeof row.context === 'object' && !Array.isArray(row.context)
      ? (row.context as Record<string, unknown>)
      : {}
    const { error: updateError } = await service
      .from('ops_alerts')
      .update({
        status: 'resolved',
        resolved_by: null,
        resolved_at: now.toISOString(),
        context: { ...context, autoResolved: note, autoResolvedAt: now.toISOString() },
      })
      .eq('id', row.id)
      .in('status', ['open', 'acked'])
    if (updateError) console.error('[vendor-wallets] auto-resolve failed:', updateError.message)
    else closed.push(row.dedupe_key)
  }
  return closed
}

const QUEUE_PROVIDERS = ['byteplus', 'higgsfield', 'fal', 'kling', 'dashscope'] as const
const SEEDANCE_25_PROVIDERS = ['byteplus', 'higgsfield', 'fal'] as const

export interface ProviderSlot {
  provider: string
  /** Jobs holding a slot. Null when the count query failed. */
  active: number | null
  cap: number | null
}

export interface Seedance25Slot {
  provider: (typeof SEEDANCE_25_PROVIDERS)[number]
  /** status=processing. BytePlus still holds the account slot here. */
  rendering: number | null
  /** status=downloading. The provider slot is already free for BytePlus. */
  saving: number | null
}

export interface ByteplusAccountSlot {
  index: number
  active: number
  cap: number | null
}

export interface VideoConcurrencySnapshot {
  seedance25: Seedance25Slot[]
  providers: ProviderSlot[]
  byteplusAccounts: ByteplusAccountSlot[]
}

/**
 * Live queue occupancy, read on the same daily credit check as the vendor wallets.
 * Seedance 2.5 is split by the providers that can render it. Provider caps count every
 * model on that provider, because the ceiling is shared.
 */
async function readSeedance25Rows(client: SupabaseClient): Promise<{
  data: Array<{ provider?: string | null; status?: string | null }> | null
  error: { message: string } | null
}> {
  try {
    const rows = await client
      .from('ai_video_generations')
      .select('provider, status')
      .eq('model', 'seedance-2-5')
      .in('status', ['processing', 'downloading'])
    return rows
  } catch {
    return { data: null, error: { message: 'seedance count failed' } }
  }
}

export async function readVideoConcurrency(client: SupabaseClient): Promise<VideoConcurrencySnapshot> {
  const emptyAccounts = new Map<number, number>()
  const [activeByProvider, higgsfieldActive, accountCounts, seedanceRows] = await Promise.all([
    countActiveByProvider(client).catch(() => null),
    countHiggsfieldActive(client).catch(() => null),
    getAccountCounts(client).catch(() => emptyAccounts),
    readSeedance25Rows(client),
  ])

  // `seedanceUnreadable` is a boolean, so it does not narrow `seedanceRows.data`.
  // The nullish fallback is the guard that makes the array safe to filter.
  const seedanceUnreadable = Boolean(seedanceRows.error) || seedanceRows.data == null
  const seedanceData = seedanceRows.data ?? []

  const seedance25 = SEEDANCE_25_PROVIDERS.map((provider) => {
    const rows = seedanceData.filter((row) => row.provider === provider)
    if (seedanceUnreadable) return { provider, rendering: null, saving: null }
    return {
      provider,
      rendering: rows.filter((row) => row.status === 'processing').length,
      saving: rows.filter((row) => row.status === 'downloading').length,
    }
  })

  const providers = QUEUE_PROVIDERS.map((provider) => {
    if (provider === 'higgsfield') {
      return { provider, active: higgsfieldActive, cap: HIGGSFIELD_SHARED_SLOTS }
    }
    return {
      provider,
      active: activeByProvider ? (activeByProvider.get(provider) ?? 0) : null,
      cap: getProviderConcurrencyCap(provider),
    }
  })

  const byteplusAccounts: ByteplusAccountSlot[] = []
  for (let index = 0; index < getAccountCount(); index += 1) {
    byteplusAccounts.push({
      index,
      active: accountCounts.get(index) ?? 0,
      cap: accountConcurrencyLimit(index),
    })
  }

  return { seedance25, providers, byteplusAccounts }
}

export function formatVideoConcurrency(snapshot: VideoConcurrencySnapshot): string {
  const seedance = snapshot.seedance25
    .map((slot) => {
      const rendering = slot.rendering == null ? '?' : String(slot.rendering)
      const saving = slot.saving == null ? '?' : String(slot.saving)
      return `${slot.provider} ${rendering} rendering, ${saving} saving`
    })
    .join('; ')
  const providers = snapshot.providers
    .map((slot) => `${slot.provider} ${slot.active == null ? '?' : slot.active}/${slot.cap ?? '?'}`)
    .join('; ')
  const accounts = snapshot.byteplusAccounts.length === 0
    ? 'no BytePlus accounts configured'
    : snapshot.byteplusAccounts
      .map((slot) => `account ${slot.index} ${slot.active}/${slot.cap ?? 'stopped'}`)
      .join('; ')
  return `Seedance 2.5: ${seedance}. Provider slots in use: ${providers}. BytePlus accounts: ${accounts}.`
}

export function walletRunbook(): string {
  return [
    'Top-up runbook (do not auto-buy):',
    '- Fal Kling — Ken buys, Andre owns org A47 media — fal.ai → Settings → Credits. Needs Admin FAL_BILLING_KEY.',
    '- OpenRouter — Andre — openrouter.ai credits.',
    '- ILMU — Ken ken@a47.ae — console.ilmu.ai Usage (no balance API; 402 is the empty-pool signal).',
    '- BytePlus Ark + Seed Audio — Andre (console login andre_2734) — PAYG ModelArk billing.',
    '- DashScope / Gemini / Higgsfield — Andre — PAYG consoles.',
    '- Apify (Instagram / TikTok reader) — Andre — console.apify.com → Billing → raise the monthly usage limit (a cap, not a balance; it resets each cycle).',
    '- Monid (Facebook / Instagram / TikTok backup reader) — Andre — app.monid.ai → wallet (prepaid USD via Stripe; GET /v1/wallet/balance).',
    '- Topaz (video upscale) — owner of the Topaz account (billed in Malaysia) — topazlabs.com/my-account → API subscription (credits at $0.10 on Developer; GET /account/v1/credits/balance).',
  ].join('\n')
}