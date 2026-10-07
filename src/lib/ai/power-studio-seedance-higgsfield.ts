/**
 * Temporary Power Studio route: Seedance 2.5 runs on Higgsfield instead of BytePlus.
 *
 * Scoped to requests that send client_source "power-studio" and model seedance-2-5.
 * AI Videos stays on BytePlus. The route is on through 30 September 2026 (UTC) and new runs
 * go back to BytePlus at 1 October 2026 00:00 UTC. Set POWER_STUDIO_SEEDANCE_ROUTE=byteplus
 * to turn it off sooner. Jobs already submitted to Higgsfield still finish after the cutoff.
 *
 * Publisher credits are still reserved up front and refunded when Higgsfield refuses or
 * the render fails. Pictures, clips, and audio are copied onto Higgsfield before submit;
 * a failed copy refunds and does not start a generation. An uncertain submit is left in
 * processing and is not refunded or resent.
 * Higgsfield does not return BytePlus token usage, so a finished job keeps the reserved
 * credits (usage_reconciliation_status no-adjustment) and is not settled by the BytePlus poller.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { safeFetch } from '@/lib/net/safe-fetch'
import { reportProviderQuotaExhausted } from '@/lib/ops/report-provider-quota'
import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'
import { parseSupabaseVideoUrl } from '@/lib/storage/parseSupabaseVideoUrl'
import { AI_VIDEO_BUCKET } from '@/lib/storage/studio-signed-playback'
import { uploadVideoToStorage } from '@/lib/storage/upload-video'
import {
  getGenerationStatus,
  HiggsfieldError,
  isAmbiguousSubmitFailure,
  submitGeneration,
  uploadInputFile,
  type HiggsfieldStatusResult,
} from '@/lib/studio/higgsfield-client'
import {
  buildSubmission,
  SEEDANCE_25,
  type ResolvedInputs,
  type Submission,
} from '@/lib/studio/models'
import { recordVideoGenerationCost } from '@/lib/costs/video-cost'

const HIGGSFIELD_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const
const MAX_VIDEO_BYTES = 100 * 1024 * 1024
const STALE_COPY_MS = 90_000
/** Shown on the job when our file never reached Higgsfield. A generation was not submitted. */
const FILE_SEND_FAILURE = 'The picture could not be sent.'
const MEDIA_URL_FIELDS = ['image_url', 'end_image_url', 'last_image_url', 'image_urls', 'video_urls', 'audio_urls'] as const
const CONTENT_TYPE_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
}
/** New Power Studio Seedance 2.5 runs use BytePlus from this instant. Same clock as the Kling price change. */
const POWER_STUDIO_HIGGSFIELD_ENDS_AT = Date.UTC(2026, 9, 1)

export function powerStudioUsesHiggsfieldSeedance(
  clientSource: unknown,
  model: string,
  env: Record<string, string | undefined> = process.env,
  at = Date.now(),
): boolean {
  if (at >= POWER_STUDIO_HIGGSFIELD_ENDS_AT) return false
  if (clientSource !== 'power-studio' || model !== 'seedance-2-5') return false
  return (env.POWER_STUDIO_SEEDANCE_ROUTE ?? 'higgsfield').trim().toLowerCase() !== 'byteplus'
}

type PublisherReference = { url?: unknown; role?: unknown; type?: unknown }

export function higgsfieldSubmissionFromPublisherOptions(
  prompt: string,
  options: {
    ratio?: string
    duration?: number
    resolution?: string
    generateAudio?: boolean
    references?: PublisherReference[]
  },
): { submission: Submission; error: null } | { submission: null; error: string } {
  const inputs: ResolvedInputs = {
    startUrl: null,
    endUrl: null,
    referenceUrls: [],
    referenceVideoUrls: [],
    referenceAudioUrls: [],
    sourceUrl: null,
    sourceTask: null,
  }
  for (const ref of options.references ?? []) {
    if (typeof ref.url !== 'string' || !ref.url) continue
    const role = typeof ref.role === 'string' ? ref.role : ''
    const type = typeof ref.type === 'string' ? ref.type : ''
    if (role === 'first_frame') inputs.startUrl = ref.url
    else if (role === 'last_frame') inputs.endUrl = ref.url
    else if (role === 'reference_video' || type === 'video') inputs.referenceVideoUrls.push(ref.url)
    else if (role === 'reference_audio' || type === 'audio') inputs.referenceAudioUrls.push(ref.url)
    else inputs.referenceUrls.push(ref.url)
  }
  if (inputs.referenceUrls.length > SEEDANCE_25.supports.references) {
    return {
      submission: null,
      error: `Seedance 2.5 takes up to ${SEEDANCE_25.supports.references} reference pictures.`,
    }
  }
  const ratio = HIGGSFIELD_RATIOS.includes(options.ratio as (typeof HIGGSFIELD_RATIOS)[number])
    ? options.ratio!
    : '16:9'
  const duration = options.duration === -1 || !options.duration ? 5 : options.duration
  if (options.resolution === '1080p') {
    return {
      submission: null,
      error: 'Seedance 2.5 at 1080p is not available on this route. Choose 480p or 720p.',
    }
  }
  const resolution = options.resolution === '480p' ? '480p' : '720p'
  return buildSubmission(SEEDANCE_25, prompt, {
    aspect_ratio: ratio,
    duration,
    resolution,
    generate_audio: options.generateAudio === true,
  }, inputs)
}

