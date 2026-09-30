import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-623 — cheap existence probes for minute video crons.
 *
 * poll-dashscope / poll-byteplus / poll-kling / ai-video-queue run every minute. Off-peak they
 * still projected dozens of columns (or `SELECT provider` / `SELECT *`) across the whole
 * `ai_video_generations` heap because every poll shape filters `status` without `publisher_id`.
 * `idx_ai_video_gens_rate_limit` leads with `publisher_id`, so those ticks seq-scan ~8k rows.
 *
 * These probes are `select id … limit 1`. They OVER-include: a false "has work" costs one full
 * tick; a false idle skip would strand a render or a refund. Probe errors fail OPEN toward work.
 */

const SETTLEMENT_STATUSES = ['pending', 'missing-usage', 'retryable-error'] as const
const GOOGLE_NONTERMINAL = ['pending', 'processing', 'downloading'] as const

async function probeExists(
  label: string,
  query: PromiseLike<{ data: Array<{ id?: string }> | null; error: { message: string } | null }>,
): Promise<boolean> {
  const { data, error } = await query
  if (error) {
    console.error(`[video-idle] ${label} probe failed:`, error.message)
    return true
  }
  return (data?.length ?? 0) > 0
}

/**
 * A Higgsfield customer copy claimed `downloading` and has not finished.
 * The minute check retries it. A false idle skip would leave the file at Higgsfield until it expires.
 */
export async function hasHiggsfieldCopyInFlight(client: SupabaseClient): Promise<boolean> {
  return probeExists(
    'higgsfield-downloading',
    client
      .from('ai_video_generations')
      .select('id')
      .eq('provider', 'higgsfield')
      .eq('status', 'downloading')
      .not('external_task_id', 'is', null)
      .limit(1),
  )
}

/** Processing rows with a provider task id — the poll crons' active set. */
export async function hasProviderProcessingPolls(
  client: SupabaseClient,
  providers: readonly string[],
): Promise<boolean> {
  if (providers.length === 0) return false
  const base = client
    .from('ai_video_generations')
    .select('id')
    .eq('status', 'processing')
    .not('external_task_id', 'is', null)
  const filtered = providers.length === 1
    ? base.eq('provider', providers[0])
    : base.in('provider', [...providers])
  return probeExists(`processing:${providers.join(',')}`, filtered.limit(1))
}

/** Completed rows still waiting on usage settlement (WAN 3 / Seedance 2.5). */
export async function hasUsageSettlementWork(
  client: SupabaseClient,
  model: string,
): Promise<boolean> {
  return probeExists(
    `settlement:${model}`,
    client
      .from('ai_video_generations')
      .select('id')
      .eq('model', model)
      .eq('status', 'completed')
      .in('usage_reconciliation_status', [...SETTLEMENT_STATUSES])
      .not('external_task_id', 'is', null)
      .limit(1),
  )
}

/** Unsubmitted queue rows the drain can admit. */
export async function hasPendingUnsubmittedJobs(client: SupabaseClient): Promise<boolean> {
  return probeExists(
    'pending',
    client
      .from('ai_video_generations')
      .select('id')
      .eq('status', 'pending')
      .is('external_task_id', null)
      .limit(1),
  )
}

/**
 * Any google row still non-terminal. Over-includes live Omni renders so recoverStuckGoogleJobs
 * can apply its own age / fallback_stage filter; skipping those would strand a killed request.
 */
export async function hasGoogleNonterminalJobs(client: SupabaseClient): Promise<boolean> {
  return probeExists(
    'google-nonterminal',
    client
      .from('ai_video_generations')
      .select('id')
      .eq('provider', 'google')
      .in('status', [...GOOGLE_NONTERMINAL])
      .limit(1),
  )
}

const REUPLOAD_ACTIVE = ['pending', 'uploading'] as const

/**
 * ENG-624 — ai-video-reupload has work: a pending/uploading transfer, or a DashScope failed
 * row still inside the 7-day URL-retry window.
 */
export async function hasReuploadWork(client: SupabaseClient, now: Date = new Date()): Promise<boolean> {
  const active = await probeExists(
    'reupload-active',
    client
      .from('ai_video_generations')
      .select('id')
      .in('reupload_status', [...REUPLOAD_ACTIVE])
      .limit(1),
  )
  if (active) return true

  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
  return probeExists(
    'reupload-dashscope-retry',
    client
      .from('ai_video_generations')
      .select('id')
      .eq('provider', 'dashscope')
      .eq('reupload_status', 'failed')
      .eq('status', 'completed')
      .not('external_task_id', 'is', null)
      .gt('completed_at', sevenDaysAgo)
      .limit(1),
  )
}
