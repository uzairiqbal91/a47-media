/**
 * ENG-1250 — Topaz video upscale: price, start and finish one job.
 *
 * Money moves only on our `video_upscales` row: charged with `deduct_credits` (dedupe = row id),
 * refunded only through `refund_video_upscale_credits`. The price is always a fresh Topaz quote
 * made on the server; a price from the browser is only compared, never charged.
 *
 * A job whose outcome at Topaz is unknown is `checking`. A network failure stays there. A status
 * read that is HTTP 404 is refunded once and marked failed after ABSENT_JOB_GRACE_MS. Before that
 * it stays `checking`. A status of `requested` is still refunded on the next read. A running job
 * goes back to processing.
 */
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'
import { probeMedia } from '@/lib/clip-reel/compose-seventy-thirty'
import { ownAiVideoStoragePath } from '@/lib/ai/upload-url-guard'
import {
  acceptTopazRequest,
  alreadyAtTarget,
  createTopazQuote,
  readTopazStatus,
  topazInFlight,
  TopazApiError,
  UPSCALE_MAX_SOURCE_SECONDS,
  upscaleOutputSize,
  type UpscaleSource,
  type UpscaleTarget,
} from '@/lib/ai/topaz-video-upscale'
import { recordVendorCost } from '@/lib/costs/record-vendor-cost'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { ownedStoragePath, plainStoragePath } from '@/lib/storage/owned-storage-path'
import { AI_VIDEO_BUCKET, studioSignedResponseUrl, videoObjectPathForSign, VIDEO_SIGNED_TTL_SECONDS } from '@/lib/storage/studio-signed-playback'
import { uploadVideoToStorage } from '@/lib/storage/upload-video'
import { topazCostUsd, topazUpscaleCents } from '@/lib/usage/prices'
import { absentJobGraceElapsed } from '@/lib/video/absent-job-grace'
import { refundErrorMessage } from '@/lib/video/refund-error'
import { DEFAULT_TOPAZ_MODEL_ID, topazModelLabel, type TopazChoice } from '@/lib/ai/topaz-models'
import { ACCESS_CHECK_UNAVAILABLE_MESSAGE, checkGuestGeneration } from '@/lib/workspace/guest-own-account'

/** Off unless switched on: a new paid action, held off production until Andre's written OK. */
export function videoUpscaleEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.VIDEO_UPSCALE_ENABLED === 'true'
}

const MAX_SOURCE_BYTES = 300 * 1024 * 1024
/** A 4K minute can be large; Topaz's file is held 7 days, so a failed copy is retried, not lost. */
const MAX_RESULT_BYTES = 500 * 1024 * 1024
/** A copy that started this long ago and never finished may be claimed again. */
const FINISHING_LEASE_MS = 10 * 60 * 1000
/** A row charged but not yet accepted for this long was interrupted between the two steps. */
const SUBMIT_STALL_MS = 2 * 60 * 1000

export type UpscaleSourceInput = { generationId: string } | { uploadUrl: string }

export interface UpscaleSourceRef {
  storagePath: string
  generationId: string | null
}

const FOREIGN_PATH = 'That file is not in this account.'

export type RefundClaim = {
  claimed: boolean
  /** True only when this call returned the charge, or there was nothing to return. */
  refunded: boolean
}

export class UpscaleError extends Error {
  constructor(message: string, public readonly status: number, public readonly code: string) {
    super(message)
    this.name = 'UpscaleError'
  }
}

export interface UpscaleQuote {
  cents: number
  credits: number
  requestId: string
  target: UpscaleTarget
  modelId: string
  durationSec: number
  source: { width: number; height: number; frameRate: number }
  output: { width: number; height: number }
  /** Processing seconds Topaz expects once it has the file, upper bound. */
  etaSeconds: number | null
}

export interface UpscaleRow {
  id: string
  publisher_id: string
  source_generation_id: string | null
  target: UpscaleTarget
  topaz_model: string
  topaz_request_id: string
  topaz_credits: number
  credit_cost: number
  status: string
  output_width: number
  output_height: number
  source_duration_sec: number
  processing_started_at: string | null
  finishing_started_at: string | null
  updated_at: string
  created_at: string
}

export const UPSCALE_ROW_COLUMNS =
  'id, publisher_id, source_generation_id, target, topaz_model, topaz_request_id, topaz_credits, credit_cost, status, output_width, output_height, source_duration_sec, processing_started_at, finishing_started_at, updated_at, created_at'

