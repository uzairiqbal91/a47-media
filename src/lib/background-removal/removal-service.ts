/**
 * ENG-1495 — Power Studio "Remove background" with fal BiRefNet: price, start and finish one run.
 *
 * Built like the Topaz upscale (ENG-1250). Money moves only on our `background_removals` row:
 * charged with `deduct_credits` (dedupe = row id) BEFORE the fal submit, refunded only through
 * `refund_background_removal_credits`. The price comes from `src/lib/usage/prices.ts` on the
 * server; a price from the browser is only compared, never charged.
 *
 * A run whose outcome at fal is unknown (a lost submit, a request fal cannot find) is `checking`.
 * Only a status read moves it on; no timer fails it or refunds it (indeterminate is not failed).
 */
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import { STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import {
  BIREFNET_ENDPOINT,
  readBirefnetStatus,
  submitBirefnet,
  type BackgroundRemovalKind,
  type BackgroundRemovalSubject,
  type BirefnetResultFile,
} from '@/lib/ai/fal-birefnet'
import { FalKlingApiError } from '@/lib/ai/fal-kling-video-provider'
import { uploadImageToStorage } from '@/lib/ai/image-storage'
import { ownAiImageStoragePath, ownAiVideoStoragePath } from '@/lib/ai/upload-url-guard'
import { probeMedia } from '@/lib/clip-reel/compose-seventy-thirty'
import { recordVendorCost } from '@/lib/costs/record-vendor-cost'
import { previewVendorsMustMock } from '@/lib/ops/preview-vendor-safety'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import {
  AI_VIDEO_BUCKET,
  IMAGE_SIGNED_TTL_SECONDS,
  imageObjectPathForSign,
  studioSignedResponseUrl,
  videoObjectPathForSign,
  VIDEO_SIGNED_TTL_SECONDS,
} from '@/lib/storage/studio-signed-playback'
import { uploadVideoToStorage } from '@/lib/storage/upload-video'
import {
  backgroundRemovalCents,
  backgroundRemovalCostUsd,
  type BackgroundRemovalPriceInput,
  type BackgroundRemovalQuality,
} from '@/lib/usage/prices'
import { ACCESS_CHECK_UNAVAILABLE_MESSAGE, checkGuestGeneration } from '@/lib/workspace/guest-own-account'

/** Off unless switched on: a new paid action, held off production until Andre's written OK. */
export function backgroundRemovalEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.BACKGROUND_REMOVAL_ENABLED === 'true'
}

// ── Limits (ENG-1495 ticket: ours, since fal publishes none) ─────────────────────────────

export const REMOVAL_PHOTO_MAX_BYTES = 10 * 1024 * 1024
export const REMOVAL_PHOTO_MAX_SIDE = 4096
export const REMOVAL_VIDEO_MAX_BYTES = 200 * 1024 * 1024
export const REMOVAL_VIDEO_MAX_SECONDS = 30
export const REMOVAL_VIDEO_MAX_FPS = 30
/** 1080p in either orientation: longest side 1920, shortest 1080. */
export const REMOVAL_VIDEO_MAX_LONG_SIDE = 1920
export const REMOVAL_VIDEO_MAX_SHORT_SIDE = 1080

const PHOTO_FORMATS = new Set(['jpeg', 'png', 'webp'])
/** The image bucket refuses files above 10 MB; a larger cut-out is recompressed once, then refused. */
const IMAGE_BUCKET_MAX_BYTES = 10 * 1024 * 1024
const MAX_RESULT_VIDEO_BYTES = 500 * 1024 * 1024
/** A copy that started this long ago and never finished may be claimed again. */
const FINISHING_LEASE_MS = 10 * 60 * 1000
/** A row charged but not yet submitted for this long was interrupted between the two steps. */
const SUBMIT_STALL_MS = 2 * 60 * 1000

export type RemovalSourceInput =
  | { kind: BackgroundRemovalKind; generationId: string }
  | { kind: BackgroundRemovalKind; uploadUrl: string }

export interface RemovalSourceRef {
  kind: BackgroundRemovalKind
  bucket: typeof AI_IMAGE_BUCKET | typeof AI_VIDEO_BUCKET
  storagePath: string
  generationId: string | null
}

export interface RemovalSource {
  signedUrl: string
  width: number
  height: number
  /** Video only. */
  durationSec: number | null
  frameRate: number | null
}

