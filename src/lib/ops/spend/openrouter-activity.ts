import { normalizeBillDate, type DailyAmount } from '@/lib/ops/spend/byteplus-billing'

/**
 * ENG-1242 — OpenRouter's own daily spend: `GET /api/v1/activity`, the last 30 completed UTC days,
 * one row per day and model. Needs the management key (the same one `vendor-wallets.ts` reads the
 * balance with); the inference key is refused.
 *
 * Returns null when there is no management key, so the page falls back to our own call records
 * (`ai_call_usage.cost_usd` — OpenRouter's figure for each call) and says so.
 */
export type OpenRouterActivity =
  | { ok: true; days: DailyAmount[] }
  | { ok: false; error: string }

type JsonFetch = (url: string, headers: Record<string, string>) => Promise<{ status: number; json: unknown }>

async function defaultJsonFetch(url: string, headers: Record<string, string>) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(12_000) })
  return { status: response.status, json: await response.json().catch(() => null) }
}

export function sumActivityByDay(rows: unknown): DailyAmount[] {
  if (!Array.isArray(rows)) return []
  const byDay = new Map<string, number>()
  for (const row of rows as Array<{ date?: unknown; usage?: unknown }>) {
    const date = normalizeBillDate(row?.date)
    const usd = typeof row?.usage === 'number' && Number.isFinite(row.usage) ? row.usage : null
    if (!date || usd == null) continue
    byDay.set(date, (byDay.get(date) ?? 0) + usd)
  }
  return [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, usd]) => ({ date, usd }))
}

export async function readOpenRouterActivity(fetchJson: JsonFetch = defaultJsonFetch): Promise<OpenRouterActivity | null> {
  const key = process.env.OPENROUTER_MANAGEMENT_KEY?.trim()
  if (!key) return null
  try {
    const { status, json } = await fetchJson('https://openrouter.ai/api/v1/activity', {
      Authorization: `Bearer ${key}`,
      Accept: 'application/json',
    })
    if (status !== 200) return { ok: false, error: `OpenRouter /activity HTTP ${status}` }
    return { ok: true, days: sumActivityByDay((json as { data?: unknown } | null)?.data) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
