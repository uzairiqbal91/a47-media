/**
 * ENG-1249 — Power Studio Reframe: price, start and finish one reframe.
 *
 * Two modes, one table (`video_reframes`):
 * - crop and follow: our own ffmpeg crop that follows the subject. Free, capped at 100 a day, done
 *   inside the request.
 * - AI fill: Luma Ray 3.2 Reframe on fal. Charged with `deduct_credits` (dedupe = row id) BEFORE the
 *   job goes to fal, refunded only through `refund_video_reframe_credits`. The price is computed on
 *   the server from the probed clip; a price from the browser is only compared, never charged.
 *   When fal refuses the prompt itself for content policy (a definite answer), the template prompt
 *   is sent once instead, on the same charge. The 24 fps source copy is deleted once the job ends.
 *
 * A job whose outcome at fal is unknown is `checking`. A network failure stays there. A row with
 * no request id, or a fal 404, is refunded once and marked failed after ABSENT_JOB_GRACE_MS.
 * Before that it stays `checking`. A job fal is still running goes back to processing.
 */
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ffmpegBinaryPath, probeMedia } from '@/lib/clip-reel/compose-seventy-thirty'
import { ownAiVideoStoragePath } from '@/lib/ai/upload-url-guard'
import { FalKlingApiError, lumaPromptRefused, lumaSubmitRejected, readLumaReframe, submitLumaReframe } from '@/lib/ai/luma-reframe'
import { recordVendorCost } from '@/lib/costs/record-vendor-cost'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { ownedStoragePath, plainStoragePath } from '@/lib/storage/owned-storage-path'
import { AI_VIDEO_BUCKET, studioSignedResponseUrl, videoObjectPathForSign, VIDEO_SIGNED_TTL_SECONDS } from '@/lib/storage/studio-signed-playback'
import { uploadVideoToStorage } from '@/lib/storage/upload-video'
import { lumaReframeCents, lumaReframeCostUsd } from '@/lib/usage/prices'
import { absentJobGraceElapsed } from '@/lib/video/absent-job-grace'
import { refundErrorMessage } from '@/lib/video/refund-error'
import { fallbackFillPrompt, trackSubject, writeFillPrompt, type SampledFrame } from './reframe-look'
import {
  closestLumaRatio,
  CROP_FOLLOW_DAILY_LIMIT,
  cropDirection,
  cropFollowFilter,
  fillDirection,
  lumaFrameRate,
  lumaRetimeArgs,
  REFRAME_MAX_SOURCE_SECONDS,
  REFRAME_PROMPT_MAX_CHARS,
  REFRAME_SECONDS_SLACK,
  reframeOutputSize,
  sourceTooHeavy,
  tooHeavyMessage,
  tooLongMessage,
  resolutionAllowed,
  sameShape,
  smoothPath,
  type LumaRatio,
  type ReframeMode,
  type ReframeResolution,
} from './reframe-shape'
import { ACCESS_CHECK_UNAVAILABLE_MESSAGE, checkGuestGeneration } from '@/lib/workspace/guest-own-account'

const execFileAsync = promisify(execFile)

/** Off unless switched on: a new paid action, held off production until Andre's written OK. */
export function videoReframeEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.VIDEO_REFRAME_ENABLED === 'true'
}

/**
 * Smart crop (crop and follow) has its own switch, off by default: it runs ffmpeg inside our Vercel
 * function, and that load is not sized yet. AI fill does not need it.
 */
export function smartCropEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.VIDEO_SMART_CROP_ENABLED === 'true'
}

const MAX_SOURCE_BYTES = 300 * 1024 * 1024
const MAX_RESULT_BYTES = 300 * 1024 * 1024
/** A copy that started this long ago and never finished may be claimed again. */
const FINISHING_LEASE_MS = 10 * 60 * 1000
/** A row charged but not yet accepted for this long was interrupted between the two steps. */
const SUBMIT_STALL_MS = 2 * 60 * 1000

export type ReframeSourceInput = { generationId: string } | { uploadUrl: string }

export interface ReframeSourceRef {
  storagePath: string
  generationId: string | null
}

export interface ReframeChoice {
  mode: ReframeMode
  aspectRatio: string
  /** AI fill only. */
  resolution: ReframeResolution
  /** AI fill: the prompt Luma gets (written for the person when empty). Crop: who to follow. */
  prompt: string | null
  /** Crop only: where the person dragged the box (its centre, fractions of the frame). */
  position: { x: number; y: number } | null
}

const FOREIGN_PATH = 'That file is not in this account.'

export type RefundClaim = {
  claimed: boolean
  /** True only when this call returned the charge, or there was nothing to return. */
  refunded: boolean
}

export class ReframeError extends Error {
  constructor(message: string, public readonly status: number, public readonly code: string) {
    super(message)
    this.name = 'ReframeError'
  }
}

export interface ReframeSource {
  signedUrl: string
  bytes: Buffer
  container: 'mp4' | 'mov'
  /** Billed length, capped at 10 s. */
  durationSec: number
  /** The file's real length (up to 10 s plus slack), for Luma's frame count. */
  probedDurationSec: number
  frameRate: number
  width: number
  height: number
}

export interface ReframeQuote {
  cents: number
  mode: ReframeMode
  aspectRatio: string
  providerAspectRatio: LumaRatio | null
  resolution: ReframeResolution | null
  durationSec: number
  source: { width: number; height: number; frameRate: number }
  output: { width: number; height: number }
  /** Crop: "narrower" / "shorter". AI fill: where the new picture goes ("above and below"). */
  direction: string
  /** AI fill: the prompt to show and edit. */
  prompt: string | null
  /** Crop: free runs left today. */
  cropRunsLeft: number | null
}

