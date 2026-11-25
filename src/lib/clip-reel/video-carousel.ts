/**
 * ENG-1179 (A8) — a video carousel: slide 1 is a reel cut to the carousel's shape, slides 2+ are an
 * APPROVED carousel's images, posted to Instagram as one carousel (Post for Me takes mixed media;
 * Instagram crops every item to the first, so the video is the slides' shape). ENG-1591 — that shape
 * is 4:5 (1080×1350). A deck painted 3:4 (1080×1440) still cuts to that taller band.
 *
 * The cut is the reel's own branded video cropped to a centred band, which holds the reel's 4:5
 * feed-cover band (`REEL_FEED_COVER_CROP`) that its headline area already sits inside: no re-layout,
 * no paid step. The piece
 * keeps the carousel's sources, class and caption, adds the reel's creator credits, and is a video
 * a person approves.
 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'

import { CLIP_REEL_KIND, VIDEO_CAROUSEL_KIND, isMadeVideoKind } from '@/lib/content/agent-media-kinds'
import { CAROUSEL_3_4_RENDER_HEIGHT, CAROUSEL_RENDER_HEIGHT, CAROUSEL_RENDER_WIDTH, snapCarouselFrameHeight } from '@/lib/content/carousel-render-contract'
import { downloadStoredImageAsBase64 } from '@/lib/storage/stored-picture-fetch'
import { readVariantCanvas } from '@/lib/content/variant-canvas'
import { aiPictureCaptionLines, formatPhotoCreditBlock, webPhotoCreditLines } from '@/lib/content/photo-credits'
import type { Source } from '@/lib/content/sources'
import { safeFetch } from '@/lib/net/safe-fetch'
import { ffmpegBinaryPath, probeMedia } from './compose-seventy-thirty'
import { createClipReelContentOutput, type ReelFootageProvenance } from './create-reel-output'
import { fetchKeptSource, recordComposeCost } from './prepare-reel'
import { creditLine, type ReelPlatform } from './reel-copy'
import { pickCoverFrame } from './reel-cover'
import type { KeepClearBand, OwnLogoCorner } from './brand-reel-layout'
import { getCandidate } from './candidate-store'
import { cropClip, planPatches, shiftBands, withoutPatched, type ClutterPatch } from './clean-copy'
import { CAN_TAKE_VIDEO, VIDEO_CAROUSEL_MAX_SLIDES } from './video-carousel-source'
import { loadReelBranding } from './reel-brand'
import { plannerTemplateFor } from './reel-style-recipe'
import { resolveReelStyle } from './reel-style-store'
import { renderBrandReel } from './render-brand-reel'
import { MORNING_VIDEO_CAROUSEL_OPERATION } from './video-budget'
import { REEL_FEED_COVER_CROP, type ReelBox } from './reel-safe-zone'
import { withRenderSlot } from './render-gate'
import { deleteStoredReel, storeClipReel } from './store-reel'
import { backgroundWorkGate, chargeBackgroundWork, type WorkspaceBilling } from '@/lib/usage/workspace-billing'
import { PIECE_CENTS } from '@/lib/usage/prices'
import { renderKitVideoPage } from './kit-video-page'
import { cleanFromBands, morningVideoKitsEnabled, ownTextRows } from './morning-kit'
import { transcribeReelWindow, type SpokenWord } from './reel-subtitles'
import { burnedInWordRows, ownTextShowing, showsBurnedInWords, type ClutterItem, type SubtitleBand, type TimedBand } from './reel-watch'
import { VIDEO_CANVAS, kitPageFor } from './video-kit'
import { resolveVideoKit } from './video-kit-store'
import { videoCoverKitForRun } from '@/lib/brand/style-set-video-cover'
import { pieceVideoSource, type PieceVideoSource } from '@/lib/storage/sign-ai-video-urls'

const execFileAsync = promisify(execFile)

/** Instagram's limit for one video slide of a carousel. */
const CAROUSEL_SLIDE_MAX_SECONDS = 60
const CROP_TIMEOUT_MS = 120_000
/** ENG-1198 — the morning maker's slot (the cron route runs for 300 s). */
const SLOT_MS = 270_000
const STORE_NEEDS_MS = 25_000
const MIN_CUT_MS = 15_000
const CUT_AND_STORE_NEEDS_MS = STORE_NEEDS_MS + MIN_CUT_MS
const RENDER_NEEDS_MS = 45_000
const DOWNLOAD_TIMEOUT_MS = 60_000
const MAX_REEL_BYTES = 200 * 1024 * 1024
/** Reels this old or newer are offered for a video carousel. */
export const VIDEO_CAROUSEL_REEL_DAYS = 14