export interface RemovalChoice {
  subject: BackgroundRemovalSubject
  quality: BackgroundRemovalQuality
}

export class RemovalError extends Error {
  constructor(message: string, public readonly status: number, public readonly code: string) {
    super(message)
    this.name = 'RemovalError'
  }
}

export interface RemovalRow {
  id: string
  publisher_id: string
  media_kind: BackgroundRemovalKind
  source_image_generation_id: string | null
  source_video_generation_id: string | null
  subject: BackgroundRemovalSubject
  quality: BackgroundRemovalQuality
  source_width: number | null
  source_height: number | null
  source_frame_rate: number | null
  source_duration_sec: number | null
  fal_request_id: string | null
  credit_cost: number
  status: string
  finishing_started_at: string | null
  processing_started_at: string | null
  updated_at: string
  created_at: string
}

export const REMOVAL_ROW_COLUMNS =
  'id, publisher_id, media_kind, source_image_generation_id, source_video_generation_id, subject, quality, source_width, source_height, source_frame_rate, source_duration_sec, fal_request_id, credit_cost, status, finishing_started_at, processing_started_at, updated_at, created_at'

export const ACTIVE_REMOVAL_STATUSES = ['submitting', 'processing', 'checking', 'finishing'] as const

function priceInput(kind: BackgroundRemovalKind, quality: BackgroundRemovalQuality, source: Pick<RemovalSource, 'durationSec' | 'frameRate'>): BackgroundRemovalPriceInput {
  return kind === 'image'
    ? { kind, quality }
    : { kind, quality, durationSec: source.durationSec ?? 0, frameRate: source.frameRate ?? 0 }
}

export function quoteRemovalCents(kind: BackgroundRemovalKind, quality: BackgroundRemovalQuality, source: Pick<RemovalSource, 'durationSec' | 'frameRate'>): number {
  return backgroundRemovalCents(priceInput(kind, quality, source))
}

// ── Source ─────────────────────────────────────────────────────────────────────────────

/** ENG-2365: a guest's own picture or video filed under a brand they only review is that brand's now. */
async function refuseGuestsBrandFile(
  service: SupabaseClient,
  userId: string,
  table: 'ai_image_generations' | 'ai_video_generations',
  id: string,
  notFound: RemovalError,
): Promise<void> {
  const guest = await checkGuestGeneration(service, userId, table, id)
  if (guest === 'unknown') throw new RemovalError(ACCESS_CHECK_UNAVAILABLE_MESSAGE, 503, 'access_check_unavailable')
  if (guest === 'refused') throw notFound
}

/** The caller's own finished photo or video, or their own upload. Anything else is not found. */
export async function resolveRemovalSource(
  service: SupabaseClient,
  userId: string,
  input: RemovalSourceInput,
): Promise<RemovalSourceRef> {
  const notFound = new RemovalError(input.kind === 'image' ? 'Photo not found' : 'Video not found', 404, 'not_found')
  if (input.kind === 'image') {
    if ('uploadUrl' in input) {
      const path = ownAiImageStoragePath(input.uploadUrl, userId)
      if (!path || !/\.(jpe?g|png|webp)$/i.test(path)) throw notFound
      return { kind: 'image', bucket: AI_IMAGE_BUCKET, storagePath: path, generationId: null }
    }
    const { data: row } = await service
      .from('ai_image_generations')
      .select('id, publisher_id, status, storage_path, image_url, deleted_at')
      .eq('id', input.generationId)
      .eq('publisher_id', userId)
      .maybeSingle()
    if (!row || row.deleted_at) throw notFound
    await refuseGuestsBrandFile(service, userId, 'ai_image_generations', row.id, notFound)
    if (row.status !== 'completed') throw new RemovalError('Wait until the picture finishes', 409, 'not_ready')
    const path = imageObjectPathForSign(row)
    if (!path) throw new RemovalError('This picture is not in our storage yet. Try again in a minute.', 409, 'not_stored')
    return { kind: 'image', bucket: AI_IMAGE_BUCKET, storagePath: path, generationId: row.id }
  }

  if ('uploadUrl' in input) {
    const path = ownAiVideoStoragePath(input.uploadUrl, userId)
    if (!path || !/\.(mp4|mov|webm)$/i.test(path)) throw notFound
    return { kind: 'video', bucket: AI_VIDEO_BUCKET, storagePath: path, generationId: null }
  }
  const { data: row } = await service
    .from('ai_video_generations')
    .select('id, publisher_id, status, storage_path, storage_provider, video_url')
    .eq('id', input.generationId)
    .eq('publisher_id', userId)
    .maybeSingle()
  if (!row) throw notFound
  await refuseGuestsBrandFile(service, userId, 'ai_video_generations', row.id, notFound)
  if (row.status !== 'completed') throw new RemovalError('Wait until the video finishes', 409, 'not_ready')
  const path = videoObjectPathForSign(row)
  if (!path) throw new RemovalError('This video is not in our storage yet. Try again in a minute.', 409, 'not_stored')
  return { kind: 'video', bucket: AI_VIDEO_BUCKET, storagePath: path, generationId: row.id }
}