export interface ReframeRow {
  id: string
  publisher_id: string
  source_generation_id: string | null
  source_storage_path: string
  source_width: number
  source_height: number
  source_frame_rate: number
  mode: ReframeMode
  aspect_ratio: string
  provider_aspect_ratio: LumaRatio | null
  resolution: ReframeResolution | null
  prompt: string | null
  fal_request_id: string | null
  credit_cost: number
  status: string
  /** `prompt_retry`: fal refused the first prompt and the template prompt was sent instead. */
  provider_status: string | null
  output_width: number
  output_height: number
  source_duration_sec: number
  processing_started_at: string | null
  finishing_started_at: string | null
  updated_at: string
  created_at: string
}

export const REFRAME_ROW_COLUMNS =
  'id, publisher_id, source_generation_id, source_storage_path, source_width, source_height, source_frame_rate, mode, aspect_ratio, provider_aspect_ratio, resolution, prompt, fal_request_id, credit_cost, status, provider_status, output_width, output_height, source_duration_sec, processing_started_at, finishing_started_at, updated_at, created_at'

// ── ffmpeg ─────────────────────────────────────────────────────────────────────────────

function ffmpeg(): string {
  const binary = ffmpegBinaryPath()
  if (!binary) throw new Error('ffmpeg is not available')
  return binary
}

async function run(args: string[], timeoutMs = 240_000): Promise<void> {
  await execFileAsync(ffmpeg(), ['-hide_banner', '-loglevel', 'error', '-y', ...args], { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 })
}

async function withTmp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'reframe-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/** One JPEG frame at `t` seconds. */
async function frameAt(file: string, dir: string, t: number, name: string): Promise<Buffer> {
  const out = join(dir, `${name}.jpg`)
  await run(['-ss', t.toFixed(3), '-i', file, '-frames:v', '1', '-q:v', '3', out], 30_000)
  return readFile(out)
}

/** One frame a second through the clip (and its last moment), for the subject track. */
async function sampleFrames(file: string, dir: string, durationSec: number): Promise<SampledFrame[]> {
  const times: number[] = []
  for (let t = 0; t < durationSec - 0.2; t += 1) times.push(Number(t.toFixed(1)))
  times.push(Number(Math.max(0, durationSec - 0.2).toFixed(1)))
  const frames: SampledFrame[] = []
  for (const [index, t] of times.entries()) {
    try {
      frames.push({ t, jpeg: await frameAt(file, dir, t, `f${index}`) })
    } catch {
      // A frame that cannot be read is a gap in the track; the path fills it.
    }
  }
  return frames
}

const H264_OUT = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart']

// ── Source ─────────────────────────────────────────────────────────────────────────────

/** The caller's own finished video, or their own upload. Anything else is not found. */
export async function resolveReframeSource(
  service: SupabaseClient,
  userId: string,
  input: ReframeSourceInput,
): Promise<ReframeSourceRef> {
  if ('uploadUrl' in input) {
    const path = ownAiVideoStoragePath(input.uploadUrl, userId)
    if (!path || !/\.(mp4|mov)$/i.test(path)) throw new ReframeError('Video not found', 404, 'not_found')
    return { storagePath: path, generationId: null }
  }
  const { data: row } = await service
    .from('ai_video_generations')
    .select('id, publisher_id, status, storage_path, storage_provider, video_url')
    .eq('id', input.generationId)
    .eq('publisher_id', userId)
    .maybeSingle()
  if (!row) throw new ReframeError('Video not found', 404, 'not_found')
  // ENG-2365: a guest's own video filed under a brand they only review is that brand's now.
  const guest = await checkGuestGeneration(service, userId, 'ai_video_generations', row.id)
  if (guest === 'unknown') throw new ReframeError(ACCESS_CHECK_UNAVAILABLE_MESSAGE, 503, 'access_check_unavailable')
  if (guest === 'refused') throw new ReframeError('Video not found', 404, 'not_found')
  if (row.status !== 'completed') throw new ReframeError('Wait until the video finishes', 409, 'not_ready')
  const stored = typeof row.storage_path === 'string' ? row.storage_path : null
  if (stored && !ownedStoragePath(userId, stored)) throw new ReframeError(FOREIGN_PATH, 403, 'foreign_path')
  const path = videoObjectPathForSign(row)
  if (!path) throw new ReframeError('This video is not in our storage yet. Try again in a minute.', 409, 'not_stored')
  if (!ownedStoragePath(userId, path)) throw new ReframeError(FOREIGN_PATH, 403, 'foreign_path')
  return { storagePath: path, generationId: row.id }
}

/** Downloads the source once to read its real size, length and frame rate. Over 10 s is refused. */
export async function inspectReframeSource(service: SupabaseClient, storagePath: string): Promise<ReframeSource> {
  const plain = plainStoragePath(storagePath)
  if (!plain) throw new ReframeError(FOREIGN_PATH, 403, 'foreign_path')
  let signedUrl: string
  try {
    signedUrl = await studioSignedResponseUrl(service, AI_VIDEO_BUCKET, plain, VIDEO_SIGNED_TTL_SECONDS)
  } catch {
    throw new ReframeError('Video not found', 404, 'not_found')
  }
  const response = await fetch(signedUrl, { signal: AbortSignal.timeout(60_000) }).catch(() => null)
  if (!response?.ok) throw new ReframeError('Could not read this video', 422, 'unreadable')
  const declared = Number(response.headers.get('content-length') ?? 0)
  if (declared > MAX_SOURCE_BYTES) throw new ReframeError('This video file is too large to reframe', 413, 'too_large')
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.byteLength > MAX_SOURCE_BYTES) throw new ReframeError('This video file is too large to reframe', 413, 'too_large')

  const container = /\.mov$/i.test(plain) ? 'mov' : 'mp4'
  return withTmp(async dir => {
    const file = join(dir, `source.${container}`)
    await writeFile(file, bytes)
    const { durationSeconds, width, height, frameRate } = await probeMedia(file)
    if (!durationSeconds || !width || !height || !frameRate) throw new ReframeError('Could not read this video', 422, 'unreadable')
    if (durationSeconds > REFRAME_MAX_SOURCE_SECONDS + REFRAME_SECONDS_SLACK) {
      throw new ReframeError(
        tooLongMessage(durationSeconds),
        422,
        'too_long',
      )
    }
    if (sourceTooHeavy(width, height, frameRate)) {
      throw new ReframeError(tooHeavyMessage(width, height, frameRate), 422, 'too_heavy')
    }
    return {
      signedUrl,
      bytes,
      container,
      durationSec: Math.min(durationSeconds, REFRAME_MAX_SOURCE_SECONDS),
      probedDurationSec: durationSeconds,
      frameRate,
      width,
      height,
    }
  })
}