/**
 * Slide 1's band of a 1080×1920 reel for a new carousel: the 4:5 feed band.
 * A deck stored at 3:4 still uses the taller band, centred on that same feed band.
 */
export const VIDEO_CAROUSEL_REEL_CROP: ReelBox = {
  x: 0,
  y: REEL_FEED_COVER_CROP.y - (CAROUSEL_RENDER_HEIGHT - REEL_FEED_COVER_CROP.height) / 2,
  width: CAROUSEL_RENDER_WIDTH,
  height: CAROUSEL_RENDER_HEIGHT,
}

export const VIDEO_CAROUSEL_3_4_REEL_CROP: ReelBox = {
  x: 0,
  y: REEL_FEED_COVER_CROP.y - (CAROUSEL_3_4_RENDER_HEIGHT - REEL_FEED_COVER_CROP.height) / 2,
  width: CAROUSEL_RENDER_WIDTH,
  height: CAROUSEL_3_4_RENDER_HEIGHT,
}

const ENCODE_ARGS = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart']

/**
 * The ffmpeg arguments that cut a 1080×1920 reel to the carousel's band, sound kept.
 * A new 4:5 carousel uses the feed band. A deck stored at 3:4 uses the taller band, so those slides are not cut down to 4:5 here.
 */
export function feedCropArgs(inPath: string, outPath: string, carouselHeight: number = CAROUSEL_RENDER_HEIGHT): string[] {
  const box = carouselHeight === CAROUSEL_3_4_RENDER_HEIGHT ? VIDEO_CAROUSEL_3_4_REEL_CROP : VIDEO_CAROUSEL_REEL_CROP
  const { x, y, width, height } = box
  return ['-y', '-i', inPath, '-vf', `scale=1080:1920,crop=${width}:${height}:${x}:${y},setsar=1`, ...ENCODE_ARGS, outPath]
}

/**
 * The height of the carousel's slides (at 1080 wide): read off its first slide, which is
 * what Instagram will show; when that cannot be read, its selected render's saved size
 * (1440 for a stored 3:4 deck, 1350 when no size was saved).
 */
async function carouselSlideHeight(service: SupabaseClient, carouselId: string, firstSlideUrl: string | undefined): Promise<number> {
  // ENG-588 — the carousel's own `A47` slide, read with the service client.
  const slide = firstSlideUrl ? await downloadStoredImageAsBase64(firstSlideUrl) : null
  if (slide) {
    const meta = await sharp(Buffer.from(slide.base64, 'base64')).metadata().catch(() => null)
    if (meta?.width && meta.height) return snapToCarouselHeight((CAROUSEL_RENDER_WIDTH * meta.height) / meta.width)
  }
  const { data } = await service.from('content_render_variants')
    .select('render_metadata')
    .eq('content_output_id', carouselId)
    .eq('is_selected', true)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return snapCarouselFrameHeight(readVariantCanvas((data as { render_metadata?: Record<string, unknown> | null } | null)?.render_metadata).height)
}

/** The two carousel shapes there are: the new 4:5 (1350) and a stored 3:4 deck (1440). */
function snapToCarouselHeight(height: number): number {
  return snapCarouselFrameHeight(height)
}

/**
 * ENG-1591 — a styled video page is drawn 4:5 (the brand's carousel video style; all-video carousels
 * stay 4:5). Opening a 3:4 carousel it is made 1080×1440 with nothing cut or squashed: the page sits
 * whole in the middle, and the 45 rows above and below show a blurred copy of the page behind it.
 */