async function download(url: string, maxBytes: number, tooLarge: string): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) }).catch(() => null)
  if (!response?.ok) throw new RemovalError('Could not read this file', 422, 'unreadable')
  if (Number(response.headers.get('content-length') ?? 0) > maxBytes) throw new RemovalError(tooLarge, 413, 'too_large')
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.byteLength > maxBytes) throw new RemovalError(tooLarge, 413, 'too_large')
  return bytes
}

/** Pure: the reason a video breaks the ticket's limits, or null. Exported for tests. */
export function videoLimitProblem(v: { durationSec: number; frameRate: number; width: number; height: number }): string | null {
  if (v.durationSec > REMOVAL_VIDEO_MAX_SECONDS + 0.5) {
    return `Videos up to ${REMOVAL_VIDEO_MAX_SECONDS} seconds can have their background removed. This one is ${Math.round(v.durationSec)} seconds.`
  }
  if (v.frameRate > REMOVAL_VIDEO_MAX_FPS + 0.5) {
    return `Videos up to ${REMOVAL_VIDEO_MAX_FPS} frames per second are supported. This one is ${Math.round(v.frameRate)}.`
  }
  if (Math.max(v.width, v.height) > REMOVAL_VIDEO_MAX_LONG_SIDE || Math.min(v.width, v.height) > REMOVAL_VIDEO_MAX_SHORT_SIDE) {
    return `Videos up to 1080p are supported. This one is ${v.width}×${v.height}.`
  }
  return null
}

