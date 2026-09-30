/**
 * Provider-scoped concurrency caps for the video queue (ENG-205 U6 / KTD1).
 *
 * The drain used to count active jobs across ALL providers against one ceiling whose default
 * is BytePlus-keys × 200. Kling's account ceiling is 5 (trial) / 20 (Standard) — three orders
 * of magnitude below — so a shared counter would admit Kling rows whenever *total* activity
 * was under a few hundred, exactly the over-admission R9 warns about. Each provider now counts
 * only its own active rows against its own cap.
 *
 * Deliberate consequence, not a bug: BytePlus no longer shares its counter with DashScope and
 * Google activity, so it gains slightly more headroom than before (the old ceiling was global).
 * At a 200-per-key default against current DashScope volume the practical difference is
 * negligible, but it loosens a limit — MAX_GLOBAL_CONCURRENT_JOBS still bounds BytePlus alone.
 *
 * This is a shared module, not a kling-accounts.ts sibling: byteplus-accounts.ts exists to
 * rotate multiple keys, and Kling has exactly one. New providers add a case here.
 */

import { SupabaseClient } from '@supabase/supabase-js'
import { getMaxGlobalConcurrent } from '@/lib/ai/byteplus-accounts'

function parseIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const n = parseInt(raw, 10)
  return Number.isNaN(n) || n < 0 ? fallback : n
}

/**
 * Kling package concurrency. Default 5 = the trial package's ceiling, measured from the live
 * package record (Standard tiers carry 20 — raise the env var, not the code, on upgrade).
 * The limit is per account × model version × package type, shared across all API keys, and a
 * task holds its slot from `submitted` until completion INCLUDING failure.
 */
export function getKlingMaxConcurrent(): number {
  return parseIntEnv('KLING_MAX_CONCURRENT_JOBS', 5)
}

export function getFalKlingMaxConcurrent(): number {
  return parseIntEnv('FAL_KLING_MAX_CONCURRENT_JOBS', 20)
}

/**
 * The queue-admission cap for a provider, or null when the provider does not queue.
 *
 * - byteplus: the existing MAX_GLOBAL_CONCURRENT_JOBS ceiling (per-account splitting stays
 *   inside byteplus-accounts.ts).
 * - kling: the package ceiling above.
 * - dashscope: same ceiling as before the per-provider split (its real bound is the
 *   MAX_DASHSCOPE_PER_DRAIN pacing inside the drain, unchanged).
 * - google: null — Gemini is synchronous in-request and never enters the queue.
 */
export function getProviderConcurrencyCap(provider: string): number | null {
  switch (provider) {
    case 'byteplus': return getMaxGlobalConcurrent()
    case 'fal': return getFalKlingMaxConcurrent()
    case 'higgsfield': return 20
    case 'kling': return getKlingMaxConcurrent()
    case 'dashscope': return getMaxGlobalConcurrent()
    default: return null
  }
}

/**
 * Count active (slot-holding) rows per provider in one query. Returns null on query failure
 * so callers can fail closed (refuse admission) rather than admit into an unknown state.
 */
export async function countActiveByProvider(
  client: SupabaseClient
): Promise<Map<string, number> | null> {
  const { data, error } = await client
    .from('ai_video_generations')
    .select('provider')
    .in('status', ['processing', 'downloading'])

  if (error || !data) {
    console.error('[provider-concurrency] failed to count active jobs:', error?.message)
    return null
  }

  const counts = new Map<string, number>()
  for (const row of data) {
    const p = (row as { provider?: string | null }).provider
    if (typeof p === 'string') counts.set(p, (counts.get(p) ?? 0) + 1)
  }
  return counts
}