function ownedStudioObject(url: string, publisherId: string): { bucket: string; path: string } | null {
  if (!publisherId || !url) return null
  const { bucket, path } = parseSupabaseVideoUrl(url)
  if (bucket !== AI_VIDEO_BUCKET && bucket !== AI_IMAGE_BUCKET) return null
  if (!path || path === url) return null
  let decoded: string
  try {
    decoded = path.split('/').map((segment) => decodeURIComponent(segment)).join('/')
  } catch {
    return null
  }
  const segments = decoded.split('/').filter(Boolean)
  if (segments.length < 2 || segments[0] !== publisherId) return null
  if (segments.some((segment) => segment === '.' || segment === '..')) return null
  return { bucket, path: segments.join('/') }
}

function contentTypeForPath(path: string): string | null {
  const base = path.split('/').pop() ?? ''
  const dot = base.lastIndexOf('.')
  if (dot < 0) return null
  return CONTENT_TYPE_BY_EXT[base.slice(dot + 1).toLowerCase()] ?? null
}

async function uploadOwnedStudioObject(
  client: SupabaseClient,
  located: { bucket: string; path: string },
): Promise<string> {
  const contentType = contentTypeForPath(located.path)
  if (!contentType) throw new Error(FILE_SEND_FAILURE)
  const { data, error } = await client.storage.from(located.bucket).download(located.path)
  if (error || !data) {
    console.error('[ai-videos] Could not read Power Studio file', located.bucket, located.path, error?.message)
    throw new Error(FILE_SEND_FAILURE)
  }
  const bytes = Buffer.from(await data.arrayBuffer())
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_VIDEO_BYTES) throw new Error(FILE_SEND_FAILURE)
  return uploadInputFile(bytes, contentType)
}

/**
 * Copy picture, clip, and audio inputs onto Higgsfield before submit.
 * Text-only bodies are unchanged. Higgsfield's links stay in memory: the saved row
 * already holds our durable pointer, and Higgsfield's files expire.
 */
async function rehostPowerStudioMedia(
  client: SupabaseClient,
  publisherId: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  let sawMedia = false
  for (const field of MEDIA_URL_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(body, field)) continue
    const value = body[field]
    if (value == null) continue
    if (typeof value === 'string') {
      if (!value) throw new Error(FILE_SEND_FAILURE)
      sawMedia = true
      continue
    }
    if (Array.isArray(value)) {
      if (value.length > 0) sawMedia = true
      continue
    }
    throw new Error(FILE_SEND_FAILURE)
  }
  if (!sawMedia) return body

  assertLiveVendorCallsAllowed('higgsfield')
  const cache = new Map<string, Promise<string>>()
  const rehostUrl = (url: string): Promise<string> => {
    const located = ownedStudioObject(url, publisherId)
    if (!located) return Promise.reject(new Error(FILE_SEND_FAILURE))
    const key = `${located.bucket}/${located.path}`
    let pending = cache.get(key)
    if (!pending) {
      pending = uploadOwnedStudioObject(client, located)
      cache.set(key, pending)
    }
    return pending
  }

  const next: Record<string, unknown> = { ...body }
  for (const field of MEDIA_URL_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(body, field)) continue
    const value = body[field]
    if (typeof value === 'string' && value) {
      next[field] = await rehostUrl(value)
    } else if (Array.isArray(value) && value.length > 0) {
      next[field] = await Promise.all(value.map(async (item) => {
        if (typeof item !== 'string' || !item) throw new Error(FILE_SEND_FAILURE)
        return rehostUrl(item)
      }))
    }
  }
  return next
}