/** Downloads the source once to check its real type, size, length and frame rate. */
export async function inspectRemovalSource(service: SupabaseClient, ref: RemovalSourceRef): Promise<RemovalSource> {
  let signedUrl: string
  try {
    signedUrl = await studioSignedResponseUrl(
      service,
      ref.bucket,
      ref.storagePath,
      ref.kind === 'image' ? IMAGE_SIGNED_TTL_SECONDS : VIDEO_SIGNED_TTL_SECONDS,
    )
  } catch {
    throw new RemovalError(ref.kind === 'image' ? 'Photo not found' : 'Video not found', 404, 'not_found')
  }

  if (ref.kind === 'image') {
    const bytes = await download(signedUrl, REMOVAL_PHOTO_MAX_BYTES, 'Photos up to 10 MB can have their background removed')
    const meta = await sharp(bytes).metadata().catch(() => null)
    if (!meta?.format || !PHOTO_FORMATS.has(meta.format) || !meta.width || !meta.height) {
      throw new RemovalError('Use a JPG, PNG or WebP photo', 422, 'unsupported_format')
    }
    if (Math.max(meta.width, meta.height) > REMOVAL_PHOTO_MAX_SIDE) {
      throw new RemovalError(`Photos up to ${REMOVAL_PHOTO_MAX_SIDE} pixels on the longest side are supported. This one is ${meta.width}×${meta.height}.`, 422, 'too_big')
    }
    return { signedUrl, width: meta.width, height: meta.height, durationSec: null, frameRate: null }
  }

  const bytes = await download(signedUrl, REMOVAL_VIDEO_MAX_BYTES, 'Videos up to 200 MB can have their background removed')
  const container = /\.(mov|webm)$/i.exec(ref.storagePath)?.[1]?.toLowerCase() ?? 'mp4'
  const dir = await mkdtemp(join(tmpdir(), 'removal-'))
  try {
    const file = join(dir, `source.${container}`)
    await writeFile(file, bytes)
    const { durationSeconds, width, height, frameRate } = await probeMedia(file)
    if (!durationSeconds || !width || !height || !frameRate) {
      throw new RemovalError('Could not read this video', 422, 'unreadable')
    }
    const problem = videoLimitProblem({ durationSec: durationSeconds, frameRate, width, height })
    if (problem) throw new RemovalError(problem, 422, 'over_limit')
    return {
      signedUrl,
      width,
      height,
      durationSec: Math.min(durationSeconds, REMOVAL_VIDEO_MAX_SECONDS),
      frameRate: Math.min(frameRate, REMOVAL_VIDEO_MAX_FPS),
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/** Branch previews never reach live fal (critical-invariants); say so before any charge. */
export function assertRemovalVendorReachable(): void {
  if (previewVendorsMustMock()) {
    throw new RemovalError('Background removal runs on staging and production only, not on preview builds.', 503, 'preview_build')
  }
}

// ── Start ──────────────────────────────────────────────────────────────────────────────

export type StartRemovalResult =
  /** `status` is the row's: a replayed start can already be completed or failed. */
  | { kind: 'started'; id: string; status: string; cents: number }
  | { kind: 'price_changed'; cents: number }
  | { kind: 'insufficient'; required: number }

/**
 * ENG-1984: a start the browser already sent with this id (its reply was lost) answers with that
 * run, never a second charge. An id that names someone else's run is refused.
 */
async function replayRemovalStart(service: SupabaseClient, userId: string, id: string): Promise<StartRemovalResult | null> {
  const { data, error } = await service
    .from('background_removals')
    .select('id, publisher_id, status, credit_cost')
    .eq('id', id)
    .maybeSingle()
  if (error) throw new RemovalError('Could not start the background removal. Try again.', 503, 'lookup_failed')
  if (!data) return null
  if (data.publisher_id !== userId) throw new RemovalError('Could not start the background removal. Try again.', 409, 'id_taken')
  return { kind: 'started', id, status: String(data.status), cents: Number(data.credit_cost) }
}

/**
 * Re-checks the source and price, charges, then submits to fal. The charge happens before the
 * submit, so a failed charge never reaches fal. A price above what the person was shown is
 * returned to them to confirm again, never charged silently.
 *
 * `clientJobId` (ENG-1984) is the id the browser picked and saved on the block before calling. It
 * becomes the row id and the charge's dedupe id, so sending the same start again replays the first.
 */
export async function startRemoval(
  service: SupabaseClient,
  userId: string,
  ref: RemovalSourceRef,
  choice: RemovalChoice,
  shownCents: number,
  clientJobId: string | null = null,
): Promise<StartRemovalResult> {
  assertRemovalVendorReachable()
  if (clientJobId) {
    const replay = await replayRemovalStart(service, userId, clientJobId)
    if (replay) return replay
  }
  const id = clientJobId ?? randomUUID()
  const source = await inspectRemovalSource(service, ref)
  const cents = quoteRemovalCents(ref.kind, choice.quality, source)
  if (cents > shownCents) return { kind: 'price_changed', cents }

  const { error: insertError } = await service.from('background_removals').insert({
    id,
    publisher_id: userId,
    media_kind: ref.kind,
    source_image_generation_id: ref.kind === 'image' ? ref.generationId : null,
    source_video_generation_id: ref.kind === 'video' ? ref.generationId : null,
    source_bucket: ref.bucket,
    source_storage_path: ref.storagePath,
    subject: choice.subject,
    quality: choice.quality,
    source_width: source.width,
    source_height: source.height,
    source_frame_rate: source.frameRate,
    source_duration_sec: source.durationSec,
    fal_endpoint: BIREFNET_ENDPOINT[ref.kind],
    credit_cost: cents,
    status: 'charging',
  })
  if (insertError) {
    // Two starts with the same id at once: the one that saved the row runs; this one replays it.
    if (clientJobId && insertError.code === '23505') {
      const replay = await replayRemovalStart(service, userId, clientJobId)
      if (replay) return replay
    }
    console.error('[background-removal] insert failed:', insertError.message)
    throw new RemovalError('Could not start the background removal', 500, 'insert_failed')
  }

  const what = ref.kind === 'image' ? 'photo' : `${Math.round(source.durationSec ?? 0)}s video`
  const { data: balanceAfter, error: deductError } = await service.rpc('deduct_credits', {
    p_publisher_id: userId,
    p_amount: cents,
    p_description: `Background removal — ${what}, ${choice.quality} — ${cents} cents of usage`,
    p_dedupe_id: id,
  })
  if (deductError) {
    if (deductError.message?.includes('Insufficient credits')) {
      await service.from('background_removals').delete().eq('id', id).eq('status', 'charging')
      return { kind: 'insufficient', required: cents }
    }
    // The RPC may have committed before the error reached us. The refund only returns a charge
    // that exists, so it is safe either way.
    console.error('[background-removal] deduct failed:', deductError.message)
    await failAndRefund(service, id, 'charging', 'Could not charge for the background removal')
    throw new RemovalError('Could not charge for the background removal', 500, 'charge_failed')
  }
  // -1: the browser's id already names another of this person's charges (deduct_credits dedupes
  // across products). Never run it free, and never refund: that charge belongs to something else.
  if (clientJobId && balanceAfter === -1) {
    console.error(`[background-removal] ${id}: deduct_credits found an existing charge with this id; not starting`)
    await service.from('background_removals').delete().eq('id', id).eq('status', 'charging')
    throw new RemovalError('Could not start the background removal. Try again.', 409, 'id_taken')
  }

  await service.from('background_removals').update({ status: 'submitting', updated_at: new Date().toISOString() }).eq('id', id).eq('status', 'charging')

  let requestId: string
  try {
    requestId = await submitBirefnet({ kind: ref.kind, sourceUrl: source.signedUrl, subject: choice.subject, quality: choice.quality })
  } catch (error) {
    if (error instanceof FalKlingApiError && error.failureClass !== 'indeterminate') {
      await failAndRefund(service, id, 'submitting', `fal did not take the job: ${error.message}`)
      throw new RemovalError('fal could not take this file. You were not charged.', 502, 'vendor_rejected')
    }
    // The submit may have reached fal with no request id back: hold the charge for a person.
    await service
      .from('background_removals')
      .update({ status: 'checking', error_message: error instanceof Error ? error.message.slice(0, 240) : 'submit outcome unknown', updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('status', 'submitting')
    await reportOpsAlert(service, {
      kind: 'background_removal_unknown',
      dedupeKey: id,
      message: `Background removal ${id}: the fal submit outcome is unknown and there is no request id. Charge held; check fal before refunding.`,
      context: { removalId: id, publisherId: userId, cents },
    })
    return { kind: 'started', id, status: 'checking', cents }
  }

  const now = new Date().toISOString()
  await service
    .from('background_removals')
    .update({ status: 'processing', fal_request_id: requestId, processing_started_at: now, updated_at: now })
    .eq('id', id)
    .eq('status', 'submitting')
  return { kind: 'started', id, status: 'processing', cents }
}

// ── Refund ─────────────────────────────────────────────────────────────────────────────

/** Moves `from` → failed, then refunds once. Never refunds a row another handler already moved. */
export async function failAndRefund(
  service: SupabaseClient,
  id: string,
  from: string | string[],
  reason: string,
): Promise<boolean> {
  const states = Array.isArray(from) ? from : [from]
  const { data: claimed } = await service
    .from('background_removals')
    .update({ status: 'failed', error_message: reason.slice(0, 240), updated_at: new Date().toISOString() })
    .eq('id', id)
    .in('status', states)
    .select('id, publisher_id, credit_cost')
    .maybeSingle()
  if (!claimed) return false

  try { // rpc-trycatch-ok: { error } checked below; try guards a network throw
    const { error } = await service.rpc('refund_background_removal_credits', {
      p_removal_id: id,
      p_description: `Background removal refund — ${reason} — ${claimed.credit_cost} cents`.slice(0, 500),
    })
    if (error) throw new Error(error.message)
  } catch (error) {
    await reportRefundFailure(service, {
      dedupeKey: id,
      message: `Background removal refund of ${claimed.credit_cost} cents failed — ${reason}`,
      context: { table: 'background_removals', rpc: 'refund_background_removal_credits', publisherId: claimed.publisher_id, amount: claimed.credit_cost, error: error instanceof Error ? error.message : String(error) },
    })
  }
  return true
}

// ── Finish ─────────────────────────────────────────────────────────────────────────────

/** A result we can never store (not a fal link, too large). Retrying would not help. */
class UnstorableResultError extends Error {}

function assertFalCdnUrl(url: string): void {
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' || !(parsed.hostname === 'fal.media' || parsed.hostname.endsWith('.fal.media'))) {
    throw new UnstorableResultError('fal returned a link outside fal.media')
  }
}

async function fetchResult(url: string, maxBytes: number): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(240_000) })
  if (!response.ok) throw new Error(`fal download HTTP ${response.status}`)
  if (Number(response.headers.get('content-length') ?? 0) > maxBytes) throw new UnstorableResultError('Result file is too large')
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.byteLength > maxBytes) throw new UnstorableResultError('Result file is too large')
  return bytes
}