export function styledPageToCarouselArgs(
  inPath: string,
  outPath: string,
  carouselHeight: number = CAROUSEL_3_4_RENDER_HEIGHT,
): string[] {
  const { width, height } = VIDEO_CANVAS.carousel
  const top = (carouselHeight - height) / 2
  const filter = `scale=${width}:${height},setsar=1,split[page][back];`
    + `[back]scale=${CAROUSEL_RENDER_WIDTH}:${carouselHeight},boxblur=24:2[blur];`
    + `[blur][page]overlay=0:${top},setsar=1`
  return ['-y', '-i', inPath, '-filter_complex', filter, ...ENCODE_ARGS, outPath]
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

/**
 * The caption a video carousel posts with: the carousel's, its web photos' credits, then the video's
 * creators. ENG-1358 — and "Some images are AI-generated." once (`aiPictureLines`), after the photo
 * credits, when the carousel's slides carry a photo-style AI picture.
 */
export function videoCarouselCaption(carouselCaption: string, photoCredits: string, reelCredits: string[], aiPictureLines: string[] = []): string {
  let caption = carouselCaption.trimEnd()
  if (photoCredits && !caption.includes(photoCredits)) caption = `${caption}\n\n${photoCredits}`
  const aiMissing = aiPictureLines.filter((line) => !caption.includes(line))
  if (aiMissing.length) caption = `${caption}${photoCredits && caption.endsWith(photoCredits) ? '\n' : '\n\n'}${aiMissing.join('\n')}`
  const missing = reelCredits.filter((line) => !caption.includes(line))
  return missing.length ? `${caption}\n\n${missing.join('\n')}` : caption
}

export interface VideoCarouselReelOption {
  id: string
  headline: string
  thumbnailUrl: string | null
  createdAt: string
  /** The reel's run: whose folder its poster may be signed from. Never sent to the browser. */
  runId?: string | null
}

/** The workspace's recent reels (finished, not rejected) a carousel can take as slide 1. */
export async function listVideoCarouselReels(service: SupabaseClient, workspaceId: string, now = new Date()): Promise<VideoCarouselReelOption[]> {
  const since = new Date(now.getTime() - VIDEO_CAROUSEL_REEL_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const { data } = await service
    .from('content_outputs')
    .select('id, run_id, content, created_at')
    .eq('client_workspace_id', workspaceId)
    .eq('content->>kind', CLIP_REEL_KIND)
    .eq('video_status', 'completed')
    .neq('review_status', 'rejected')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(20)
  return ((data ?? []) as Array<{ id: string; run_id?: string | null; content: { headline?: unknown; thumbnail_url?: unknown } | null; created_at: string }>).map((row) => ({
    id: row.id,
    runId: row.run_id ?? null,
    headline: typeof row.content?.headline === 'string' ? row.content.headline : 'Reel',
    thumbnailUrl: typeof row.content?.thumbnail_url === 'string' ? row.content.thumbnail_url : null,
    createdAt: row.created_at,
  }))
}

/** The reel's video, read to disk (our own storage; the bucket is private). An outside address is fetched with the public-address checks. */
async function readReelVideo(service: SupabaseClient, source: PieceVideoSource, dest: string): Promise<boolean> {
  try {
    let buffer: Buffer
    if (source.kind === 'storage') {
      const { data, error } = await service.storage.from(source.bucket).download(source.path)
      if (error || !data) return false
      buffer = Buffer.from(await data.arrayBuffer())
    } else {
      const res = await safeFetch(source.url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) }, { connectTimeIpCheck: true })
      if (!res.ok || Number(res.headers.get('content-length') ?? 0) > MAX_REEL_BYTES) return false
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
  // ENG-1215 — a carousel still waiting for review may take one too: approving the video carousel
  // approves it as well, after its own checks (`carouselApprovedWithVideo`).
  if (!CAN_TAKE_VIDEO.includes(carousel.review_status)) return 'This carousel was rejected, so it cannot take a video.'
  const slides = carousel.generated_image_urls ?? []
  if (slides.length === 0) return 'This carousel has no finished slides yet.'
  if (slides.length > VIDEO_CAROUSEL_MAX_SLIDES) return `Instagram takes 10 items, so a carousel of ${slides.length} slides has no room for a video. Use one of ${VIDEO_CAROUSEL_MAX_SLIDES} slides or fewer.`
  return null
}

type CarouselRow = { run_id?: string | null; review_status: string; generated_image_urls: string[] | null; carousel_copy: { caption?: unknown; slides?: Array<{ content?: { headline?: unknown } }> } | null; sources: Source[] | null; content_class: string | null; content: { caption?: unknown; text?: unknown; kind?: unknown } | null; language?: string | null }

async function readCarousel(service: SupabaseClient, workspaceId: string, carouselId: string): Promise<CarouselRow | null> {
  const { data, error } = await service.from('content_outputs')
    .select('id, run_id, review_status, generated_image_urls, carousel_copy, sources, content_class, content, language')
    .eq('id', carouselId).eq('client_workspace_id', workspaceId).maybeSingle()
  return error ? null : (data as CarouselRow | null)
}

/** The carousel's own title (its cover slide), as the feed card names it. */
function carouselHeadline(carousel: CarouselRow): string | null {
  const cover = carousel.carousel_copy?.slides?.[0]?.content?.headline
  return typeof cover === 'string' && cover.trim() ? cover.trim() : null
}

async function alreadyHasVideoCarousel(service: SupabaseClient, workspaceId: string, carouselId: string): Promise<boolean> {
  const { data } = await service.from('content_outputs').select('id')
    .eq('client_workspace_id', workspaceId).eq('content->>video_carousel_of', carouselId).neq('review_status', 'rejected').limit(1)
  return (data ?? []).length > 0
}

/**
 * The shared second half: a branded 9:16 video on disk, cut to the carousel's frame, then stored
 * as the video carousel piece. A new carousel is 4:5. A stored 3:4 deck stays 1440.
 */
async function saveVideoCarousel(service: SupabaseClient, params: {
  workspaceId: string
  carouselId: string
  carousel: CarouselRow
  ownerUserId: string
  /** The branded 9:16 reel on disk. */
  reelPath: string
  workDir: string
  headlineFallback: string
  credits: string[]
  footage: ReelFootageProvenance
  platform?: 'instagram' | 'tiktok' | 'x' | 'youtube'
  reelPieceId: string | null
  planItemId: string | null
  operation: string
  startedAt: number
  run?: (args: string[], timeoutMs: number) => Promise<unknown>
  /** What is left of the slot (the cut, the store and the piece must fit). Unbounded when absent. */
  timeLeft?: () => number
  /** The video is already a 4:5 page. A new carousel keeps it. A stored 3:4 deck pads it to 1440. */
  feedReady?: boolean
}): Promise<VideoCarouselOutcome> {
  const left = params.timeLeft ?? (() => Number.POSITIVE_INFINITY)
  const binary = ffmpegBinaryPath()
  if (!binary) return { ok: false, reason: 'The video tool is not available on this server.' }
  let stored: Awaited<ReturnType<typeof storeClipReel>> | null = null
  try {
    const height = await carouselSlideHeight(service, params.carouselId, params.carousel.generated_image_urls?.[0])
    const keepPage = params.feedReady === true && height === CAROUSEL_RENDER_HEIGHT
    const out = keepPage ? params.reelPath : join(params.workDir, 'feed.mp4')
    const args = params.feedReady
      ? styledPageToCarouselArgs(params.reelPath, out, height)
      : feedCropArgs(params.reelPath, out, height)
    // The cut waits for a slot only while it still leaves itself and the store their time.
    const cut = keepPage || await withRenderSlot(Math.max(0, Math.min(60_000, left() - CUT_AND_STORE_NEEDS_MS)), async () => {
      const timeout = Math.min(CROP_TIMEOUT_MS, left() - STORE_NEEDS_MS)
      if (timeout < MIN_CUT_MS) return false
      await (params.run ? params.run(args, timeout) : execFileAsync(binary, args, { timeout, maxBuffer: 8 * 1024 * 1024 }))
      return true
    })
    if (!cut) return { ok: false, reason: 'There was no time left to make the video carousel.' }
    const probed = await probeMedia(out)
    if (probed.width !== CAROUSEL_RENDER_WIDTH || probed.height !== height) {
      return { ok: false, reason: 'The video came out the wrong size for the carousel.' }
    }
    const cover = await pickCoverFrame(out, probed.durationSeconds ?? 0, params.workDir)
    stored = await storeClipReel({ serviceClient: service, ownerUserId: params.ownerUserId, reelId: randomUUID(), videoPath: out, stillBytes: cover?.png ?? null })
    const carousel = params.carousel
    const carouselCaption = [carousel.carousel_copy?.caption, carousel.content?.caption, carousel.content?.text].find((value): value is string => typeof value === 'string' && value.trim().length > 0) ?? ''
    // A second click, tab or approval may have made one while this one rendered: one per carousel at a time.
    if (await alreadyHasVideoCarousel(service, params.workspaceId, params.carouselId)) return { ok: false, reason: 'This carousel already has a video carousel in the feed.' }
    const created = await createClipReelContentOutput(service, {
      kind: VIDEO_CAROUSEL_KIND,
      workspaceId: params.workspaceId,
      ownerUserId: params.ownerUserId,
      headline: carouselHeadline(carousel) ?? params.headlineFallback,
      caption: videoCarouselCaption(carouselCaption, formatPhotoCreditBlock(webPhotoCreditLines(carousel.carousel_copy)), params.credits, aiPictureCaptionLines(carousel.carousel_copy)),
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
      footage: params.footage,
      ...(params.platform ? { platform: params.platform } : {}),
      ...(cover ? { coverSeconds: cover.seconds } : {}),
      language: carousel.language ?? 'en',
      carouselFrameHeight: height,
    })
    if (!created.ok) return { ok: false, reason: 'The video carousel could not be saved.' }
    stored = null
    await recordComposeCost(service, {
      workspaceId: params.workspaceId,
      ownerUserId: params.ownerUserId,
      externalId: `${created.contentOutputId}:video-carousel-compose`,
      seconds: (Date.now() - params.startedAt) / 1000,
      planItemId: params.planItemId,
      runId: created.runId,
      operation: params.operation,
    }).catch(() => undefined)
    return { ok: true, contentOutputId: created.contentOutputId }
  } finally {
    if (stored) await deleteStoredReel(service, stored).catch(() => undefined)
  }
}

export async function makeVideoCarousel(service: SupabaseClient, params: {
  workspaceId: string
  carouselId: string
  reelPieceId: string
  ownerUserId: string
}, deps: { run?: (args: string[], timeoutMs: number) => Promise<unknown> } = {}): Promise<VideoCarouselOutcome> {
  const [carousel, { data: reelRow, error: reelError }] = await Promise.all([
    readCarousel(service, params.workspaceId, params.carouselId),
    service.from('content_outputs')
      .select('id, run_id, review_status, video_url, video_status, content')
      .eq('id', params.reelPieceId).eq('client_workspace_id', params.workspaceId).maybeSingle(),
  ])
  if (!carousel) return { ok: false, reason: 'That carousel could not be read.' }
  if (reelError || !reelRow) return { ok: false, reason: 'That reel could not be read.' }
  const reel = reelRow as { run_id?: string | null; review_status: string; video_url: string | null; video_status: string | null; content: { kind?: unknown; headline?: unknown; text?: unknown; footage?: ReelFootageProvenance & { platform?: 'instagram' | 'tiktok' | 'x' | 'youtube' } } | null }
  const refusal = videoCarouselRefusal(carousel)
  if (refusal) return { ok: false, reason: refusal }
  if (reel.content?.kind !== CLIP_REEL_KIND || reel.video_status !== 'completed' || !reel.video_url || reel.review_status === 'rejected') {
    return { ok: false, reason: 'That reel is not a finished video.' }
  }
  if (!ffmpegBinaryPath()) return { ok: false, reason: 'The video tool is not available on this server.' }

  const workDir = await mkdtemp(join(tmpdir(), `video-carousel-${params.carouselId.slice(0, 8)}-`))
  try {
    const source = join(workDir, 'reel.mp4')
    const from = await pieceVideoSource(service, { url: reel.video_url, outputId: params.reelPieceId, runId: reel.run_id })
    if (!from || !await readReelVideo(service, from, source)) return { ok: false, reason: 'The reel\'s video could not be read.' }
    const footage = reel.content?.footage
    return await saveVideoCarousel(service, {
      workspaceId: params.workspaceId,
      carouselId: params.carouselId,
      carousel,
      ownerUserId: params.ownerUserId,
      reelPath: source,
      workDir,
      headlineFallback: typeof reel.content?.headline === 'string' ? reel.content.headline : 'Video carousel',
      credits: reelCreditLines(reel.content),
      footage: { source_post_url: footage?.source_post_url ?? null, owner_handle: footage?.owner_handle ?? '', licence_note: footage?.licence_note ?? null },
      ...(footage?.platform ? { platform: footage.platform } : {}),
      reelPieceId: params.reelPieceId,
      planItemId: null,
      operation: 'video_carousel_compose',
      startedAt: Date.now(),
      run: deps.run,
    })
  } catch (err) {
    console.error('[video-carousel] failed', { carouselId: params.carouselId, error: (err as Error).message })
    return { ok: false, reason: 'The video carousel could not be made.' }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/**
 * ENG-1198 — the morning's pair (Andre, 9 Oct: a same-story clip only ever opens its carousel): the
 * kept clip the hunt watched is made into a branded reel in the brand's default style, titled with
 * the carousel's cover headline, then cut to 3:4 as slide 1. Its compute counts toward the day's cap.
 */
export async function makeVideoCarouselFromCandidate(service: SupabaseClient, params: {
  workspaceId: string
  carouselId: string
  candidateId: string
  ownerUserId: string
  planItemId: string | null
}, deps: { render?: typeof renderBrandReel; run?: (args: string[], timeoutMs: number) => Promise<unknown>; deadlineMs?: number } = {}): Promise<VideoCarouselOutcome> {
  // Every step sized from what is left, so the slot never runs past the route's limit (review, 9 Oct).
  const deadline = deps.deadlineMs ?? Date.now() + SLOT_MS
  const timeLeft = () => deadline - Date.now()
  const [carousel, candidate] = await Promise.all([
    readCarousel(service, params.workspaceId, params.carouselId),
    getCandidate(service, params.candidateId).catch(() => null),
  ])
  if (!carousel) return { ok: false, reason: 'That carousel could not be read.' }
  if (!candidate || candidate.client_workspace_id !== params.workspaceId) return { ok: false, reason: 'The video kept for this carousel could not be read.' }
  const refusal = videoCarouselRefusal(carousel)
  if (refusal) return { ok: false, reason: refusal }
  if (await alreadyHasVideoCarousel(service, params.workspaceId, params.carouselId)) return { ok: false, reason: 'This carousel already has a video carousel in the feed.' }
  if (candidate.window_start == null || candidate.window_end == null) return { ok: false, reason: 'The kept video has no chosen part.' }
  if (!ffmpegBinaryPath()) return { ok: false, reason: 'The video tool is not available on this server.' }

  const workDir = await mkdtemp(join(tmpdir(), `video-carousel-${params.carouselId.slice(0, 8)}-`))
  try {
    const kept = await fetchKeptSource(service, candidate as never, join(workDir, 'source.mp4'))
    if (!kept) return { ok: false, reason: 'The kept video could not be read back.' }
    const analysis = (candidate.analysis ?? {}) as { keepClear?: KeepClearBand[]; ownLogoCorners?: OwnLogoCorner[]; clean_plan?: { kind?: string; top?: number; bottom?: number; patches?: ClutterPatch[] }; credit?: { account?: string; platform?: 'instagram' | 'tiktok' | 'x' | 'youtube'; post_url?: string } }
    let clipPath = kept.path
    let start = Number(candidate.window_start)
    const end = Number(candidate.window_end)
    let keepClear = analysis.keepClear ?? []
    /** ENG-1290 — the watch's clutter bands, in the frame and timeline of the file drawn from. */
    let clutter = ((analysis as { clutter?: ClutterItem[] }).clutter ?? [])
    /** ENG-1338 — the clip's own headline cards and banners showing in the window, in the frame drawn from. */
    let ownText = ownTextShowing(analysis as { ownText?: SubtitleBand[] }, { startSeconds: start, endSeconds: end })
    // ENG-1173 — clutter the hunt planned to crop is cropped off first, as for a morning reel; and
    // (ENG-1322) clutter it planned to blur is blurred where it sits.
    const patches = planPatches(analysis.clean_plan)
    /** The crop applied to the file drawn from (none: the watch's own frame). */
    let applied: { top: number; bottom: number } | null = null
    if (analysis.clean_plan?.kind === 'crop' || patches.length) {
      const crop = analysis.clean_plan?.kind === 'crop' ? { top: analysis.clean_plan.top ?? 0, bottom: analysis.clean_plan.bottom ?? 0 } : { top: 0, bottom: 0 }
      applied = crop
      const cropped = join(workDir, 'cropped.mp4')
      const cropMs = Math.min(90_000, timeLeft() - RENDER_NEEDS_MS - CUT_AND_STORE_NEEDS_MS)
      if (cropMs < 10_000) return { ok: false, reason: 'There was no time left to make the video carousel.' }
      await cropClip(clipPath, cropped, crop, cropMs, { startSeconds: start, durationSeconds: end - start }, patches)
      clipPath = cropped
      start = 0
      keepClear = shiftBands(keepClear, crop)
      // What the crop left is still cropped around, moved into the cropped file's frame and time.
      const from = Number(candidate.window_start)
      ownText = shiftBands(ownText, crop).map((b) => ({ ...b, from: b.from == null ? null : b.from - from, to: b.to == null ? null : b.to - from }))
      clutter = shiftBands(withoutPatched(clutter, patches), crop).map((c) => ({ ...c, from_seconds: c.from_seconds == null ? null : c.from_seconds - from, to_seconds: c.to_seconds == null ? null : c.to_seconds - from }))
    }
    const probed = await probeMedia(clipPath)
    if (!probed.width || !probed.height || probed.durationSeconds == null) return { ok: false, reason: 'The kept video could not be read.' }
    const [branding, { data: ws }] = await Promise.all([
      loadReelBranding(service, params.workspaceId),
      service.from('client_workspaces').select('brand_kit_id, name').eq('id', params.workspaceId).maybeSingle(),
    ])
    const reelPath = join(workDir, 'reel.mp4')
    const startedAt = Date.now()
    // ENG-1290 (V12 M4) — with the video styles on, slide 1 is drawn as a 4:5 page of the brand's carousel
    // style and charged as a video page (55¢), unless a reel already paid for this clip; it is charged
    // only once the video carousel is saved, so a failure costs nothing.
    const styled = morningVideoKitsEnabled()
    let billing: WorkspaceBilling | null = null
    let charge = false
    if (styled && !await clipAlreadyPaid(service, params.candidateId)) {
      const gate = await backgroundWorkGate(service, { workspaceId: params.workspaceId, cents: PIECE_CENTS.video, action: 'the video carousel' })
      if (!gate.run) return { ok: false, reason: gate.message }
      billing = gate.billing
      charge = true
    }
    let rendered: boolean
    if (styled) {
      const kit = await resolveVideoKit(service, params.workspaceId, 'carousel', null)
      // ENG-1549 — a carousel painted in a style set with its video cover on opens with that set's
      // cover (its colours, headline place and logo); otherwise the brand's carousel video style, as before.
      const setCover = await videoCoverKitForRun(service, params.workspaceId, carousel.run_id ?? null, kit.kit.subtitles.show)
      // The video opens the carousel: drawn on the style's cover page (its inside page when the cover has no video box).
      const page = setCover ? kitPageFor(setCover, 'cover') : kitPageFor(kit.kit, kit.kit.pages.cover?.media ? 'cover' : 'inside')
      // ENG-1317 (Andre, 14 Oct) — the story sets a slide's length, not the style: the watched window
      // (its edges on clean breaks), up to Instagram's 60 s per slide.
      const seconds = Math.min(end - Number(candidate.window_start), probed.durationSeconds - start, CAROUSEL_SLIDE_MAX_SECONDS)
      const watched = analysis as { spoken_words?: string | null; language?: string | null; sung?: boolean; subtitles?: Array<TimedBand & Partial<Pick<SubtitleBand, 'top' | 'bottom'>>>; clutter?: ClutterItem[] }
      let words: SpokenWord[] | null = null
      // ENG-1294 — a clip with its own subtitles keeps them; ours only come on for clips with none.
      // On the watch's timeline: a cropped copy starts at 0, the watch's times do not.
      const watchedWindow = { startSeconds: Number(candidate.window_start), endSeconds: Number(candidate.window_start) + seconds }
      // ENG-1442 — captions burned in count too (they are no longer cropped off): ours stay off for them.
      const ownSubtitles = showsBurnedInWords(watched, watchedWindow)
      // ENG-1337 — where they sit (fractions of the frame; null: not known), kept clear of the cover's fade.
      // In the watch's frame; moved into the cropped file's when a crop was applied.
      const watchedRows = ownSubtitles ? burnedInWordRows(watched, watchedWindow) : null
      const ownRows = watchedRows && applied ? shiftBands(watchedRows, applied) : watchedRows
      // ENG-1504 — a song's lyrics are not subtitled.
      if (kit.kit.subtitles.show && !ownSubtitles && !watched.sung && watched.spoken_words && watched.spoken_words !== 'none' && timeLeft() > RENDER_NEEDS_MS + CUT_AND_STORE_NEEDS_MS + 30_000) {
        const heard = await transcribeReelWindow(service, {
          clipPath,
          startSeconds: start,
          durationSeconds: seconds,
          workDir,
          workspaceId: params.workspaceId,
          ownerUserId: params.ownerUserId,
          planItemId: params.planItemId,
          externalId: `${params.carouselId}:video-carousel-subtitles:${params.candidateId}`,
          language: watched.language ?? null,
          forSubtitles: true,
          budgetMs: Math.min(45_000, timeLeft() - RENDER_NEEDS_MS - CUT_AND_STORE_NEEDS_MS),
        }).catch(() => null)
        // Subtitles are an extra: none heard in time, the page simply has none.
        words = heard?.ok ? heard.words : null
      }
      rendered = await withRenderSlot(Math.max(0, Math.min(60_000, timeLeft() - RENDER_NEEDS_MS - STORE_NEEDS_MS)), async () => {
        const renderMs = Math.min(120_000, timeLeft() - STORE_NEEDS_MS)
        if (renderMs < 20_000) return false
        const heardWords = words
        await renderKitVideoPage({
          page,
          format: 'carousel',
          colours: { accent: branding.colors.accentHex, ground: branding.colors.groundHex, ink: branding.colors.inkHex },
          text: { brandName: (ws as { name?: string } | null)?.name ?? '', headline: carouselHeadline(carousel) ?? '', page: { index: 1, total: 1 + (carousel.generated_image_urls ?? []).length } },
          logo: branding.logo?.png ?? null,
          brandHeadingFont: branding.fontFamily,
          still: null,
          clips: [{
            path: clipPath,
            startSeconds: start,
            endSeconds: start + seconds,
            hasAudio: probed.hasAudio !== false,
            // ENG-1337 — its own subtitles are kept clear of the cover's dark fade.
            ...(ownSubtitles ? { ownSubtitles: true, ...(ownRows ? { ownSubtitleRows: ownRows.map((r) => ({ top: r.top * probed.height!, bottom: r.bottom * probed.height! })) } : {}) } : {}),
            // The watch's bands showing inside the window are cropped around.
            // ENG-1442 — its captions and own subtitles are never framed out of the box.
            ...cleanFromBands(probed.width!, probed.height!, clutter.filter((c) => (c.from_seconds == null || c.from_seconds < start + seconds) && (c.to_seconds == null || c.to_seconds > start)), keepClear, ownSubtitles ? ownRows : undefined),
            // ENG-1338 — its own words (a headline card, a name banner): our subtitles stay above them.
            ...ownTextRows(probed.height!, keepClear, ownText),
          }],
          subtitles: heardWords?.length ? { kit: kit.kit.subtitles, colours: branding.colors, wordsFor: async () => heardWords } : null,
          outPath: reelPath,
          workDir,
          // Read when the encode starts (the page and its subtitles are drawn first).
          timeoutMs: () => Math.max(5_000, Math.min(120_000, timeLeft() - STORE_NEEDS_MS)),
          label: 'video page',
        })
        return true
      })
    } else {
      const style = await resolveReelStyle(service, params.workspaceId, (ws as { brand_kit_id?: string | null } | null)?.brand_kit_id ?? null, null)
      // The chosen part's length (a cropped file starts at that part), within the file and Instagram's
      // 60 s per slide: the story sets it, not the style (ENG-1317).
      const seconds = Math.min(end - Number(candidate.window_start), probed.durationSeconds - start, CAROUSEL_SLIDE_MAX_SECONDS)
      rendered = await withRenderSlot(Math.max(0, Math.min(60_000, timeLeft() - RENDER_NEEDS_MS - CUT_AND_STORE_NEEDS_MS)), async () => {
        const renderMs = Math.min(120_000, timeLeft() - CUT_AND_STORE_NEEDS_MS)
        if (renderMs < 20_000) return false
        await (deps.render ?? renderBrandReel)({
        timeoutMs: renderMs,
        clipPath,
        workDir,
        outPath: reelPath,
        sourceWidth: probed.width!,
        sourceHeight: probed.height!,
        startSeconds: start,
        durationSeconds: seconds,
        template: style.recipe ? plannerTemplateFor(style.recipe) : style.template,
        recipe: style.recipe,
        branding,
        headline: carouselHeadline(carousel) ?? '',
        keepClear,
        ownLogoCorners: analysis.ownLogoCorners ?? [],
        })
        return true
      })
    }
    if (!rendered) return { ok: false, reason: 'There was no time left to make the video carousel.' }
    // The original creator, when the hunt found a clean copy of their footage elsewhere (ENG-1173).
    const creditAccount = analysis.credit?.account ?? candidate.account
    const creditPlatform = analysis.credit?.platform ?? candidate.platform
    const outcome = await saveVideoCarousel(service, {
      workspaceId: params.workspaceId,
      carouselId: params.carouselId,
      carousel,
      ownerUserId: params.ownerUserId,
      reelPath,
      workDir,
      headlineFallback: 'Video carousel',
      credits: [creditLine(creditAccount, creditPlatform as ReelPlatform)],
      footage: { source_post_url: analysis.credit?.post_url ?? candidate.post_url, owner_handle: creditAccount.replace(/^@+/, ''), licence_note: null },
      platform: creditPlatform,
      reelPieceId: null,
      planItemId: params.planItemId,
      operation: MORNING_VIDEO_CAROUSEL_OPERATION,
      startedAt,
      run: deps.run,
      timeLeft,
      feedReady: styled,
    })
    if (outcome.ok && charge) {
      // Keyed on the carousel and its clip: a second make of the same pair is never charged twice.
      const charged = await chargeBackgroundWork(service, {
        workspaceId: params.workspaceId,
        billing,
        kind: 'reel',
        cents: PIECE_CENTS.video,
        dedupeKey: `video-carousel:${params.carouselId}:${params.candidateId}`,
        description: 'Morning video carousel',
      })
      if (charged.status !== 'ok') console.error('[video-carousel] charge not taken', { carouselId: params.carouselId, candidateId: params.candidateId, status: charged.status })
    }
    return outcome
  } catch (err) {
    console.error('[video-carousel] from the morning clip failed', { carouselId: params.carouselId, error: (err as Error).message })
    return { ok: false, reason: 'The video carousel could not be made.' }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** ENG-1290 — a morning reel was already made (and paid for) from this clip. */
async function clipAlreadyPaid(service: SupabaseClient, candidateId: string): Promise<boolean> {
  const { data } = await service.from('editorial_reels').select('id').eq('candidate_id', candidateId).eq('status', 'ready').limit(1)
  return (data ?? []).length > 0
}