// ── Quote ──────────────────────────────────────────────────────────────────────────────

function utcMidnight(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString()
}

/** Crop-and-follow runs this person has left today (failed runs do not count). */
export async function cropRunsLeft(service: SupabaseClient, userId: string): Promise<number> {
  const { count, error } = await service
    .from('video_reframes')
    .select('id', { count: 'exact', head: true })
    .eq('publisher_id', userId)
    .eq('mode', 'crop_follow')
    .neq('status', 'failed')
    .gte('created_at', utcMidnight())
  if (error) throw new ReframeError('Could not check today’s free reframes', 503, 'cap_unavailable')
  return Math.max(0, CROP_FOLLOW_DAILY_LIMIT - (count ?? 0))
}

function checkShape(source: ReframeSource, choice: ReframeChoice): void {
  if (sameShape(source.width, source.height, choice.aspectRatio)) {
    throw new ReframeError(`This video is already ${choice.aspectRatio}`, 422, 'same_shape')
  }
  if (choice.mode === 'ai_fill' && !resolutionAllowed(choice.aspectRatio, choice.resolution)) {
    throw new ReframeError('Tall shapes are 720p only', 422, 'vertical_720p_only')
  }
}

/** The price and sizes for this clip and choice. AI fill also writes the prompt when none is given. */
export async function quoteReframe(
  source: ReframeSource,
  choice: ReframeChoice,
  options: { publisherId?: string; writePrompt?: boolean } = {},
): Promise<ReframeQuote> {
  checkShape(source, choice)
  const dims = { width: source.width, height: source.height }
  if (choice.mode === 'crop_follow') {
    return {
      cents: 0,
      mode: 'crop_follow',
      aspectRatio: choice.aspectRatio,
      providerAspectRatio: null,
      resolution: null,
      durationSec: source.durationSec,
      source: { ...dims, frameRate: source.frameRate },
      output: reframeOutputSize('crop_follow', choice.aspectRatio, dims),
      direction: cropDirection(dims, choice.aspectRatio),
      prompt: null,
      cropRunsLeft: null,
    }
  }
  const sides = fillDirection(dims, choice.aspectRatio)
  let prompt = choice.prompt?.trim().slice(0, REFRAME_PROMPT_MAX_CHARS) || null
  if (!prompt && options.writePrompt !== false) {
    const frame = await withTmp(async dir => {
      const file = join(dir, `source.${source.container}`)
      await writeFile(file, source.bytes)
      return frameAt(file, dir, source.durationSec / 2, 'mid').catch(() => null)
    })
    prompt = await writeFillPrompt(frame, sides, null, { publisherId: options.publisherId })
  }
  return {
    cents: lumaReframeCents(choice.resolution, source.durationSec),
    mode: 'ai_fill',
    aspectRatio: choice.aspectRatio,
    providerAspectRatio: closestLumaRatio(choice.aspectRatio),
    resolution: choice.resolution,
    durationSec: source.durationSec,
    source: { ...dims, frameRate: source.frameRate },
    output: reframeOutputSize('ai_fill', choice.aspectRatio, dims, choice.resolution),
    direction: sides,
    prompt,
    cropRunsLeft: null,
  }
}

/** A small still from the middle of the clip, for the crop box on the block. */
export async function sourcePoster(source: ReframeSource): Promise<string | null> {
  try {
    return await withTmp(async dir => {
      const file = join(dir, `source.${source.container}`)
      await writeFile(file, source.bytes)
      const out = join(dir, 'poster.jpg')
      await run(['-ss', (source.durationSec / 2).toFixed(3), '-i', file, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '5', out], 30_000)
      return `data:image/jpeg;base64,${(await readFile(out)).toString('base64')}`
    })
  } catch {
    return null
  }
}

// ── Start ──────────────────────────────────────────────────────────────────────────────

export type StartReframeResult =
  | { kind: 'completed'; id: string; generationId: string }
  | { kind: 'started'; id: string; status: 'processing'; cents: number }
  | { kind: 'pending'; id: string; status: 'checking'; cents: number }
  | { kind: 'price_changed'; quote: ReframeQuote }
  | { kind: 'insufficient'; required: number }
  | { kind: 'cap_reached'; limit: number }

export async function startReframe(
  service: SupabaseClient,
  userId: string,
  ref: ReframeSourceRef,
  choice: ReframeChoice,
  shownCents: number,
  reframeId: string | null = null,
): Promise<StartReframeResult> {
  return choice.mode === 'crop_follow'
    ? startCropFollow(service, userId, ref, choice)
    : startAiFill(service, userId, ref, choice, shownCents, reframeId)
}