/** The PNG as stored: recompressed once when it is above the image bucket's 10 MB limit. */
export async function storablePng(bytes: Buffer): Promise<Buffer> {
  if (bytes.byteLength <= IMAGE_BUCKET_MAX_BYTES) return bytes
  const smaller = await sharp(bytes).png({ compressionLevel: 9, effort: 10 }).toBuffer()
  if (smaller.byteLength > IMAGE_BUCKET_MAX_BYTES) throw new UnstorableResultError('Cut-out is larger than 10 MB')
  return smaller
}

async function copyResult(service: SupabaseClient, row: RemovalRow, file: BirefnetResultFile): Promise<string> {
  assertFalCdnUrl(file.url)
  const generationId = randomUUID()
  const now = new Date().toISOString()

  if (row.media_kind === 'image') {
    const png = await storablePng(await fetchResult(file.url, 50 * 1024 * 1024))
    const storagePath = `${row.publisher_id}/${generationId}.png`
    const imageUrl = await uploadImageToStorage(png, 'image/png', storagePath, service, AI_IMAGE_BUCKET)
    const { error } = await service.from('ai_image_generations').insert({
      id: generationId,
      publisher_id: row.publisher_id,
      prompt: 'Background removed',
      model: 'birefnet-v2',
      size: 'original',
      status: 'completed',
      image_url: imageUrl,
      storage_path: storagePath,
      source: 'power-studio',
    })
    if (error) throw new Error(`Library row insert failed: ${error.message}`)
    return generationId
  }

  const bytes = await fetchResult(file.url, MAX_RESULT_VIDEO_BYTES)
  const stored = await uploadVideoToStorage(bytes, row.publisher_id, generationId, service, true, 'webm')
  const { error } = await service.from('ai_video_generations').insert({
    id: generationId,
    publisher_id: row.publisher_id,
    prompt: 'Background removed',
    model: 'birefnet-v2-video',
    provider: 'fal',
    options: {
      container: 'webm',
      transparent: true,
      backgroundRemoval: { id: row.id, subject: row.subject, quality: row.quality },
    },
    status: 'completed',
    external_task_id: row.fal_request_id,
    storage_path: stored.storagePath,
    storage_provider: stored.storageProvider,
    video_url: stored.videoUrl,
    // Already in our storage: the re-upload cron must never pick this row up.
    reupload_status: 'completed',
    reupload_completed_at: now,
    duration_sec: Math.max(1, Math.round(Number(row.source_duration_sec ?? file.durationSec ?? 0))),
    // Paid for on the background_removals row.
    credit_cost: 0,
    parent_video_id: row.source_video_generation_id,
    completed_at: now,
    completed_via: 'poll',
  })
  if (error) throw new Error(`Library row insert failed: ${error.message}`)
  return generationId
}