export function isUpscaleTarget(value: unknown): value is UpscaleTarget {
  return value === '1080p' || value === '4k'
}

// ── Source ─────────────────────────────────────────────────────────────────────────────

/** The caller's own finished video, or their own upload. Anything else is not found. */
export async function resolveUpscaleSource(
  service: SupabaseClient,
  userId: string,
  input: UpscaleSourceInput,
): Promise<UpscaleSourceRef> {
  if ('uploadUrl' in input) {
    const path = ownAiVideoStoragePath(input.uploadUrl, userId)
    if (!path || !/\.(mp4|mov)$/i.test(path)) throw new UpscaleError('Video not found', 404, 'not_found')
    return { storagePath: path, generationId: null }
  }
  const { data: row } = await service
    .from('ai_video_generations')
    .select('id, publisher_id, status, storage_path, storage_provider, video_url')
    .eq('id', input.generationId)
    .eq('publisher_id', userId)
    .maybeSingle()
  if (!row) throw new UpscaleError('Video not found', 404, 'not_found')
  // ENG-2365: a guest's own video filed under a brand they only review is that brand's now.
  const guest = await checkGuestGeneration(service, userId, 'ai_video_generations', row.id)
  if (guest === 'unknown') throw new UpscaleError(ACCESS_CHECK_UNAVAILABLE_MESSAGE, 503, 'access_check_unavailable')
  if (guest === 'refused') throw new UpscaleError('Video not found', 404, 'not_found')
  if (row.status !== 'completed') throw new UpscaleError('Wait until the video finishes', 409, 'not_ready')
  const stored = typeof row.storage_path === 'string' ? row.storage_path : null
  if (stored && !ownedStoragePath(userId, stored)) throw new UpscaleError(FOREIGN_PATH, 403, 'foreign_path')
  const path = videoObjectPathForSign(row)
  if (!path) throw new UpscaleError('This video is not in our storage yet. Try again in a minute.', 409, 'not_stored')
  if (!ownedStoragePath(userId, path)) throw new UpscaleError(FOREIGN_PATH, 403, 'foreign_path')
  return { storagePath: path, generationId: row.id }
}

async function signSource(service: SupabaseClient, storagePath: string): Promise<string> {
  try {
    return await studioSignedResponseUrl(service, AI_VIDEO_BUCKET, storagePath, VIDEO_SIGNED_TTL_SECONDS)
  } catch {
    throw new UpscaleError('Video not found', 404, 'not_found')
  }
}

