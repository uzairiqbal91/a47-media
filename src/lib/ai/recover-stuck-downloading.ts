/**
 * ENG-1781 — recovery for video rows stuck in `downloading`.
 *
 * Pollers and webhooks claim a finished job processing → downloading, then write the CDN link.
 * If the function is killed between the two, or the write fails and the handler does not hand the
 * row back, nothing reads `downloading` again: the row never completes and keeps a provider slot.
 *
 * Handing it back to `processing` is safe. The poll crons ask the provider again and redo the
 * guarded completion, credits were taken at submit, and refunds are one-shot per row. The
 * status guard means a row that completed in the meantime is left alone.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { STUCK_DOWNLOADING_MS, STUCK_DOWNLOADING_PROVIDERS } from '@/lib/ai/video-generation-idle'

export async function recoverStuckDownloadingJobs(
  client: SupabaseClient,
  now: number = Date.now(),
): Promise<{ recovered: number }> {
  const { data, error } = await client
    .from('ai_video_generations')
    .update({ status: 'processing' })
    .in('provider', [...STUCK_DOWNLOADING_PROVIDERS])
    .eq('status', 'downloading')
    .not('external_task_id', 'is', null)
    .lt('updated_at', new Date(now - STUCK_DOWNLOADING_MS).toISOString())
    .select('id')
  if (error) {
    console.error('[recover-stuck-downloading] reset failed:', error.message)
    return { recovered: 0 }
  }
  const recovered = data?.length ?? 0
  if (recovered > 0) {
    console.warn('[recover-stuck-downloading] handed back to processing:', data?.map(row => row.id))
  }
  return { recovered }
}