async function failPowerStudioHiggsfieldRow(
  client: SupabaseClient,
  rowId: string,
  publisherId: string,
  perVideoCost: number,
  errMsg: string,
): Promise<void> {
  const { data: claimed } = await client
    .from('ai_video_generations')
    .update({ status: 'failed', error_message: errMsg })
    .eq('id', rowId)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle()
  if (claimed) await refundVideoCredits(client, rowId, publisherId, perVideoCost, errMsg)
}

export async function submitPowerStudioHiggsfieldJobs(
  client: SupabaseClient,
  args: {
    rowIds: string[]
    publisherId: string
    perVideoCost: number
    submission: Submission
  },
): Promise<void> {
  let submission = args.submission
  try {
    submission = {
      ...args.submission,
      body: await rehostPowerStudioMedia(client, args.publisherId, args.submission.body),
    }
  } catch (err) {
    // File copy happens before submitGeneration. A storage 500 is a definite miss, not an
    // uncertain generation, so the credit comes back and nothing is sent again.
    console.error('[ai-videos] Power Studio file was not copied onto Higgsfield', err)
    await Promise.allSettled(args.rowIds.map((rowId) => failPowerStudioHiggsfieldRow(
      client,
      rowId,
      args.publisherId,
      args.perVideoCost,
      FILE_SEND_FAILURE,
    )))
    return
  }

  await Promise.allSettled(args.rowIds.map(async (rowId) => {
    try {
      assertLiveVendorCallsAllowed('higgsfield')
      const submitted = await submitGeneration(submission.endpoint, submission.body)
      const { error } = await client
        .from('ai_video_generations')
        .update({
          status: 'processing',
          external_task_id: submitted.requestId,
          processing_started_at: new Date().toISOString(),
        })
        .eq('id', rowId)
        .eq('status', 'pending')
      if (error) {
        console.error('[ai-videos] Higgsfield accepted', submitted.requestId, 'but the row write failed', rowId, error)
      }
    } catch (err) {
      if (isAmbiguousSubmitFailure(err)) {
        console.error('[ai-videos] Higgsfield submit outcome unknown; not re-sending', rowId, err)
        await client
          .from('ai_video_generations')
          .update({
            status: 'processing',
            processing_started_at: new Date().toISOString(),
            error_message: 'Higgsfield submission outcome is uncertain; automatic resubmission disabled',
          })
          .eq('id', rowId)
          .eq('status', 'pending')
        return
      }
      const message = err instanceof Error ? err.message : 'Unknown error'
      if (err instanceof HiggsfieldError && err.kind === 'credits') {
        await reportProviderQuotaExhausted(client, 'higgsfield', message)
      }
      const errMsg = `Failed to submit: ${message}`.slice(0, 200)
      await failPowerStudioHiggsfieldRow(client, rowId, args.publisherId, args.perVideoCost, errMsg)
    }
  }))
}

type HiggsfieldPublisherRow = {
  id: string
  publisher_id: string
  credit_cost: number
  external_task_id: string
  status: string
  updated_at: string
}