/** Downloads the source once to read its real size, length, shape, frame rate and audio. */
export async function inspectUpscaleSource(service: SupabaseClient, storagePath: string): Promise<UpscaleSource> {
  const plain = plainStoragePath(storagePath)
  if (!plain) throw new UpscaleError(FOREIGN_PATH, 403, 'foreign_path')
  const signedUrl = await signSource(service, plain)
  const response = await fetch(signedUrl, { signal: AbortSignal.timeout(60_000) }).catch(() => null)
  if (!response?.ok) throw new UpscaleError('Could not read this video', 422, 'unreadable')
  const declared = Number(response.headers.get('content-length') ?? 0)
  if (declared > MAX_SOURCE_BYTES) throw new UpscaleError('This video file is too large to upscale', 413, 'too_large')
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.byteLength > MAX_SOURCE_BYTES) throw new UpscaleError('This video file is too large to upscale', 413, 'too_large')

  const container = /\.mov$/i.test(plain) ? 'mov' : 'mp4'
  const dir = await mkdtemp(join(tmpdir(), 'upscale-'))
  try {
    const file = join(dir, `source.${container}`)
    await writeFile(file, bytes)
    const probed = await probeMedia(file)
    const { durationSeconds, width, height, frameRate } = probed
    if (!durationSeconds || !width || !height || !frameRate) {
      throw new UpscaleError('Could not read this video', 422, 'unreadable')
    }
    if (durationSeconds > UPSCALE_MAX_SOURCE_SECONDS + 0.5) {
      throw new UpscaleError(`Videos up to ${UPSCALE_MAX_SOURCE_SECONDS} seconds can be upscaled. This one is ${Math.round(durationSeconds)} seconds.`, 422, 'too_long')
    }
    return {
      signedUrl,
      container,
      sizeBytes: bytes.byteLength,
      durationSec: Math.min(durationSeconds, UPSCALE_MAX_SOURCE_SECONDS),
      frameRate,
      width,
      height,
      hasAudio: probed.hasAudio,
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

// ── Quote ──────────────────────────────────────────────────────────────────────────────

function webhookUrl(upscaleId: string): string | null {
  const secret = process.env.TOPAZ_WEBHOOK_SECRET?.trim()
  const site = process.env.NEXT_PUBLIC_SITE_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')
  if (!secret || !site) return null
  return `${site}/api/webhook/topaz-upscale?token=${encodeURIComponent(secret)}&id=${upscaleId}`
}

/** Free: a fresh Topaz quote for this source and target, priced in usage cents. */
export async function quoteUpscale(
  source: UpscaleSource,
  target: UpscaleTarget,
  upscaleId?: string,
  choice: TopazChoice = { modelId: DEFAULT_TOPAZ_MODEL_ID, settings: {} },
): Promise<UpscaleQuote> {
  if (alreadyAtTarget(source.width, source.height, target)) {
    throw new UpscaleError(target === '4k' ? 'This video is already 4K' : 'This video is already 1080p or sharper', 422, 'already_at_target')
  }
  let quote
  try {
    quote = await createTopazQuote(source, target, upscaleId ? webhookUrl(upscaleId) : null, choice)
  } catch (error) {
    if (error instanceof TopazApiError && error.failureClass === 'rejected') {
      throw new UpscaleError('Topaz could not take this video', 422, 'vendor_rejected')
    }
    throw new UpscaleError('Could not get a price right now. Try again in a minute.', 503, 'vendor_unavailable')
  }
  return {
    cents: topazUpscaleCents(quote.credits),
    credits: quote.credits,
    requestId: quote.requestId,
    target,
    modelId: choice.modelId,
    durationSec: source.durationSec,
    source: { width: source.width, height: source.height, frameRate: source.frameRate },
    output: upscaleOutputSize(source.width, source.height, target),
    etaSeconds: quote.timeRange?.[1] ?? null,
  }
}

// ── Start ──────────────────────────────────────────────────────────────────────────────

export type StartUpscaleResult =
  | { kind: 'started'; id: string; status: 'processing'; cents: number }
  | { kind: 'pending'; id: string; status: 'checking'; cents: number }
  | { kind: 'price_changed'; quote: UpscaleQuote }
  | { kind: 'insufficient'; required: number }

/**
 * ENG-1984: a start the browser already sent with this id (its reply was lost) answers with that
 * run, never a second charge. An id that names someone else's run is refused. A run still being
 * charged or accepted reads as pending; a finished one comes back as started, and the browser's
 * next status read shows it done or failed.
 */
async function replayUpscaleStart(service: SupabaseClient, userId: string, id: string): Promise<StartUpscaleResult | null> {
  const { data, error } = await service
    .from('video_upscales')
    .select('id, publisher_id, status, credit_cost')
    .eq('id', id)
    .maybeSingle()
  if (error) throw new UpscaleError('Could not start the upscale. Try again.', 503, 'lookup_failed')
  if (!data) return null
  if (data.publisher_id !== userId) throw new UpscaleError('Could not start the upscale. Try again.', 409, 'id_taken')
  const cents = Number(data.credit_cost)
  if (data.status === 'charging' || data.status === 'submitting' || data.status === 'checking') {
    return { kind: 'pending', id, status: 'checking', cents }
  }
  return { kind: 'started', id, status: 'processing', cents }
}

/**
 * Re-quotes, charges that price, then accepts the job at Topaz. The charge happens before the
 * accept, so a failed charge never reaches Topaz. A price above what the person was shown is
 * returned to them to confirm again, never charged silently.
 *
 * `clientJobId` (ENG-1984) is optional: the id the browser picked and saved on the block before
 * calling. It becomes the row id and the charge's dedupe id, so sending the same start again
 * replays the first. Callers without one (MCP `resize_ad`) get a fresh id as before; dedupe is on
 * this id only, never on the source clip, since the same clip can be upscaled more than once.
 */
export async function startUpscale(
  service: SupabaseClient,
  userId: string,
  ref: UpscaleSourceRef,
  target: UpscaleTarget,
  shownCents: number,
  choice: TopazChoice = { modelId: DEFAULT_TOPAZ_MODEL_ID, settings: {} },
  clientJobId: string | null = null,
): Promise<StartUpscaleResult> {
  if (clientJobId) {
    const replay = await replayUpscaleStart(service, userId, clientJobId)
    if (replay) return replay
  }
  const id = clientJobId ?? randomUUID()
  const source = await inspectUpscaleSource(service, ref.storagePath)
  const quote = await quoteUpscale(source, target, id, choice)
  if (quote.cents > shownCents) return { kind: 'price_changed', quote }

  const { error: insertError } = await service.from('video_upscales').insert({
    id,
    publisher_id: userId,
    source_generation_id: ref.generationId,
    source_storage_path: ref.storagePath,
    target,
    topaz_model: choice.modelId,
    topaz_settings: choice.settings,
    source_width: source.width,
    source_height: source.height,
    source_frame_rate: source.frameRate,
    source_duration_sec: source.durationSec,
    output_width: quote.output.width,
    output_height: quote.output.height,
    topaz_request_id: quote.requestId,
    topaz_credits: quote.credits,
    credit_cost: quote.cents,
    status: 'charging',
  })
  if (insertError) {
    // Two starts with the same id at once: the one that saved the row runs; this one replays it.
    if (clientJobId && insertError.code === '23505') {
      const replay = await replayUpscaleStart(service, userId, clientJobId)
      if (replay) return replay
    }
    console.error('[video-upscale] insert failed:', insertError.message)
    throw new UpscaleError('Could not start the upscale', 500, 'insert_failed')
  }

  const { data: balanceAfter, error: deductError } = await service.rpc('deduct_credits', {
    p_publisher_id: userId,
    p_amount: quote.cents,
    p_description: `Video upscale to ${target === '4k' ? '4K' : '1080p'} with ${topazModelLabel(choice.modelId)} — ${Math.round(source.durationSec)}s — ${quote.cents} cents of usage`,
    p_dedupe_id: id,
  })
  if (deductError) {
    if (deductError.message?.includes('Insufficient credits')) {
      await service.from('video_upscales').delete().eq('id', id).eq('status', 'charging')
      return { kind: 'insufficient', required: quote.cents }
    }
    // The RPC may have committed before the error reached us. The refund only returns a charge
    // that exists, so it is safe either way.
    console.error('[video-upscale] deduct failed:', deductError.message)
    const refund = await failAndRefund(service, id, 'charging', 'Could not charge for the upscale')
    if (refund.claimed && !refund.refunded) {
      throw new UpscaleError('Could not charge for the upscale. The refund did not go through, so the charge is still on your account.', 500, 'refund_failed')
    }
    throw new UpscaleError('Could not charge for the upscale', 500, 'charge_failed')
  }
  // -1: the browser's id already names another of this person's charges (deduct_credits dedupes
  // across products). Never run it free, and never refund: that charge belongs to something else.
  if (clientJobId && balanceAfter === -1) {
    console.error(`[video-upscale] ${id}: deduct_credits found an existing charge with this id; not starting`)
    await service.from('video_upscales').delete().eq('id', id).eq('status', 'charging')
    throw new UpscaleError('Could not start the upscale. Try again.', 409, 'id_taken')
  }

  await service.from('video_upscales').update({ status: 'submitting', updated_at: new Date().toISOString() }).eq('id', id).eq('status', 'charging')

  try {
    await acceptTopazRequest(quote.requestId)
  } catch (error) {
    if (error instanceof TopazApiError && (error.failureClass === 'rejected' || error.failureClass === 'config')) {
      const refund = await failAndRefund(service, id, 'submitting', 'Topaz did not take the job')
      if (refund.claimed && !refund.refunded) {
        throw new UpscaleError('Topaz did not take this video. The refund did not go through, so the charge is still on your account.', 502, 'refund_failed')
      }
      throw new UpscaleError('Topaz could not take this video. You were not charged.', 502, 'vendor_rejected')
    }
    await service
      .from('video_upscales')
      .update({ status: 'checking', error_message: error instanceof Error ? error.message.slice(0, 240) : 'accept outcome unknown', updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('status', 'submitting')
    return { kind: 'pending', id, status: 'checking', cents: quote.cents }
  }

  const stored = await storeAcceptedUpscale(service, id, quote.requestId)
  if (stored === 'checking') return { kind: 'pending', id, status: 'checking', cents: quote.cents }
  return { kind: 'started', id, status: 'processing', cents: quote.cents }
}

/** The Topaz request id is already on the row. Do not say started until status is processing. */
async function storeAcceptedUpscale(
  service: SupabaseClient,
  id: string,
  requestId: string,
): Promise<'processing' | 'checking'> {
  const write = () => {
    const now = new Date().toISOString()
    return service
      .from('video_upscales')
      .update({ status: 'processing', processing_started_at: now, updated_at: now })
      .eq('id', id)
      .eq('topaz_request_id', requestId)
      .eq('status', 'submitting')
      .select('id, status, topaz_request_id')
      .maybeSingle()
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { data, error } = await write()
    if (!error && data?.status === 'processing' && data.topaz_request_id === requestId) return 'processing'
  }
  await service
    .from('video_upscales')
    .update({
      status: 'checking',
      error_message: 'Topaz accepted the job but the processing write did not stick',
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('topaz_request_id', requestId)
    .in('status', ['submitting', 'processing'])
  return 'checking'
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
    .from('video_upscales')
    .update({ status: 'failed', error_message: reason.slice(0, 240), updated_at: new Date().toISOString() })
    .eq('id', id)
    .in('status', states)
    .select('id, publisher_id, credit_cost')
    .maybeSingle()
  if (!claimed) return { claimed: false, refunded: false }

  try { // rpc-trycatch-ok: { error } checked below; try guards a network throw
    const { error } = await service.rpc('refund_video_upscale_credits', {
      p_upscale_id: id,
      p_description: `Video upscale refund — ${reason} — ${claimed.credit_cost} cents`,
    })
    if (error) throw new Error(error.message)
    return { claimed: true, refunded: true }
  } catch (error) {
    await reportRefundFailure(service, {
      dedupeKey: id,
      message: `Video upscale refund of ${claimed.credit_cost} cents failed — ${reason}`,
      context: { table: 'video_upscales', rpc: 'refund_video_upscale_credits', publisherId: claimed.publisher_id, amount: claimed.credit_cost, error: error instanceof Error ? error.message : String(error) },
    })
    await service.from('video_upscales').update({
      error_message: refundErrorMessage(reason),
      updated_at: new Date().toISOString(),
    }).eq('id', id)
    return { claimed: true, refunded: false }
  }
}

// ── Finish ─────────────────────────────────────────────────────────────────────────────

async function copyResult(service: SupabaseClient, row: UpscaleRow, downloadUrl: string): Promise<string> {
  const parsed = new URL(downloadUrl)
  if (parsed.protocol !== 'https:') throw new Error('Topaz returned a non-https download link')
  const response = await fetch(downloadUrl, { signal: AbortSignal.timeout(240_000) })
  if (!response.ok) throw new Error(`Topaz download HTTP ${response.status}`)
  const declared = Number(response.headers.get('content-length') ?? 0)
  if (declared > MAX_RESULT_BYTES) throw new Error('Upscaled file is larger than 500MB')
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.byteLength > MAX_RESULT_BYTES) throw new Error('Upscaled file is larger than 500MB')

  const generationId = randomUUID()
  const stored = await uploadVideoToStorage(bytes, row.publisher_id, generationId, service, true)
  const now = new Date().toISOString()
  const { error } = await service.from('ai_video_generations').insert({
    id: generationId,
    publisher_id: row.publisher_id,
    prompt: `Upscaled to ${row.target === '4k' ? '4K' : '1080p'} with ${topazModelLabel(row.topaz_model)}`,
    model: 'topaz-proteus',
    provider: 'topaz',
    options: {
      resolution: row.target === '4k' ? '4K' : '1080p',
      upscale: { id: row.id, width: row.output_width, height: row.output_height },
    },
    status: 'completed',
    external_task_id: row.topaz_request_id,
    storage_path: stored.storagePath,
    storage_provider: stored.storageProvider,
    video_url: stored.videoUrl,
    // Already in our storage: the re-upload cron must never pick this row up.
    reupload_status: 'completed',
    reupload_completed_at: now,
    duration_sec: Math.round(Number(row.source_duration_sec)),
    // Paid for on the video_upscales row.
    credit_cost: 0,
    parent_video_id: row.source_generation_id,
    completed_at: now,
    completed_via: 'poll',
  })
  if (error) throw new Error(`Library row insert failed: ${error.message}`)
  return generationId
}

async function finish(service: SupabaseClient, row: UpscaleRow, downloadUrl: string): Promise<'completed' | 'busy' | 'retry'> {
  const now = Date.now()
  const leaseCutoff = new Date(now - FINISHING_LEASE_MS).toISOString()
  // One handler copies the file: claim from an open state, or take over an expired lease.
  const { data: claimed } = await service
    .from('video_upscales')
    .update({ status: 'finishing', finishing_started_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString() })
    .eq('id', row.id)
    .or(`status.in.(processing,checking,submitting),and(status.eq.finishing,finishing_started_at.lt.${leaseCutoff})`)
    .select('id')
    .maybeSingle()
  if (!claimed) return 'busy'

  try {
    const generationId = await copyResult(service, row, downloadUrl)
    const done = new Date().toISOString()
    await service
      .from('video_upscales')
      .update({ status: 'completed', result_generation_id: generationId, completed_at: done, updated_at: done, error_message: null })
      .eq('id', row.id)
      .eq('status', 'finishing')
    recordVendorCost({
      provider: 'topaz',
      operation: 'video_upscale',
      costUsd: topazCostUsd(row.topaz_credits),
      basis: 'rate_table',
      units: { credits: row.topaz_credits, target: row.target, seconds: Number(row.source_duration_sec) },
      externalId: row.topaz_request_id,
      attribution: { publisherId: row.publisher_id },
    })
    return 'completed'
  } catch (error) {
    // Topaz finished and billed; the file waits there for 7 days. Leave the lease to expire and retry.
    console.error(`[video-upscale] copy of ${row.id} failed:`, error)
    await service
      .from('video_upscales')
      .update({ error_message: error instanceof Error ? error.message.slice(0, 240) : 'copy failed', updated_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('status', 'finishing')
    return 'retry'
  }
}

export type ReconcileOutcome = 'completed' | 'failed' | 'in_flight' | 'checking' | 'busy' | 'retry' | 'skipped'

/** Reads the job at Topaz and moves our row to match. Safe to run from any number of callers. */
export async function reconcileUpscale(service: SupabaseClient, row: UpscaleRow): Promise<ReconcileOutcome> {
  if (row.status === 'completed' || row.status === 'failed' || row.status === 'charging') return 'skipped'
  if (row.status === 'submitting' && Date.now() - Date.parse(row.updated_at) < SUBMIT_STALL_MS) return 'skipped'

  const touch = (patch: Record<string, unknown>) => {
    const now = new Date().toISOString()
    return service.from('video_upscales').update({ ...patch, last_checked_at: now, updated_at: now }).eq('id', row.id).eq('status', row.status)
  }

  let status
  try {
    status = await readTopazStatus(row.topaz_request_id)
  } catch (error) {
    if (error instanceof TopazApiError && error.httpStatus === 404) {
      const why = `Topaz has no record of request ${row.topaz_request_id}.`
      if (absentJobGraceElapsed(row.created_at)) {
        await failAndRefund(service, row.id, [row.status], why)
        return 'failed'
      }
      if (row.status !== 'checking') {
        await touch({ status: 'checking', error_message: error.message.slice(0, 240) })
        await reportOpsAlert(service, {
          kind: 'video_upscale_unknown',
          dedupeKey: row.id,
          message: `Video upscale ${row.id}: ${why} Charge held; check Topaz before refunding.`,
          context: { upscaleId: row.id, publisherId: row.publisher_id, cents: row.credit_cost },
        })
      } else {
        await touch({})
      }
      return 'checking'
    }
    return row.status === 'checking' ? 'checking' : 'in_flight'
  }

  if (status.status === 'complete') {
    if (!status.downloadUrl) return 'in_flight'
    return finish(service, row, status.downloadUrl)
  }
  if (status.status === 'failed' || status.status === 'canceled') {
    const reason = status.errorCode ? `Topaz ${status.status}: ${status.errorCode}` : `Topaz ${status.status}`
    await failAndRefund(service, row.id, [row.status], reason)
    return 'failed'
  }
  if (status.status === 'requested') {
    // Never accepted: Topaz reserved nothing, so the charge goes back.
    if (row.status === 'submitting' || row.status === 'checking') {
      await failAndRefund(service, row.id, [row.status], 'Topaz never started the job')
      return 'failed'
    }
    return 'in_flight'
  }
  if (topazInFlight(status.status)) {
    await touch({
      status: row.status === 'finishing' ? 'finishing' : 'processing',
      topaz_status: status.status,
      topaz_progress: status.progress,
      ...(row.processing_started_at ? {} : { processing_started_at: new Date().toISOString() }),
    })
    return 'in_flight'
  }
  await touch({ topaz_status: status.status })
  return row.status === 'checking' ? 'checking' : 'in_flight'
}