function baseRow(id: string, userId: string, ref: ReframeSourceRef, source: ReframeSource, quote: ReframeQuote) {
  return {
    id,
    publisher_id: userId,
    source_generation_id: ref.generationId,
    source_storage_path: ref.storagePath,
    mode: quote.mode,
    aspect_ratio: quote.aspectRatio,
    provider_aspect_ratio: quote.providerAspectRatio,
    resolution: quote.resolution,
    source_width: source.width,
    source_height: source.height,
    source_frame_rate: source.frameRate,
    source_duration_sec: source.durationSec,
    output_width: quote.output.width,
    output_height: quote.output.height,
    credit_cost: quote.cents,
  }
}

/** Free: crop the clip to the shape, following the subject, and file it in the library. */
async function startCropFollow(
  service: SupabaseClient,
  userId: string,
  ref: ReframeSourceRef,
  choice: ReframeChoice,
): Promise<StartReframeResult> {
  if ((await cropRunsLeft(service, userId)) <= 0) return { kind: 'cap_reached', limit: CROP_FOLLOW_DAILY_LIMIT }
  const source = await inspectReframeSource(service, ref.storagePath)
  const quote = await quoteReframe(source, choice)
  const id = randomUUID()
  const now = new Date().toISOString()
  const { error: insertError } = await service.from('video_reframes').insert({
    ...baseRow(id, userId, ref, source, quote),
    prompt: choice.prompt?.trim().slice(0, 500) || null,
    status: 'processing',
    processing_started_at: now,
  })
  if (insertError) {
    console.error('[video-reframe] insert failed:', insertError.message)
    throw new ReframeError('Could not start the reframe', 500, 'insert_failed')
  }

  try {
    const bytes = await withTmp(async dir => {
      const file = join(dir, `source.${source.container}`)
      await writeFile(file, source.bytes)
      let path = smoothPath([{ t: 0, x: 0.5, y: 0.5 }])
      if (!choice.position) {
        const frames = await sampleFrames(file, dir, source.durationSec)
        const track = await trackSubject(frames, choice.prompt, { publisherId: userId })
        if (track) path = smoothPath(track)
      }
      const filter = cropFollowFilter({ width: source.width, height: source.height }, choice.aspectRatio, path, choice.position)
      const out = join(dir, 'out.mp4')
      await run(['-i', file, '-vf', filter, ...H264_OUT, out])
      return readFile(out)
    })
    const generationId = await storeResult(service, {
      publisherId: userId,
      bytes,
      prompt: `Reframed to ${choice.aspectRatio} (crop and follow)`,
      model: 'reframe-crop-follow',
      provider: 'a47',
      externalTaskId: id,
      reframe: { id, mode: 'crop_follow', aspectRatio: choice.aspectRatio, width: quote.output.width, height: quote.output.height },
      durationSec: source.durationSec,
      parentId: ref.generationId,
    })
    const done = new Date().toISOString()
    await service
      .from('video_reframes')
      .update({ status: 'completed', result_generation_id: generationId, completed_at: done, updated_at: done })
      .eq('id', id)
    return { kind: 'completed', id, generationId }
  } catch (error) {
    console.error(`[video-reframe] crop ${id} failed:`, error)
    await service
      .from('video_reframes')
      .update({ status: 'failed', error_message: error instanceof Error ? error.message.slice(0, 240) : 'crop failed', updated_at: new Date().toISOString() })
      .eq('id', id)
    throw new ReframeError('The crop failed. Try again.', 500, 'crop_failed')
  }
}

function siteUrl(): string | null {
  const site = process.env.NEXT_PUBLIC_SITE_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')
  // fal cannot reach a laptop; the status reads (page and cron) finish those jobs.
  if (!site.startsWith('https://') || /localhost|127\.0\.0\.1/.test(site)) return null
  return site.replace(/\/$/, '')
}

/**
 * fal signs its webhook; our row id rides in the URL so a job with no request id can still be found.
 * `retry` marks the template-prompt send, so the first (refused) job's call never names the row's job.
 */
export function reframeWebhookUrl(reframeId: string, retry = false): string | null {
  const site = siteUrl()
  return site ? `${site}/api/webhook/fal-reframe?id=${reframeId}${retry ? '&retry=1' : ''}` : null
}

/** Set while the template-prompt send is out, and kept after: it records which prompt ran. */
export const PROMPT_RETRY_STATUS = 'prompt_retry'

function lumaSourceCopyPath(userId: string, id: string): string {
  return `${userId}/reframe-sources/${id}.mp4`
}

/** Deletes the 24 fps copy once the job is over. Best effort: a copy left behind never fails the job. */
async function removeLumaSourceCopy(service: SupabaseClient, userId: string, id: string): Promise<void> {
  try {
    const { error } = await service.storage.from(AI_VIDEO_BUCKET).remove([lumaSourceCopyPath(userId, id)])
    if (error) console.warn(`[video-reframe] could not delete the 24 fps copy for ${id}:`, error.message)
  } catch (error) {
    console.warn(`[video-reframe] could not delete the 24 fps copy for ${id}:`, error instanceof Error ? error.message : error)
  }
}

/**
 * The link Luma reads. A clip over 241 frames is re-timed to 24 fps (Luma keeps only 241, so 10 s
 * at 30 fps would lose its last 2 s), shrunk to a 1920 long side, and stored beside the uploads;
 * one that fits goes as it is.
 */
async function lumaSourceUrl(service: SupabaseClient, userId: string, id: string, source: ReframeSource): Promise<string> {
  const rate = lumaFrameRate(source.probedDurationSec, source.frameRate)
  if (rate === source.frameRate) return source.signedUrl
  const bytes = await withTmp(async dir => {
    const file = join(dir, `source.${source.container}`)
    await writeFile(file, source.bytes)
    const out = join(dir, 'luma-source.mp4')
    await run(lumaRetimeArgs(file, out, H264_OUT))
    return readFile(out)
  })
  const path = lumaSourceCopyPath(userId, id)
  const { error } = await service.storage.from(AI_VIDEO_BUCKET).upload(path, bytes, { contentType: 'video/mp4', upsert: true })
  if (error) throw new Error(`Luma source upload failed: ${error.message}`)
  return studioSignedResponseUrl(service, AI_VIDEO_BUCKET, path, VIDEO_SIGNED_TTL_SECONDS)
}