async function downloadHiggsfieldVideo(url: string, timeoutMs: number): Promise<Buffer> {
  const res = await safeFetch(url, { signal: AbortSignal.timeout(timeoutMs) }, { connectTimeIpCheck: true })
  if (!res.ok) throw new Error(`Higgsfield file host answered ${res.status}`)
  const declared = Number(res.headers.get('content-length') ?? '0')
  if (declared > MAX_VIDEO_BYTES) throw new Error('Higgsfield video is too large to store')
  if (!res.body) throw new Error('Higgsfield file host sent no body')
  const chunks: Uint8Array[] = []
  let received = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    received += value.byteLength
    if (received > MAX_VIDEO_BYTES) {
      await reader.cancel().catch(() => undefined)
      throw new Error('Higgsfield video is too large to store')
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

function terminalFailure(status: HiggsfieldStatusResult): string | null {
  if (status.status === 'failed') return (status.error || 'Video generation failed').slice(0, 200)
  if (status.status === 'nsfw') return 'Content blocked by the video provider'
  if (status.status === 'canceled') return 'Video generation was canceled'
  return null
}

/** Poll one Power Studio Higgsfield job and copy a finished video into our storage. */
export async function advanceHiggsfieldPublisherJob(
  client: SupabaseClient,
  row: HiggsfieldPublisherRow,
  opts: { downloadTimeoutMs?: number } = {},
): Promise<'pending' | 'completed' | 'failed' | 'skipped'> {
  if (row.status === 'downloading') {
    const age = Date.now() - new Date(row.updated_at).getTime()
    if (age < STALE_COPY_MS) return 'pending'
    const { data: reclaimed } = await client
      .from('ai_video_generations')
      .update({ status: 'processing', updated_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('status', 'downloading')
      .select('id')
      .maybeSingle()
    if (!reclaimed) return 'skipped'
  }

  await client
    .from('ai_video_generations')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', row.id)
    .eq('status', 'processing')

  assertLiveVendorCallsAllowed('higgsfield')
  const status = await getGenerationStatus(row.external_task_id)
  const failure = terminalFailure(status)
  if (failure) {
    const { data: claimed } = await client
      .from('ai_video_generations')
      .update({ status: 'failed', error_message: failure })
      .eq('id', row.id)
      .in('status', ['processing', 'downloading'])
      .select('id')
      .maybeSingle()
    if (!claimed) return 'skipped'
    await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, failure)
    return 'failed'
  }
  if (status.status !== 'completed' || status.outputUrls.length === 0) return 'pending'

  const videoUrl = status.outputUrls[status.outputUrls.length - 1]
  const { data: copying } = await client
    .from('ai_video_generations')
    .update({ status: 'downloading', updated_at: new Date().toISOString() })
    .eq('id', row.id)
    .eq('status', 'processing')
    .select('id')
    .maybeSingle()
  if (!copying) return 'skipped'

  try {
    const bytes = await downloadHiggsfieldVideo(videoUrl, opts.downloadTimeoutMs ?? 20_000)
    const uploaded = await uploadVideoToStorage(bytes, row.publisher_id, row.id, client)
    const now = new Date().toISOString()
    const { data: done } = await client
      .from('ai_video_generations')
      .update({
        status: 'completed',
        video_url: uploaded.videoUrl,
        provider_video_url: videoUrl,
        storage_path: uploaded.storagePath,
        storage_provider: uploaded.storageProvider,
        reupload_status: 'completed',
        reupload_completed_at: now,
        completed_at: now,
        completed_via: 'poll',
        usage_reconciliation_status: 'no-adjustment',
        usage_reconciled_at: now,
      })
      .eq('id', row.id)
      .eq('status', 'downloading')
      .select('id')
      .maybeSingle()
    if (!done) return 'skipped'
    recordVideoGenerationCost(client, row.id)
    return 'completed'
  } catch (err) {
    console.error('[ai-videos] Higgsfield copy failed; will retry', row.id, err instanceof Error ? err.message : err)
    await client
      .from('ai_video_generations')
      .update({ status: 'processing' })
      .eq('id', row.id)
      .eq('status', 'downloading')
    return 'pending'
  }
}

export async function advanceHiggsfieldPublisherJobs(
  client: SupabaseClient,
  opts: { limit?: number; downloadTimeoutMs?: number } = {},
): Promise<{ polled: number; completed: number; failed: number }> {
  const { data, error } = await client
    .from('ai_video_generations')
    .select('id, publisher_id, credit_cost, external_task_id, status, updated_at')
    .eq('provider', 'higgsfield')
    .eq('options->>executionRoute', 'higgsfield')
    .in('status', ['processing', 'downloading'])
    .not('external_task_id', 'is', null)
    .order('updated_at', { ascending: true })
    .limit(opts.limit ?? 5)
  if (error || !data) return { polled: 0, completed: 0, failed: 0 }

  let completed = 0
  let failed = 0
  for (const row of data) {
    if (!row.external_task_id) continue
    try {
      const outcome = await advanceHiggsfieldPublisherJob(client, {
        id: row.id,
        publisher_id: row.publisher_id,
        credit_cost: row.credit_cost,
        external_task_id: row.external_task_id,
        status: row.status,
        updated_at: row.updated_at,
      }, { downloadTimeoutMs: opts.downloadTimeoutMs ?? 60_000 })
      if (outcome === 'completed') completed += 1
      if (outcome === 'failed') failed += 1
    } catch (err) {
      console.error('[ai-videos] Higgsfield poll failed', row.id, err instanceof Error ? err.message : err)
    }
  }
  return { polled: data.length, completed, failed }
}

export async function hasHiggsfieldPublisherWork(client: SupabaseClient): Promise<boolean> {
  const { data, error } = await client
    .from('ai_video_generations')
    .select('id')
    .eq('provider', 'higgsfield')
    .eq('options->>executionRoute', 'higgsfield')
    .in('status', ['processing', 'downloading'])
    .limit(1)
  if (error) return true
  return (data?.length ?? 0) > 0
}
