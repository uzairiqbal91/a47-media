/**
 * ENG-1495 — fal BiRefNet background removal: submit one photo or video, read its status.
 *
 * Submission goes through the shared fal queue client (`submitFalQueueInput`), so a lost POST
 * comes back as `indeterminate` and the caller holds the charge. Results are https links on
 * fal's CDN; the caller copies them into our storage and never shows fal's link.
 */
import {
  classifyFalFailure,
  FalKlingApiError,
  falQueueIdForEndpoint,
  getFalKey,
  submitFalQueueInput,
  type FalBirefnetEndpointId,
} from '@/lib/ai/fal-kling-video-provider'
import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'
import type { BackgroundRemovalQuality } from '@/lib/usage/prices'

const FAL_QUEUE_BASE = 'https://queue.fal.run'

export type BackgroundRemovalKind = 'image' | 'video'
export type BackgroundRemovalSubject = 'product' | 'person' | 'detail'

export const BIREFNET_ENDPOINT: Record<BackgroundRemovalKind, FalBirefnetEndpointId> = {
  image: 'fal-ai/birefnet/v2',
  video: 'fal-ai/birefnet/v2/video',
}

/** "What's in it?" on the block → fal's model. */
export const BIREFNET_MODEL: Record<BackgroundRemovalSubject, string> = {
  product: 'General Use (Light)',
  person: 'Portrait',
  detail: 'Matting',
}

export const BIREFNET_RESOLUTION: Record<BackgroundRemovalQuality, string> = {
  standard: '1024x1024',
  high: '2048x2048',
}

export function isBackgroundRemovalSubject(value: unknown): value is BackgroundRemovalSubject {
  return value === 'product' || value === 'person' || value === 'detail'
}

export function isBackgroundRemovalQuality(value: unknown): value is BackgroundRemovalQuality {
  return value === 'standard' || value === 'high'
}

/** The request body for one run. Video comes back as WebM: the browser-playable type with alpha. */
export function birefnetInput(args: {
  kind: BackgroundRemovalKind
  sourceUrl: string
  subject: BackgroundRemovalSubject
  quality: BackgroundRemovalQuality
}): Record<string, unknown> {
  const shared = {
    model: BIREFNET_MODEL[args.subject],
    operating_resolution: BIREFNET_RESOLUTION[args.quality],
    refine_foreground: true,
    sync_mode: false,
  }
  return args.kind === 'image'
    ? { ...shared, image_url: args.sourceUrl, output_format: 'png' }
    : { ...shared, video_url: args.sourceUrl, video_output_type: 'VP9 (.webm)', video_quality: 'high' }
}

/** Returns fal's request id. Throws FalKlingApiError; `indeterminate` means the POST may have landed. */
export async function submitBirefnet(args: Parameters<typeof birefnetInput>[0]): Promise<string> {
  return submitFalQueueInput(BIREFNET_ENDPOINT[args.kind], birefnetInput(args))
}

export interface BirefnetResultFile {
  url: string
  contentType: string | null
  width: number | null
  height: number | null
  durationSec: number | null
}

export type BirefnetStatus =
  | { status: 'pending' | 'processing' }
  | { status: 'failed'; errorMessage: string; failureClass: ReturnType<typeof classifyFalFailure> }
  | { status: 'succeeded'; file: BirefnetResultFile }
  /** fal has no record of this request id. Unknown, not failed. */
  | { status: 'not_found' }

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

/** Pure: the cut-out file from a fal result body. Exported for tests. */
export function birefnetResultFile(kind: BackgroundRemovalKind, body: unknown): BirefnetResultFile | null {
  if (!body || typeof body !== 'object') return null
  const file = (body as Record<string, unknown>)[kind === 'image' ? 'image' : 'video']
  if (!file || typeof file !== 'object') return null
  const record = file as Record<string, unknown>
  if (typeof record.url !== 'string' || !record.url.startsWith('https://')) return null
  return {
    url: record.url,
    contentType: typeof record.content_type === 'string' ? record.content_type : null,
    width: finiteOrNull(record.width),
    height: finiteOrNull(record.height),
    durationSec: finiteOrNull(record.duration),
  }
}

/** Reads one request at fal. Throws FalKlingApiError when fal cannot be reached or answers 5xx. */
export async function readBirefnetStatus(kind: BackgroundRemovalKind, requestId: string): Promise<BirefnetStatus> {
  assertLiveVendorCallsAllowed('fal')
  const base = `${FAL_QUEUE_BASE}/${falQueueIdForEndpoint(BIREFNET_ENDPOINT[kind])}/requests/${encodeURIComponent(requestId)}`
  const headers = { Authorization: `Key ${getFalKey()}` }

  const statusResponse = await fetch(`${base}/status`, { headers, signal: AbortSignal.timeout(20_000) })
  if (statusResponse.status === 404) return { status: 'not_found' }
  const statusPayload = await statusResponse.json().catch(() => null) as {
    status?: string
    error?: string
    error_type?: string
    detail?: unknown
  } | null
  if (!statusResponse.ok) {
    const message = JSON.stringify(statusPayload?.detail ?? statusPayload?.error ?? 'unknown error')
    throw new FalKlingApiError(`FAL status failed: HTTP ${statusResponse.status} ${message}`.slice(0, 240), classifyFalFailure(statusResponse.status, message), statusResponse.status)
  }
  if (statusPayload?.status === 'IN_QUEUE') return { status: 'pending' }
  if (statusPayload?.status !== 'COMPLETED') return { status: 'processing' }

  const completedError = [statusPayload.error, statusPayload.error_type].find(
    (value): value is string => typeof value === 'string' && value.trim().length > 0,
  )
  if (completedError) {
    return { status: 'failed', errorMessage: completedError.trim(), failureClass: classifyFalFailure(statusResponse.status, completedError.replace(/_/g, ' ')) }
  }

  const resultResponse = await fetch(base, { headers, signal: AbortSignal.timeout(20_000) })
  const result = await resultResponse.json().catch(() => null) as Record<string, unknown> | null
  if (resultResponse.status >= 500) {
    throw new FalKlingApiError(`FAL result failed: HTTP ${resultResponse.status}`, 'retryable', resultResponse.status)
  }
  if (!resultResponse.ok) {
    const message = JSON.stringify(result?.detail ?? result?.error ?? 'unknown error')
    return { status: 'failed', errorMessage: message.slice(0, 240), failureClass: classifyFalFailure(resultResponse.status, message) }
  }
  const file = birefnetResultFile(kind, result)
  if (!file) return { status: 'failed', errorMessage: 'fal finished without a result file', failureClass: 'config' }
  return { status: 'succeeded', file }
}