/**
 * Re-prices, charges that price, then sends the job to fal. The charge happens before the send,
 * so a failed charge never reaches fal. A price above what the person was shown is returned to
 * them to confirm again, never charged silently.
 */
async function startAiFill(
  service: SupabaseClient,
  userId: string,
  ref: ReframeSourceRef,
  choice: ReframeChoice,
  shownCents: number,
  reframeId: string | null,
): Promise<StartReframeResult> {
  const source = await inspectReframeSource(service, ref.storagePath)
  const quote = await quoteReframe(source, choice, { publisherId: userId })
  if (quote.cents > shownCents) return { kind: 'price_changed', quote }
  const prompt = quote.prompt ?? ''
  // The browser's id when it sent one (already saved on the block, so a reload finds this job). It is
  // also the charge's dedupe id, and deduct_credits dedupes per person across every product: an id
  // that already names one of their charges would be skipped as "already charged" (a free run) and
  // its refund would return that other charge. Such an id is refused here, before any work.
  if (reframeId) {
    const { data: taken, error: takenError } = await service
      .from('credit_transactions')
      .select('id')
      .eq('publisher_id', userId)
      .eq('dedupe_id', reframeId)
      .limit(1)
    if (takenError || (taken?.length ?? 0) > 0) {
      throw new ReframeError('Could not start the reframe. Try again.', 409, 'id_taken')
    }
  }
  const id = reframeId ?? randomUUID()

  // Before the charge: a conversion that fails costs the person nothing.
  let videoUrl: string
  try {
    videoUrl = await lumaSourceUrl(service, userId, id, source)
  } catch (error) {
    console.error(`[video-reframe] 24 fps copy for ${id} failed:`, error)
    throw new ReframeError('Could not prepare this video. Try again.', 500, 'prepare_failed')
  }

  const { error: insertError } = await service.from('video_reframes').insert({
    ...baseRow(id, userId, ref, source, quote),
    prompt,
    status: 'charging',
  })
  if (insertError) {
    console.error('[video-reframe] insert failed:', insertError.message)
    await removeLumaSourceCopy(service, userId, id)
    throw new ReframeError('Could not start the reframe', 500, 'insert_failed')
  }

  const { data: balanceAfter, error: deductError } = await service.rpc('deduct_credits', {
    p_publisher_id: userId,
    p_amount: quote.cents,
    p_description: `Video reframe to ${quote.aspectRatio} (AI fill, ${quote.resolution}) — ${Math.ceil(source.durationSec - 1e-6)}s — ${quote.cents} cents of usage`,
    p_dedupe_id: id,
  })
  if (deductError) {
    if (deductError.message?.includes('Insufficient credits')) {
      await service.from('video_reframes').delete().eq('id', id).eq('status', 'charging')
      await removeLumaSourceCopy(service, userId, id)
      return { kind: 'insufficient', required: quote.cents }
    }
    // The RPC may have committed before the error reached us. The refund only returns a charge
    // that exists, so it is safe either way.
    console.error('[video-reframe] deduct failed:', deductError.message)
    const refund = await failAndRefund(service, id, 'charging', 'Could not charge for the reframe')
    if (refund.claimed && !refund.refunded) {
      throw new ReframeError('Could not charge for the reframe. The refund did not go through, so the charge is still on your account.', 500, 'refund_failed')
    }
    throw new ReframeError('Could not charge for the reframe', 500, 'charge_failed')
  }
  // -1: a deduction with this dedupe id already existed, so nothing was charged for this run. Never
  // run it for free, and never refund (the existing charge belongs to something else).
  if (balanceAfter === -1) {
    console.error(`[video-reframe] ${id}: deduct_credits found an existing charge with this id; not starting`)
    await service.from('video_reframes').delete().eq('id', id).eq('status', 'charging')
    await removeLumaSourceCopy(service, userId, id)
    throw new ReframeError('Could not start the reframe. Try again.', 409, 'id_taken')
  }

  await service.from('video_reframes').update({ status: 'submitting', updated_at: new Date().toISOString() }).eq('id', id).eq('status', 'charging')

  const sent = await sendToLuma(service, {
    id,
    publisherId: userId,
    cents: quote.cents,
    videoUrl,
    aspectRatio: quote.providerAspectRatio!,
    resolution: quote.resolution!,
    prompt,
    fallbackPrompt: fallbackFillPrompt(quote.direction),
    retry: false,
  })
  if (sent === 'refund_failed') {
    throw new ReframeError('The AI fill did not start. The refund did not go through, so the charge is still on your account.', 502, 'refund_failed')
  }
  if (sent === 'rejected') throw new ReframeError('The AI fill could not start. You were not charged.', 502, 'vendor_rejected')
  if (sent === 'checking') return { kind: 'pending', id, status: 'checking', cents: quote.cents }
  return { kind: 'started', id, status: 'processing', cents: quote.cents }
}

interface LumaSend {
  id: string
  publisherId: string
  cents: number
  videoUrl: string
  aspectRatio: LumaRatio
  resolution: ReframeResolution
  prompt: string
  /** The template prompt, sent once instead when fal refuses `prompt` for content policy. */
  fallbackPrompt: string
  /** This send already is the template-prompt retry. */
  retry: boolean
}

