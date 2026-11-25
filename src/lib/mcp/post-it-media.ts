/**
 * Makes sure a post_it preview can open every file.
 * Videos use the existing reupload claim. An expired provider link is not downloaded again.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { brandImageGenerationId } from '@/lib/content/agent-media-kinds'
import { deriveFeedRenderState, paintProgressFrom } from '@/lib/content/feed-image-status'
import { IN_FLIGHT_RUN_STATUSES } from '@/lib/content/graphics-queue-status'
import { persistProviderVideo } from '@/lib/storage/persist-provider-video'
import { reuploadRetryOpen } from '@/lib/storage/reupload-claim'
import { studioUrlForVendorFetch, VendorLinkSigningError } from '@/lib/storage/studio-signed-playback'
import type { ReadyPost } from '@/lib/mcp/post-it'
import {
  dedupeCarouselSlides,
  isExpiringProviderHost,
  postMediaBlock,
  POST_IT_MEDIA_GONE,
  POST_IT_MEDIA_MAKING,
  POST_IT_PROVIDER_UNSAVED,
  POST_IT_VIDEO_SAVING,
  probeMediaUrl,
  providerLinkExpired,
  type PostMediaRender,
} from '@/lib/mcp/post-it-policy'
import { isForeignPieceLink } from '@/lib/storage/owned-media-url'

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

function slideTotal(structure: unknown): number | null {
  const total = (structure as { total_slides?: unknown } | null)?.total_slides
  return typeof total === 'number' && Number.isFinite(total) && total > 0 ? total : null
}

async function contentFinish(
  service: SupabaseClient,
  post: ReadyPost,
): Promise<{ videoStatus: string | null; render: PostMediaRender } | null> {
  if (post.kind !== 'content_output') {
    return {
      videoStatus: null,
      render: {
        state: 'failed',
        renderedSlides: post.mediaUrls.length,
        expectedSlides: null,
        renderInFlight: false,
      },
    }
  }
  const { data, error } = await service
    .from('content_outputs')
    .select('video_status, created_at, run_id, generated_image_urls, carousel_structure, content')
    .eq('id', post.id)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const row = (data ?? null) as Record<string, unknown> | null
  if (!row) {
    return {
      videoStatus: null,
      render: { state: 'unknown', renderedSlides: 0, expectedSlides: null, renderInFlight: false },
    }
  }
  // ENG-2202 — a brand picture is a finished file, never rendered: it is ready once its one image is there.
  if (brandImageGenerationId(row.content)) {
    const count = Array.isArray(row.generated_image_urls) ? row.generated_image_urls.length : 0
    return {
      videoStatus: null,
      render: { state: count > 0 ? 'ready' : 'unknown', renderedSlides: count, expectedSlides: null, renderInFlight: false },
    }
  }
  const runId = typeof row.run_id === 'string' ? row.run_id : null
  const [variants, run] = await Promise.all([
    service
      .from('content_render_variants')
      .select('status, image_urls, is_selected, paint_progress:render_metadata->paint_progress')
      .eq('content_output_id', post.id),
    runId
      ? service.from('runs').select('status').eq('id', runId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ])
  if (variants.error) throw new Error(variants.error.message)
  if (run.error) throw new Error(run.error.message)
  const published = Array.isArray(row.generated_image_urls)
    ? row.generated_image_urls.filter((url) => typeof url === 'string' && url.trim()).length
    : 0
  const createdAt = typeof row.created_at === 'string' ? Date.parse(row.created_at) : Number.NaN
  const runStatus = (run.data as { status?: unknown } | null)?.status
  const variantRows = ((variants.data ?? []) as Array<Record<string, unknown>>).map((variant) => ({
    status: typeof variant.status === 'string' ? variant.status : '',
    imageCount: Array.isArray(variant.image_urls) ? variant.image_urls.length : 0,
    isSelected: variant.is_selected === true,
    paintedCount: paintProgressFrom(variant.paint_progress)?.done ?? 0,
  }))
  const derived = deriveFeedRenderState(
    variantRows,
    slideTotal(row.carousel_structure),
    {
      inFlight: typeof runStatus === 'string' && IN_FLIGHT_RUN_STATUSES.has(runStatus),
      rowAgeMs: Number.isNaN(createdAt) ? null : Date.now() - createdAt,
    },
    published,
  )
  return {
    videoStatus: typeof row.video_status === 'string' ? row.video_status : null,
    render: {
      ...derived,
      renderInFlight: variantRows.some((variant) => variant.status === 'queued' || variant.status === 'rendering'),
    },
  }
}

/** Who made the piece: its run's publisher, whose folder its Studio files must be in. */
async function pieceMaker(service: SupabaseClient, outputId: string): Promise<string | null> {
  const piece = await service.from('content_outputs').select('run_id').eq('id', outputId).maybeSingle()
  if (piece.error) throw new Error(piece.error.message)
  const runId = (piece.data as { run_id?: string | null } | null)?.run_id
  if (!runId) return null
  const run = await service.from('runs').select('publisher_id').eq('id', runId).maybeSingle()
  if (run.error) throw new Error(run.error.message)
  return (run.data as { publisher_id?: string | null } | null)?.publisher_id ?? null
}

/** ENG-2367: a piece's row is its maker's to edit, and the links below are signed, so a Studio file must be the maker's. */
async function namesAnotherPersonsFile(service: SupabaseClient, post: ReadyPost, urls: readonly string[]): Promise<boolean> {
  if (post.kind !== 'content_output' || !urls.some((url) => isForeignPieceLink(url, null, post.id))) return false
  const maker = await pieceMaker(service, post.id)
  return urls.some((url) => isForeignPieceLink(url, maker, post.id))
}

export async function preparePostMedia(
  service: SupabaseClient,
  post: ReadyPost,
  now: number,
): Promise<PreparedMedia> {
  const slides = dedupeCarouselSlides(post.mediaUrls)
  const finish = await contentFinish(service, post)
  const block = postMediaBlock({
    urlCount: slides.urls.length,
    videoStatus: finish?.videoStatus,
    render: finish?.render,
  })
  if (block === 'making') return { ok: false, message: POST_IT_MEDIA_MAKING }
  if (block === 'gone' || slides.urls.length === 0) return { ok: false, message: POST_IT_MEDIA_GONE }
  if (await namesAnotherPersonsFile(service, post, slides.urls)) return { ok: false, message: POST_IT_MEDIA_GONE }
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
