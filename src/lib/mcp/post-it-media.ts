/**
 * Makes sure a post_it preview can open every file.
 * Videos use the existing reupload claim. An expired provider link is not downloaded again.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { persistProviderVideo } from '@/lib/storage/persist-provider-video'
import { reuploadRetryOpen } from '@/lib/storage/reupload-claim'
import { studioUrlForVendorFetch, VendorLinkSigningError } from '@/lib/storage/studio-signed-playback'
import type { ReadyPost } from '@/lib/mcp/post-it'
import {
  dedupeCarouselSlides,
  isExpiringProviderHost,
  POST_IT_MEDIA_GONE,
  POST_IT_PROVIDER_UNSAVED,
  POST_IT_VIDEO_SAVING,
  probeMediaUrl,
  providerLinkExpired,
} from '@/lib/mcp/post-it-policy'

export type PreparedMedia =
  | { ok: true; displayUrls: string[]; canonicalUrls: string[]; notes: string[] }
  | { ok: false; message: string }

type GenerationRow = {
  id: string
  video_url: string | null
  provider_video_url: string | null
  storage_path: string | null
  reupload_status: string | null
  completed_at: string | null
}

const GENERATION_COLUMNS = 'id, video_url, provider_video_url, storage_path, reupload_status, completed_at'

export async function preparePostMedia(
  service: SupabaseClient,
  post: ReadyPost,
  now: number,
): Promise<PreparedMedia> {
  const slides = dedupeCarouselSlides(post.mediaUrls)
  if (slides.urls.length === 0) return { ok: false, message: POST_IT_MEDIA_GONE }
  const displayUrls: string[] = []
  const canonicalUrls: string[] = []
  for (const url of slides.urls) {
    const opened = isExpiringProviderHost(url) || providerLinkExpired(url)
      ? await openProviderVideo(service, post, url, now)
      : await openStored(url)
    if (!opened.ok) return opened
    displayUrls.push(opened.display)
    canonicalUrls.push(opened.canonical)
  }
  return { ok: true, displayUrls, canonicalUrls, notes: slides.notes }
}

async function openStored(url: string): Promise<PreparedOne> {
  try {
    const signed = await studioUrlForVendorFetch(url)
    if (!(await probeMediaUrl(signed))) return { ok: false, message: POST_IT_MEDIA_GONE }
    return { ok: true, display: signed, canonical: url }
  } catch (error) {
    if (error instanceof VendorLinkSigningError) return { ok: false, message: POST_IT_MEDIA_GONE }
    throw error
  }
}

type PreparedOne =
  | { ok: true; display: string; canonical: string }
  | { ok: false; message: string }

async function openProviderVideo(
  service: SupabaseClient,
  post: ReadyPost,
  url: string,
  now: number,
): Promise<PreparedOne> {
  if (providerLinkExpired(url, now)) return { ok: false, message: POST_IT_MEDIA_GONE }
  const row = await loadGeneration(service, post, url)
  if (!row) {
    if (!(await probeMediaUrl(url))) return { ok: false, message: POST_IT_MEDIA_GONE }
    return { ok: false, message: POST_IT_PROVIDER_UNSAVED }
  }
  const owned = ownedVideoUrl(row)
  if (owned) return openStored(owned)
  const source = row.provider_video_url || row.video_url || url
  if (
    row.reupload_status === 'failed'
    || !reuploadRetryOpen(row.completed_at, now)
    || providerLinkExpired(source, now)
  ) {
    return { ok: false, message: POST_IT_MEDIA_GONE }
  }
  if (!(await probeMediaUrl(source))) return { ok: false, message: POST_IT_MEDIA_GONE }
  const saved = await persistProviderVideo(service, row.id)
  if (!saved.ok) {
    if (saved.reason === 'in progress') return { ok: false, message: POST_IT_VIDEO_SAVING }
    return { ok: false, message: POST_IT_MEDIA_GONE }
  }
  if (isExpiringProviderHost(saved.videoUrl) || providerLinkExpired(saved.videoUrl, now)) {
    return { ok: false, message: POST_IT_PROVIDER_UNSAVED }
  }
  const opened = await openStored(saved.videoUrl)
  if (!opened.ok) return opened
  return { ok: true, display: opened.display, canonical: saved.videoUrl }
}

function ownedVideoUrl(row: GenerationRow): string | null {
  if (row.reupload_status !== 'completed' || !row.storage_path) return null
  if (row.video_url && !isExpiringProviderHost(row.video_url)) return row.video_url
  return null
}

async function loadGeneration(
  service: SupabaseClient,
  post: ReadyPost,
  url: string,
): Promise<GenerationRow | null> {
  if (post.kind === 'ad_video') {
    const { data, error } = await service
      .from('ai_video_generations')
      .select(GENERATION_COLUMNS)
      .eq('id', post.id)
      .maybeSingle()
    if (error) throw new Error(error.message)
    return data as GenerationRow | null
  }
  const byProvider = await service
    .from('ai_video_generations')
    .select(GENERATION_COLUMNS)
    .eq('provider_video_url', url)
    .limit(1)
    .maybeSingle()
  if (byProvider.error) throw new Error(byProvider.error.message)
  if (byProvider.data) return byProvider.data as GenerationRow
  const byVideo = await service
    .from('ai_video_generations')
    .select(GENERATION_COLUMNS)
    .eq('video_url', url)
    .limit(1)
    .maybeSingle()
  if (byVideo.error) throw new Error(byVideo.error.message)
  return (byVideo.data as GenerationRow | null) ?? null
}
