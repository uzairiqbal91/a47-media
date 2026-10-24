import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'

import { sortForReview, type AbuseWatchAccount, type AbuseWatchRate, type FlaggedAccount } from '@/lib/abuse-watch/flags'
import { showcaseStorageObjectPath } from '@/lib/dashboard/showcase-intake'

/**
 * ENG-1412: what the Abuse watch page reads. Counts come from `abuse_watch_accounts` /
 * `abuse_watch_hourly` (one SQL pass each, service role only); the log is the newest rows.
 */

export const ABUSE_WATCH_LOG_LIMIT = 300

/** Play links are private and short: a reviewer gets 10 minutes, then has to ask again. */
export const ABUSE_WATCH_PLAY_TTL_SECONDS = 600

const VIDEO_BUCKET = 'ai_videos'
const IMAGE_BUCKET = 'ai-generated-images'

/**
 * The stored object behind a generation, in our own buckets only. A video that only has a
 * provider URL is not playable here: that link is not ours to sign and may be public.
 */
export function abuseWatchMediaObject(
  kind: 'video' | 'image',
  row: { video_url?: string | null; image_url?: string | null; storage_path?: string | null },
): { bucket: string; path: string } | null {
  if (kind === 'video') {
    const path = showcaseStorageObjectPath(row.video_url, VIDEO_BUCKET)
    return path ? { bucket: VIDEO_BUCKET, path } : null
  }
  const path = row.storage_path?.trim() || showcaseStorageObjectPath(row.image_url, IMAGE_BUCKET)
  return path ? { bucket: IMAGE_BUCKET, path } : null
}

export type AbuseWatchGeneration = {
  id: string
  kind: 'video' | 'image'
  publisher_id: string
  created_at: string
  model: string | null
  status: string
  prompt: string | null
  error_message: string | null
  duration_sec: number | null
  credit_cost: number | null
  playable: boolean
}

export type AbuseWatchData = {
  accounts: FlaggedAccount[]
  hourly: AbuseWatchRate[]
  log: AbuseWatchGeneration[]
}

export async function loadAbuseWatch(service: SupabaseClient, days: number, now: Date = new Date()): Promise<AbuseWatchData> {
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString()
  const [accounts, hourly, videos, images] = await Promise.all([
    service.rpc('abuse_watch_accounts', { p_since: since }),
    service.rpc('abuse_watch_hourly', { p_since: since }),
    service
      .from('ai_video_generations')
      .select('id, publisher_id, created_at, model, status, prompt, error_message, duration_sec, credit_cost, video_url')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(ABUSE_WATCH_LOG_LIMIT),
    service
      .from('ai_image_generations')
      .select('id, publisher_id, created_at, model, status, prompt, error_message, image_url, storage_path')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(ABUSE_WATCH_LOG_LIMIT),
  ])
  for (const result of [accounts, hourly, videos, images]) {
    if (result.error) throw new Error(`Abuse watch read failed: ${result.error.message}`)
  }

  const flagged = sortForReview((accounts.data ?? []) as AbuseWatchAccount[], now.getTime())
  // The functions already leave staff out; the log keeps only accounts they returned.
  const watched = new Set(flagged.map((account) => account.publisher_id))
  const log: AbuseWatchGeneration[] = [
    ...(videos.data ?? []).map((row) => ({
      id: row.id,
      kind: 'video' as const,
      publisher_id: row.publisher_id,
      created_at: row.created_at,
      model: row.model,
      status: row.status,
      prompt: row.prompt,
      error_message: row.error_message,
      duration_sec: row.duration_sec,
      credit_cost: row.credit_cost,
      playable: abuseWatchMediaObject('video', row) !== null,
    })),
    ...(images.data ?? []).map((row) => ({
      id: row.id,
      kind: 'image' as const,
      publisher_id: row.publisher_id,
      created_at: row.created_at,
      model: row.model,
      status: row.status,
      prompt: row.prompt,
      error_message: row.error_message,
      duration_sec: null,
      credit_cost: null,
      playable: abuseWatchMediaObject('image', row) !== null,
    })),
  ]
    .filter((row) => watched.has(row.publisher_id))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, ABUSE_WATCH_LOG_LIMIT)

  const rate = ((hourly.data ?? []) as Array<{ hour: string; generations: number; from_new_accounts: number }>)
    .map(({ hour, generations, from_new_accounts }) => ({ start: new Date(hour).toISOString(), generations, from_new_accounts }))

  return { accounts: flagged, hourly: rate, log }
}
