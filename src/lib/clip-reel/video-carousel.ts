/**
 * ENG-1179 (A8) — a video carousel: slide 1 is a reel cut to 4:5 (1080×1350), slides 2+ are an
 * APPROVED carousel's images, posted to Instagram as one carousel (Post for Me takes mixed media;
 * Instagram crops every item to the first, so the video is 4:5 like the slides).
 *
 * The 4:5 cut is the reel's own branded video cropped to its feed-cover band, which the reel's
 * headline area already sits inside (`REEL_FEED_COVER_CROP`): no re-layout, no paid step. The piece
 * keeps the carousel's sources, class and caption, adds the reel's creator credits, and is a video
 * a person approves.
 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { SupabaseClient } from '@supabase/supabase-js'

import { CLIP_REEL_KIND, VIDEO_CAROUSEL_KIND, isMadeVideoKind } from '@/lib/content/agent-media-kinds'
import { formatPhotoCreditBlock, webPhotoCreditLines } from '@/lib/content/photo-credits'
import type { Source } from '@/lib/content/sources'
import { parseSupabaseVideoUrl } from '@/lib/storage/parseSupabaseVideoUrl'
import { ffmpegBinaryPath, probeMedia } from './compose-seventy-thirty'
import { createClipReelContentOutput, type ReelFootageProvenance } from './create-reel-output'
import { recordComposeCost } from './prepare-reel'
import { creditLine, type ReelPlatform } from './reel-copy'
import { pickCoverFrame } from './reel-cover'
import { REEL_FEED_COVER_CROP } from './reel-safe-zone'
import { withRenderSlot } from './render-gate'
import { deleteStoredReel, storeClipReel } from './store-reel'

const execFileAsync = promisify(execFile)

/** Instagram takes at most 10 items: the video and up to 9 slides. */
export const VIDEO_CAROUSEL_MAX_SLIDES = 9
const CROP_TIMEOUT_MS = 120_000
const DOWNLOAD_TIMEOUT_MS = 60_000
const MAX_REEL_BYTES = 200 * 1024 * 1024
/** Reels this old or newer are offered for a video carousel. */
export const VIDEO_CAROUSEL_REEL_DAYS = 14

/** The ffmpeg arguments that cut a 1080×1920 reel to its 4:5 feed band, sound kept. */
export function feedCropArgs(inPath: string, outPath: string): string[] {
  const { x, y, width, height } = REEL_FEED_COVER_CROP
  return [
    '-y', '-i', inPath,
    '-vf', `scale=1080:1920,crop=${width}:${height}:${x}:${y},setsar=1`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
    outPath,
  ]
}

/**
 * The reel caption's creator credit lines ("🎥 @handle on Instagram"), one per creator. An edited
 * caption that lost them falls back to the footage record: a third party's video is always credited.
 */
export function reelCreditLines(reelContent: unknown): string[] {
  const content = reelContent as { text?: unknown; footage?: { owner_handle?: unknown; platform?: unknown } } | null
  const text = typeof content?.text === 'string' ? content.text : ''
  const lines = [...new Set(text.split('\n').map((line) => line.trim()).filter((line) => line.startsWith('🎥 @')))]
  if (lines.length > 0) return lines
  const handle = content?.footage?.owner_handle
  const platform = content?.footage?.platform
  if (typeof handle !== 'string' || !handle.trim()) return []
  const known: ReelPlatform[] = ['instagram', 'tiktok', 'facebook', 'x', 'youtube']
  return [creditLine(handle, known.includes(platform as ReelPlatform) ? platform as ReelPlatform : 'instagram')]
}

/** The caption a video carousel posts with: the carousel's, its web photos' credits, then the video's creators. */
export function videoCarouselCaption(carouselCaption: string, photoCredits: string, reelCredits: string[]): string {
  let caption = carouselCaption.trimEnd()
  if (photoCredits && !caption.includes(photoCredits)) caption = `${caption}\n\n${photoCredits}`
  const missing = reelCredits.filter((line) => !caption.includes(line))
  return missing.length ? `${caption}\n\n${missing.join('\n')}` : caption
}

export interface VideoCarouselReelOption {
  id: string
  headline: string
  thumbnailUrl: string | null
  createdAt: string
}