async function finish(service: SupabaseClient, row: RemovalRow, file: BirefnetResultFile): Promise<ReconcileOutcome> {
  const now = Date.now()
  const leaseCutoff = new Date(now - FINISHING_LEASE_MS).toISOString()
  // One handler copies the file: claim from an open state, or take over an expired lease.
  const { data: claimed } = await service
    .from('background_removals')
    .update({ status: 'finishing', finishing_started_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString() })
    .eq('id', row.id)
    .or(`status.in.(processing,checking,submitting),and(status.eq.finishing,finishing_started_at.lt.${leaseCutoff})`)
    .select('id')
    .maybeSingle()
  if (!claimed) return 'busy'

  try {
    const generationId = await copyResult(service, row, file)
    const done = new Date().toISOString()
    await service
      .from('background_removals')
      .update({
        status: 'completed',
        [row.media_kind === 'image' ? 'result_image_generation_id' : 'result_video_generation_id']: generationId,
        completed_at: done,
        updated_at: done,
        error_message: null,
      })
      .eq('id', row.id)
      .eq('status', 'finishing')
    recordVendorCost({
      provider: 'fal',
      operation: row.media_kind === 'image' ? 'image_background_removal' : 'video_background_removal',
      costUsd: backgroundRemovalCostUsd(priceInput(row.media_kind, row.quality, {
        durationSec: row.source_duration_sec == null ? null : Number(row.source_duration_sec),
        frameRate: row.source_frame_rate == null ? null : Number(row.source_frame_rate),
      })),
      basis: 'rate_table',
      units: { quality: row.quality, seconds: row.source_duration_sec, fps: row.source_frame_rate },
      externalId: row.fal_request_id,
      attribution: { publisherId: row.publisher_id },
    })
    return 'completed'
  } catch (error) {
    if (error instanceof UnstorableResultError) {
      await failAndRefund(service, row.id, 'finishing', error.message)
      return 'failed'
    }
    // fal finished and billed; its file stays available. Leave the lease to expire and retry.
    console.error(`[background-removal] copy of ${row.id} failed:`, error)
    await service
      .from('background_removals')
      .update({ error_message: error instanceof Error ? error.message.slice(0, 240) : 'copy failed', updated_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('status', 'finishing')
    return 'retry'
  }
}

export type ReconcileOutcome = 'completed' | 'failed' | 'in_flight' | 'checking' | 'busy' | 'retry' | 'skipped'

/** Reads the run at fal and moves our row to match. Safe to run from any number of callers. */
export async function reconcileRemoval(service: SupabaseClient, row: RemovalRow): Promise<ReconcileOutcome> {
  if (row.status === 'completed' || row.status === 'failed' || row.status === 'charging') return 'skipped'
  if (row.status === 'submitting' && Date.now() - Date.parse(row.updated_at) < SUBMIT_STALL_MS) return 'skipped'

  const touch = (patch: Record<string, unknown>) => {
    const now = new Date().toISOString()
    return service.from('background_removals').update({ ...patch, last_checked_at: now, updated_at: now }).eq('id', row.id).eq('status', row.status)
  }

  // No request id: the submit never answered. Nothing to read at fal; a person decides.
  if (!row.fal_request_id) {
    if (row.status === 'submitting') {
      await touch({ status: 'checking', error_message: 'Interrupted between charge and fal submit' })
      await reportOpsAlert(service, {
        kind: 'background_removal_unknown',
        dedupeKey: row.id,
        message: `Background removal ${row.id}: charged but no fal request id. Charge held; check fal before refunding.`,
        context: { removalId: row.id, publisherId: row.publisher_id, cents: row.credit_cost },
      })
    } else {
      await touch({})
    }
    return 'checking'
  }

  let status
  try {
    status = await readBirefnetStatus(row.media_kind, row.fal_request_id)
  } catch {
    await touch({})
    return row.status === 'checking' ? 'checking' : 'in_flight'
  }

  if (status.status === 'not_found') {
    if (row.status !== 'checking') {
      // fal says the request does not exist. Unknown is not failed: hold it for a person.
      await touch({ status: 'checking', error_message: `fal has no record of ${row.fal_request_id}` })
      await reportOpsAlert(service, {
        kind: 'background_removal_unknown',
        dedupeKey: row.id,
        message: `Background removal ${row.id}: fal has no record of request ${row.fal_request_id}. Charge held; check fal before refunding.`,
        context: { removalId: row.id, publisherId: row.publisher_id, cents: row.credit_cost },
      })
    } else {
      await touch({})
    }
    return 'checking'
  }
  if (status.status === 'succeeded') return finish(service, row, status.file)
  if (status.status === 'failed') {
    await failAndRefund(service, row.id, [row.status], `fal failed: ${status.errorMessage}`)
    return 'failed'
  }
  await touch({
    status: row.status === 'finishing' ? 'finishing' : 'processing',
    fal_status: status.status,
    ...(row.processing_started_at ? {} : { processing_started_at: new Date().toISOString() }),
  })
  return 'in_flight'
}
