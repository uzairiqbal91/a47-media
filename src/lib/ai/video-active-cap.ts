/**
 * The per-account "videos at once" limit (MAX_USER_CONCURRENT_JOBS, default 2).
 *
 * The video start route enforces it. ENG-2243: an ad automation reads it too, so a run that finds no
 * free slot waits and tries again instead of being dropped.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

/** On the route's 429 when the account is already making its limit of videos. */
export const VIDEO_ACTIVE_CAP_CODE = 'VIDEO_ACTIVE_CAP'

/** The statuses the route counts as "generating". */
export const ACTIVE_VIDEO_STATUSES = ['pending', 'processing', 'downloading'] as const

export function maxConcurrentVideos(env: Record<string, string | undefined> = process.env): number {
  const raw = env.MAX_USER_CONCURRENT_JOBS
  if (!raw) return 2
  const n = parseInt(raw, 10)
  return Number.isNaN(n) || n < 0 ? 2 : n
}

/** How many videos this account is making now, or null when the count could not be read. */
export async function countActiveVideos(client: SupabaseClient, publisherId: string): Promise<number | null> {
  const { count, error } = await client
    .from('ai_video_generations')
    .select('*', { count: 'exact', head: true })
    .eq('publisher_id', publisherId)
    .in('status', [...ACTIVE_VIDEO_STATUSES])
  if (error || count === null) return null
  return count
}