/** The workspace's recent reels (finished, not rejected) a carousel can take as slide 1. */
export async function listVideoCarouselReels(service: SupabaseClient, workspaceId: string, now = new Date()): Promise<VideoCarouselReelOption[]> {
  const since = new Date(now.getTime() - VIDEO_CAROUSEL_REEL_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const { data } = await service
    .from('content_outputs')
    .select('id, content, created_at')
    .eq('client_workspace_id', workspaceId)
    .eq('content->>kind', CLIP_REEL_KIND)
    .eq('video_status', 'completed')
    .neq('review_status', 'rejected')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(20)
  return ((data ?? []) as Array<{ id: string; content: { headline?: unknown; thumbnail_url?: unknown } | null; created_at: string }>).map((row) => ({
    id: row.id,
    headline: typeof row.content?.headline === 'string' ? row.content.headline : 'Reel',
    thumbnailUrl: typeof row.content?.thumbnail_url === 'string' ? row.content.thumbnail_url : null,
    createdAt: row.created_at,
  }))
}

/** The reel's video, read to disk (our own storage; the bucket is private). */
async function readReelVideo(service: SupabaseClient, videoUrl: string, dest: string): Promise<boolean> {
  try {
    let buffer: Buffer
    if (videoUrl.includes('/storage/v1/object/')) {
      const { bucket, path } = parseSupabaseVideoUrl(videoUrl)
      const { data, error } = await service.storage.from(bucket).download(path)
      if (error || !data) return false
      buffer = Buffer.from(await data.arrayBuffer())
    } else {
      const res = await fetch(videoUrl, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
      if (!res.ok) return false
      buffer = Buffer.from(await res.arrayBuffer())
    }
    if (buffer.length === 0 || buffer.length > MAX_REEL_BYTES) return false
    await writeFile(dest, buffer)
    return true
  } catch {
    return false
  }
}

export type VideoCarouselOutcome = { ok: true; contentOutputId: string } | { ok: false; reason: string }

/** The carousel's checks, shared by the starting route and the maker: why it cannot take a video, or null. */
export function videoCarouselRefusal(carousel: { review_status: string; generated_image_urls: string[] | null; content?: unknown }): string | null {
  // A video we made (a reel, a slideshow, another video carousel) has no slides of its own to add.
  if (isMadeVideoKind((carousel.content as { kind?: unknown } | null)?.kind)) return 'Only a carousel can take a reel as slide 1.'
  if (carousel.review_status !== 'approved' && carousel.review_status !== 'published') return 'Only an approved carousel can take a video. Approve it first.'
  const slides = carousel.generated_image_urls ?? []
  if (slides.length === 0) return 'This carousel has no finished slides yet.'
  if (slides.length > VIDEO_CAROUSEL_MAX_SLIDES) return `Instagram takes 10 items, so a carousel of ${slides.length} slides has no room for a video. Use one of ${VIDEO_CAROUSEL_MAX_SLIDES} slides or fewer.`
  return null
}

export async function makeVideoCarousel(service: SupabaseClient, params: {
  workspaceId: string
  carouselId: string
  reelPieceId: string
  ownerUserId: string
}, deps: { run?: (args: string[], timeoutMs: number) => Promise<unknown> } = {}): Promise<VideoCarouselOutcome> {
  const [{ data: carouselRow, error: carouselError }, { data: reelRow, error: reelError }] = await Promise.all([
    service.from('content_outputs')
      .select('id, review_status, generated_image_urls, carousel_copy, sources, content_class, content, language')
      .eq('id', params.carouselId).eq('client_workspace_id', params.workspaceId).maybeSingle(),
    service.from('content_outputs')
      .select('id, review_status, video_url, video_status, content')
      .eq('id', params.reelPieceId).eq('client_workspace_id', params.workspaceId).maybeSingle(),
  ])
  if (carouselError || !carouselRow) return { ok: false, reason: 'That carousel could not be read.' }
  if (reelError || !reelRow) return { ok: false, reason: 'That reel could not be read.' }
  const carousel = carouselRow as { review_status: string; generated_image_urls: string[] | null; carousel_copy: { caption?: unknown; slides?: Array<{ content?: { headline?: unknown } }> } | null; sources: Source[] | null; content_class: string | null; content: { caption?: unknown; text?: unknown } | null; language?: string | null }
  const reel = reelRow as { review_status: string; video_url: string | null; video_status: string | null; content: { kind?: unknown; headline?: unknown; text?: unknown; footage?: ReelFootageProvenance & { platform?: 'instagram' | 'tiktok' | 'x' } } | null }
  const refusal = videoCarouselRefusal(carousel)
  if (refusal) return { ok: false, reason: refusal }
  if (reel.content?.kind !== CLIP_REEL_KIND || reel.video_status !== 'completed' || !reel.video_url || reel.review_status === 'rejected') {
    return { ok: false, reason: 'That reel is not a finished video.' }
  }
  const binary = ffmpegBinaryPath()
  if (!binary) return { ok: false, reason: 'The video tool is not available on this server.' }

  const workDir = await mkdtemp(join(tmpdir(), `video-carousel-${params.carouselId.slice(0, 8)}-`))
  let stored: Awaited<ReturnType<typeof storeClipReel>> | null = null
  try {
    const source = join(workDir, 'reel.mp4')
    if (!await readReelVideo(service, reel.video_url, source)) return { ok: false, reason: 'The reel\'s video could not be read.' }
    const out = join(workDir, 'feed.mp4')
    const startedAt = Date.now()
    await withRenderSlot(60_000, () => deps.run
      ? deps.run(feedCropArgs(source, out), CROP_TIMEOUT_MS)
      : execFileAsync(binary, feedCropArgs(source, out), { timeout: CROP_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 }))
    const probed = await probeMedia(out)
    if (probed.width !== REEL_FEED_COVER_CROP.width || probed.height !== REEL_FEED_COVER_CROP.height) {
      return { ok: false, reason: 'The 4:5 video came out the wrong size.' }
    }
    const cover = await pickCoverFrame(out, probed.durationSeconds ?? 0, workDir)
    stored = await storeClipReel({ serviceClient: service, ownerUserId: params.ownerUserId, reelId: randomUUID(), videoPath: out, stillBytes: cover?.png ?? null })

    const carouselCaption = [carousel.carousel_copy?.caption, carousel.content?.caption, carousel.content?.text].find((value): value is string => typeof value === 'string' && value.trim().length > 0) ?? ''
    // The carousel's own title (its cover slide), as the feed card names it; the reel's as a fallback.
    const coverHeadline = carousel.carousel_copy?.slides?.[0]?.content?.headline
    const headline = typeof coverHeadline === 'string' && coverHeadline.trim() ? coverHeadline.trim()
      : typeof reel.content?.headline === 'string' ? reel.content.headline : 'Video carousel'
    const footage = reel.content?.footage
    // A second click or tab may have made one while this one rendered: one per carousel at a time.
    const { data: already } = await service.from('content_outputs').select('id')
      .eq('client_workspace_id', params.workspaceId).eq('content->>video_carousel_of', params.carouselId).neq('review_status', 'rejected').limit(1)
    if ((already ?? []).length > 0) return { ok: false, reason: 'This carousel already has a video carousel in the feed.' }
    const created = await createClipReelContentOutput(service, {
      kind: VIDEO_CAROUSEL_KIND,
      workspaceId: params.workspaceId,
      ownerUserId: params.ownerUserId,
      headline,
      caption: videoCarouselCaption(carouselCaption, formatPhotoCreditBlock(webPhotoCreditLines(carousel.carousel_copy)), reelCreditLines(reel.content)),
      videoCarouselOf: { carouselId: params.carouselId, reelPieceId: params.reelPieceId },
      imageUrls: carousel.generated_image_urls ?? [],
      // The carousel's copy too: its slide checks (painted words, invented numbers, QA holds) gate this post as they gate the carousel's.
      carouselCopy: carousel.carousel_copy,
      // The carousel's own sources and class: its slides make the claims.
      sources: carousel.sources ?? [],
      contentClass: carousel.content_class,
      videoUrl: stored.videoUrl,
      thumbnailUrl: stored.thumbnailUrl,
      durationSeconds: probed.durationSeconds ?? 0,
      credit: '',
      // The footage's provenance travels with it: review checks a third party's video either way.
      footage: { source_post_url: footage?.source_post_url ?? null, owner_handle: footage?.owner_handle ?? '', licence_note: footage?.licence_note ?? null },
      ...(footage?.platform ? { platform: footage.platform } : {}),
      ...(cover ? { coverSeconds: cover.seconds } : {}),
      language: carousel.language ?? 'en',
    })
    if (!created.ok) return { ok: false, reason: 'The video carousel could not be saved.' }
    stored = null
    await recordComposeCost(service, {
      workspaceId: params.workspaceId,
      ownerUserId: params.ownerUserId,
      externalId: `${created.contentOutputId}:video-carousel-compose`,
      seconds: (Date.now() - startedAt) / 1000,
      planItemId: null,
      runId: created.runId,
      operation: 'video_carousel_compose',
    }).catch(() => undefined)
    return { ok: true, contentOutputId: created.contentOutputId }
  } catch (err) {
    console.error('[video-carousel] failed', { carouselId: params.carouselId, error: (err as Error).message })
    return { ok: false, reason: 'The video carousel could not be made.' }
  } finally {
    if (stored) await deleteStoredReel(service, stored).catch(() => undefined)
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