/** Moves a row to the template-prompt retry: the prompt that will run, and the marker. */
async function markPromptRetry(service: SupabaseClient, id: string, from: string, fallbackPrompt: string): Promise<boolean> {
  const { data: claimed } = await service
    .from('video_reframes')
    .update({
      status: 'submitting',
      prompt: fallbackPrompt,
      provider_status: PROMPT_RETRY_STATUS,
      // The refused job is over; a late call from it must not name this row's next job.
      fal_request_id: null,
      error_message: 'fal refused the prompt (content policy); sent again with the template prompt',
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('status', from)
    .select('id')
    .maybeSingle()
  return Boolean(claimed)
}

/**
 * Sends a row in `submitting` to fal on the charge already taken. fal refusing the prompt itself
 * for content policy is a definite answer (nothing ran), so the template prompt goes once instead,
 * on the same charge. Any other refusal fails and refunds; an unknown outcome holds the charge.
 */
async function sendToLuma(service: SupabaseClient, send: LumaSend): Promise<'processing' | 'checking' | 'rejected' | 'refund_failed'> {
  const { id } = send
  let { prompt, retry } = send
  for (;;) {
    let requestId: string
    try {
      requestId = await submitLumaReframe({
        videoUrl: send.videoUrl,
        aspectRatio: send.aspectRatio,
        resolution: send.resolution,
        prompt,
        webhookUrl: reframeWebhookUrl(id, retry),
      })
    } catch (error) {
      if (lumaSubmitRejected(error)) {
        const refused = error instanceof Error && lumaPromptRefused(error.message)
        if (refused && !retry && prompt !== send.fallbackPrompt && (await markPromptRetry(service, id, 'submitting', send.fallbackPrompt))) {
          console.warn(`[video-reframe] ${id}: fal refused the prompt for content policy; sending the template prompt`)
          prompt = send.fallbackPrompt
          retry = true
          continue
        }
        const refund = await failAndRefund(service, id, 'submitting', refused ? 'fal refused the prompt (content policy)' : 'fal did not take the job')
        if (!refund.claimed) return 'checking'
        return refund.refunded ? 'rejected' : 'refund_failed'
      }
      // The POST may have reached fal. Hold the charge; the webhook (it carries our id) or a person decides.
      await service
        .from('video_reframes')
        .update({ status: 'checking', error_message: error instanceof Error ? error.message.slice(0, 240) : 'submit outcome unknown', updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('status', 'submitting')
      await reportOpsAlert(service, {
        kind: 'video_reframe_unknown',
        dedupeKey: id,
        message: `Video reframe ${id}: the fal submit outcome is unknown. Charge of ${send.cents} cents held; check fal before refunding.`,
        context: { reframeId: id, publisherId: send.publisherId, cents: send.cents },
      })
      return 'checking'
    }

    return storeAcceptedReframe(service, send, requestId)
  }
}

/** Stores fal's request id before anyone is told the job started. A lost write stays `checking`. */
async function storeAcceptedReframe(
  service: SupabaseClient,
  send: LumaSend,
  requestId: string,
): Promise<'processing' | 'checking'> {
  const read = async () => {
    const { data } = await service
      .from('video_reframes')
      .select('status, fal_request_id')
      .eq('id', send.id)
      .maybeSingle()
    return data
  }
  const write = (status: 'processing' | 'checking') => {
    const now = new Date().toISOString()
    return service
      .from('video_reframes')
      .update({
        status,
        fal_request_id: requestId,
        updated_at: now,
        ...(status === 'processing'
          ? { processing_started_at: now, error_message: null }
          : { error_message: 'fal accepted the job but the processing write did not stick' }),
      })
      .eq('id', send.id)
      .in('status', status === 'processing' ? ['submitting'] : ['submitting', 'checking'])
      .select('status, fal_request_id')
      .maybeSingle()
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { data, error } = await write('processing')
    if (!error && data?.fal_request_id === requestId && data.status === 'processing') return 'processing'
    const current = await read()
    if (current?.fal_request_id === requestId && current.status === 'processing') return 'processing'
  }

  const { data, error } = await write('checking')
  const stored = !error && data?.fal_request_id === requestId
  await reportOpsAlert(service, {
    kind: 'video_reframe_unknown',
    dedupeKey: send.id,
    message: stored
      ? `Video reframe ${send.id}: fal accepted request ${requestId} but the processing write did not stick. Charge held for reconcile.`
      : `Video reframe ${send.id}: fal accepted request ${requestId} but the request id was not stored. Charge held for reconcile.`,
    context: { reframeId: send.id, publisherId: send.publisherId, cents: send.cents, falRequestId: requestId },
  })
  return 'checking'
}

/** The link the template-prompt retry sends: the 24 fps copy when one was made, else the source. */
async function resendSourceUrl(service: SupabaseClient, row: ReframeRow): Promise<string> {
  const rate = Number(row.source_frame_rate)
  const copied = lumaFrameRate(Number(row.source_duration_sec), rate) !== rate
  const path = copied ? lumaSourceCopyPath(row.publisher_id, row.id) : row.source_storage_path
  return studioSignedResponseUrl(service, AI_VIDEO_BUCKET, path, VIDEO_SIGNED_TTL_SECONDS)
}

// ── Refund ─────────────────────────────────────────────────────────────────────────────

/** Moves `from` → failed, then refunds once. The boolean says whether that refund landed. */
export async function failAndRefund(
  service: SupabaseClient,
  id: string,
  from: string | string[],
  reason: string,
): Promise<RefundClaim> {
  const states = Array.isArray(from) ? from : [from]
  const { data: claimed } = await service
    .from('video_reframes')
    .update({ status: 'failed', error_message: reason.slice(0, 240), updated_at: new Date().toISOString() })
    .eq('id', id)
    .in('status', states)
    .select('id, publisher_id, credit_cost')
    .maybeSingle()
  if (!claimed) return { claimed: false, refunded: false }
  await removeLumaSourceCopy(service, claimed.publisher_id, id)
  if (!(claimed.credit_cost > 0)) return { claimed: true, refunded: true }

  try { // rpc-trycatch-ok: { error } checked below; try guards a network throw
    const { error } = await service.rpc('refund_video_reframe_credits', {
      p_reframe_id: id,
      p_description: `Video reframe refund — ${reason} — ${claimed.credit_cost} cents`,
    })
    if (error) throw new Error(error.message)
    return { claimed: true, refunded: true }
  } catch (error) {
    await reportRefundFailure(service, {
      dedupeKey: id,
      message: `Video reframe refund of ${claimed.credit_cost} cents failed — ${reason}`,
      context: { table: 'video_reframes', rpc: 'refund_video_reframe_credits', publisherId: claimed.publisher_id, amount: claimed.credit_cost, error: error instanceof Error ? error.message : String(error) },
    })
    await service.from('video_reframes').update({
      error_message: refundErrorMessage(reason),
      updated_at: new Date().toISOString(),
    }).eq('id', id)
    return { claimed: true, refunded: false }
  }
}

// ── Finish ─────────────────────────────────────────────────────────────────────────────

async function storeResult(
  service: SupabaseClient,
  input: {
    publisherId: string
    bytes: Buffer
    prompt: string
    model: 'reframe-crop-follow' | 'luma-ray-3-2-reframe'
    provider: 'a47' | 'fal'
    externalTaskId: string
    reframe: Record<string, unknown>
    durationSec: number
    parentId: string | null
  },
): Promise<string> {
  const generationId = randomUUID()
  const stored = await uploadVideoToStorage(input.bytes, input.publisherId, generationId, service, true)
  const now = new Date().toISOString()
  const { error } = await service.from('ai_video_generations').insert({
    id: generationId,
    publisher_id: input.publisherId,
    prompt: input.prompt,
    model: input.model,
    provider: input.provider,
    // `duration` is the key Video gen rows use: a chained block reads the clip's length from it.
    options: { aspectRatio: input.reframe.aspectRatio, duration: input.durationSec, reframe: input.reframe },
    status: 'completed',
    external_task_id: input.externalTaskId,
    storage_path: stored.storagePath,
    storage_provider: stored.storageProvider,
    video_url: stored.videoUrl,
    // Already in our storage: the re-upload cron must never pick this row up.
    reupload_status: 'completed',
    reupload_completed_at: now,
    duration_sec: Math.max(1, Math.round(input.durationSec)),
    // Any charge is on the video_reframes row.
    credit_cost: 0,
    parent_video_id: input.parentId,
    completed_at: now,
    completed_via: 'poll',
  })
  if (error) throw new Error(`Library row insert failed: ${error.message}`)
  return generationId
}

/** Downloads Luma's clip and trims it to the exact shape and size quoted (1080p comes back 1088 tall). */
async function fetchAndTrim(row: ReframeRow, videoUrl: string): Promise<Buffer> {
  const parsed = new URL(videoUrl)
  if (parsed.protocol !== 'https:') throw new Error('fal returned a non-https video link')
  const response = await fetch(videoUrl, { signal: AbortSignal.timeout(180_000) })
  if (!response.ok) throw new Error(`fal download HTTP ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.byteLength > MAX_RESULT_BYTES) throw new Error('Reframed file is larger than 300MB')
  return withTmp(async dir => {
    const file = join(dir, 'luma.mp4')
    await writeFile(file, bytes)
    const probed = await probeMedia(file)
    const w = row.output_width
    const h = row.output_height
    if (probed.width === w && probed.height === h) return bytes
    // Centre crop to the shape, then size to the quoted pixels.
    const filter = `crop='min(iw,ih*${w}/${h})':'min(ih,iw*${h}/${w})',scale=${w}:${h}:flags=lanczos,setsar=1`
    const out = join(dir, 'out.mp4')
    await run(['-i', file, '-vf', filter, ...H264_OUT, out])
    return readFile(out)
  })
}

async function finishAiFill(service: SupabaseClient, row: ReframeRow, videoUrl: string): Promise<'completed' | 'busy' | 'retry'> {
  const now = Date.now()
  const leaseCutoff = new Date(now - FINISHING_LEASE_MS).toISOString()
  // One handler copies the file: claim from an open state, or take over an expired lease.
  const { data: claimed } = await service
    .from('video_reframes')
    .update({ status: 'finishing', finishing_started_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString() })
    .eq('id', row.id)
    .or(`status.in.(processing,checking,submitting),and(status.eq.finishing,finishing_started_at.lt.${leaseCutoff})`)
    .select('id')
    .maybeSingle()
  if (!claimed) return 'busy'

  try {
    const bytes = await fetchAndTrim(row, videoUrl)
    const generationId = await storeResult(service, {
      publisherId: row.publisher_id,
      bytes,
      prompt: `Reframed to ${row.aspect_ratio} (AI fill, ${row.resolution})`,
      model: 'luma-ray-3-2-reframe',
      provider: 'fal',
      externalTaskId: row.fal_request_id ?? row.id,
      reframe: {
        id: row.id,
        mode: 'ai_fill',
        aspectRatio: row.aspect_ratio,
        resolution: row.resolution,
        width: row.output_width,
        height: row.output_height,
        prompt: row.prompt,
        // fal refused the first prompt; `prompt` is the template that ran.
        ...(row.provider_status === PROMPT_RETRY_STATUS ? { promptRetried: true } : {}),
      },
      durationSec: Number(row.source_duration_sec),
      parentId: row.source_generation_id,
    })
    const done = new Date().toISOString()
    await service
      .from('video_reframes')
      .update({ status: 'completed', result_generation_id: generationId, completed_at: done, updated_at: done, error_message: null })
      .eq('id', row.id)
      .eq('status', 'finishing')
    await removeLumaSourceCopy(service, row.publisher_id, row.id)
    if (row.resolution) {
      recordVendorCost({
        provider: 'fal',
        operation: 'video_reframe',
        costUsd: lumaReframeCostUsd(row.resolution, Number(row.source_duration_sec)),
        basis: 'rate_table',
        units: { seconds: Math.ceil(Number(row.source_duration_sec) - 1e-6), resolution: row.resolution, aspectRatio: row.provider_aspect_ratio },
        externalId: row.fal_request_id ?? row.id,
        attribution: { publisherId: row.publisher_id },
      })
    }
    return 'completed'
  } catch (error) {
    // fal finished and billed; its file stays there. Leave the lease to expire and retry the copy.
    console.error(`[video-reframe] copy of ${row.id} failed:`, error)
    await service
      .from('video_reframes')
      .update({ error_message: error instanceof Error ? error.message.slice(0, 240) : 'copy failed', updated_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('status', 'finishing')
    return 'retry'
  }
}

/**
 * fal refused this job's prompt for content policy (a definite answer: nothing ran, nothing billed).
 * Sends the template prompt once, on the same charge. Null when it does not apply (already the
 * template, already retried, the link cannot be signed, or another handler took the row): the
 * caller then fails and refunds as for any refusal.
 */
async function resendWithTemplate(service: SupabaseClient, row: ReframeRow): Promise<'in_flight' | 'checking' | 'failed' | null> {
  const fallbackPrompt = fallbackFillPrompt(fillDirection({ width: row.source_width, height: row.source_height }, row.aspect_ratio))
  if (row.provider_status === PROMPT_RETRY_STATUS || row.prompt === fallbackPrompt) return null
  if (!row.provider_aspect_ratio || !row.resolution) return null
  let videoUrl: string
  try {
    videoUrl = await resendSourceUrl(service, row)
  } catch (error) {
    console.error(`[video-reframe] ${row.id}: could not sign the source for the template retry:`, error)
    return null
  }
  if (!(await markPromptRetry(service, row.id, row.status, fallbackPrompt))) return null
  console.warn(`[video-reframe] ${row.id}: fal refused the prompt for content policy (request ${row.fal_request_id}); sending the template prompt`)
  const sent = await sendToLuma(service, {
    id: row.id,
    publisherId: row.publisher_id,
    cents: row.credit_cost,
    videoUrl,
    aspectRatio: row.provider_aspect_ratio,
    resolution: row.resolution,
    prompt: fallbackPrompt,
    fallbackPrompt,
    retry: true,
  })
  return sent === 'processing' ? 'in_flight' : sent === 'checking' ? 'checking' : 'failed'
}

export type ReconcileOutcome = 'completed' | 'failed' | 'in_flight' | 'checking' | 'busy' | 'retry' | 'skipped'

/** Reads the job at fal and moves our row to match. Safe to run from any number of callers. */
export async function reconcileReframe(service: SupabaseClient, row: ReframeRow): Promise<ReconcileOutcome> {
  if (row.mode !== 'ai_fill') return 'skipped'
  if (row.status === 'completed' || row.status === 'failed' || row.status === 'charging') return 'skipped'
  if (row.status === 'submitting' && Date.now() - Date.parse(row.updated_at) < SUBMIT_STALL_MS) return 'skipped'

  const touch = (patch: Record<string, unknown>) => {
    const now = new Date().toISOString()
    return service.from('video_reframes').update({ ...patch, last_checked_at: now, updated_at: now }).eq('id', row.id).eq('status', row.status)
  }

  const hold = async (why: string) => {
    if (row.status !== 'checking') {
      await touch({ status: 'checking', error_message: why.slice(0, 240) })
      await reportOpsAlert(service, {
        kind: 'video_reframe_unknown',
        dedupeKey: row.id,
        message: `Video reframe ${row.id}: ${why} Charge of ${row.credit_cost} cents held; check fal before refunding.`,
        context: { reframeId: row.id, publisherId: row.publisher_id, cents: row.credit_cost, falRequestId: row.fal_request_id },
      })
    } else {
      await touch({})
    }
    return 'checking' as const
  }

  // No request id, or fal has no such job: hold through the grace window, then refund once.
  const releaseAbsent = async (why: string): Promise<'checking' | 'failed'> => {
    if (!absentJobGraceElapsed(row.created_at)) return hold(why)
    await failAndRefund(service, row.id, [row.status], why)
    return 'failed'
  }

  if (!row.fal_request_id) return releaseAbsent('there is no fal request id (the send was interrupted).')

  let state
  try {
    state = await readLumaReframe(row.fal_request_id)
  } catch (error) {
    if (error instanceof FalKlingApiError && error.httpStatus === 404) return releaseAbsent(`fal has no record of request ${row.fal_request_id}.`)
    return row.status === 'checking' ? 'checking' : 'in_flight'
  }

  if (state.status === 'succeeded') return finishAiFill(service, row, state.videoUrl)
  if (state.status === 'failed') {
    if (lumaPromptRefused(state.errorMessage)) {
      const resent = await resendWithTemplate(service, row)
      if (resent) return resent
    }
    // fal does not bill a job that ended in an error, so the charge goes back.
    await failAndRefund(service, row.id, [row.status], `Luma: ${state.errorMessage}`)
    return 'failed'
  }
  await touch({
    status: row.status === 'finishing' ? 'finishing' : 'processing',
    provider_status: row.provider_status === PROMPT_RETRY_STATUS ? PROMPT_RETRY_STATUS : 'running',
    ...(row.processing_started_at ? {} : { processing_started_at: new Date().toISOString() }),
  })
  return 'in_flight'
}
