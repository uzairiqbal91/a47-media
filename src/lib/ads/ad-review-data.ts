import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { formatPublisherDisplayName } from '@/lib/clients/publisher-display-name'
import { AI_VIDEO_BUCKET, VIDEO_SIGNED_TTL_SECONDS, signStudioObjectUrls, videoObjectPathForSign } from '@/lib/storage/studio-signed-playback'
import { AD_REVIEW_BRANDS, AD_VERDICTS, type AdReviewBrandCategory, type AdReviewRecord, type AdTestVideo, type AdVerdict } from './ad-review-view'

/**
 * ENG-1891 — reads the test ad videos (`ad_test_videos`) and Andre's reviews (`ad_reviews`) for the
 * staff-only Ad review page. Server only: call it with the service client AFTER the `is_staff` gate.
 * Videos play through signed links on the private `ai_videos` bucket that expire within an hour.
 */

const VIDEO_COLUMNS = [
  'id',
  'client_workspace_id',
  'brand_category',
  'template',
  'hook',
  'source_ad_item_id',
  'ai_check',
  'cost_usd',
  'created_at',
  'workspace:client_workspaces(name)',
  'source:ad_library_items(advertiser)',
  'generation:ai_video_generations(publisher_id, storage_path, storage_provider, video_url, duration_sec)',
].join(',')

/** 9 videos are planned; far above that, the page still reads the whole set. */
const MAX_VIDEOS = 500

type One<T> = T | T[] | null
const one = <T>(v: One<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : v)

interface DbVideo {
  id: string
  client_workspace_id: string
  brand_category: string
  template: string
  hook: string
  source_ad_item_id: string | null
  ai_check: unknown
  cost_usd: number | string | null
  created_at: string
  workspace: One<{ name: string | null }>
  source: One<{ advertiser: string | null }>
  generation: One<{
    publisher_id: string
    storage_path: string | null
    storage_provider: string | null
    video_url: string | null
    duration_sec: number | null
  }>
}

const num = (v: unknown): number | null => {
  if (v == null || v === '') return null
  const x = Number(v)
  return Number.isFinite(x) ? x : null
}

function toVideo(r: DbVideo): AdTestVideo | null {
  if (!(AD_REVIEW_BRANDS as readonly string[]).includes(r.brand_category)) return null
  const gen = one(r.generation)
  return {
    id: r.id,
    workspaceId: r.client_workspace_id,
    workspaceName: one(r.workspace)?.name ?? null,
    category: r.brand_category as AdReviewBrandCategory,
    template: r.template,
    hook: r.hook,
    sourceAdId: r.source_ad_item_id,
    sourceAdvertiser: one(r.source)?.advertiser ?? null,
    aiCheck: r.ai_check,
    costUsd: num(r.cost_usd),
    createdAt: r.created_at,
    videoPath: gen ? videoObjectPathForSign(gen) : null,
    durationSec: num(gen?.duration_sec),
  }
}

export async function loadTestVideos(service: SupabaseClient): Promise<AdTestVideo[]> {
  const { data, error } = await service
    .from('ad_test_videos')
    .select(VIDEO_COLUMNS)
    .order('created_at', { ascending: true })
    .limit(MAX_VIDEOS)
  if (error) throw new Error(`ad_test_videos: ${error.message}`)
  return ((data ?? []) as unknown as DbVideo[]).map(toVideo).filter((v): v is AdTestVideo => v !== null)
}

export async function loadTestVideo(service: SupabaseClient, id: string): Promise<AdTestVideo | null> {
  const { data, error } = await service.from('ad_test_videos').select(VIDEO_COLUMNS).eq('id', id).maybeSingle()
  if (error) throw new Error(`ad_test_videos: ${error.message}`)
  return data ? toVideo(data as unknown as DbVideo) : null
}

interface DbReview {
  id: string
  ad_test_video_id: string
  verdict: string
  stop_scrolling: boolean
  comment: string | null
  reviewer_id: string | null
  created_at: string
}

async function reviewerNames(service: SupabaseClient, ids: string[]): Promise<Map<string, string | null>> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return new Map()
  const { data } = await service.from('publishers').select('id, display_name, name').in('id', unique)
  return new Map(
    ((data ?? []) as Array<{ id: string; display_name: string | null; name: string | null }>).map((p) => [
      p.id,
      formatPublisherDisplayName(p) || null,
    ]),
  )
}

/** Reviews, newest first. Pass a video id for one video's reviews, or none for every video. */
export async function loadReviews(service: SupabaseClient, videoId?: string): Promise<Array<AdReviewRecord & { videoId: string }>> {
  let q = service
    .from('ad_reviews')
    .select('id, ad_test_video_id, verdict, stop_scrolling, comment, reviewer_id, created_at')
    .order('created_at', { ascending: false })
    .limit(1000)
  if (videoId) q = q.eq('ad_test_video_id', videoId)
  const { data, error } = await q
  if (error) throw new Error(`ad_reviews: ${error.message}`)
  const rows = ((data ?? []) as DbReview[]).filter((r) => (AD_VERDICTS as readonly string[]).includes(r.verdict))
  const names = await reviewerNames(service, rows.flatMap((r) => (r.reviewer_id ? [r.reviewer_id] : [])))
  return rows.map((r) => ({
    id: r.id,
    videoId: r.ad_test_video_id,
    verdict: r.verdict as AdVerdict,
    stopScrolling: r.stop_scrolling,
    comment: r.comment ?? '',
    reviewerName: r.reviewer_id ? (names.get(r.reviewer_id) ?? null) : null,
    createdAt: r.created_at,
  }))
}

/** The newest review per video: that is the video's verdict. */
export function latestReviewByVideo(reviews: Array<AdReviewRecord & { videoId: string }>): Map<string, AdReviewRecord> {
  const out = new Map<string, AdReviewRecord>()
  for (const r of reviews) if (!out.has(r.videoId)) out.set(r.videoId, r)
  return out
}

/** Signed links (1 hour) for the videos' files. A path that can't be signed is left out. */
export function signTestVideos(service: SupabaseClient, videos: AdTestVideo[]): Promise<Map<string, string>> {
  const paths = videos.map((v) => v.videoPath).filter((p): p is string => Boolean(p))
  return signStudioObjectUrls(service, AI_VIDEO_BUCKET, paths, VIDEO_SIGNED_TTL_SECONDS)
}
