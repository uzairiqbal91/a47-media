import { createHash, createHmac, createPublicKey, timingSafeEqual, verify } from 'crypto'
import type { JsonWebKey as CryptoJsonWebKey } from 'crypto'
import sharp from 'sharp'
import { foldNegativeIntoPrompt } from '@/lib/ai/seedance-prompt-kit'
import { klingSubmitOptionsFromStored, signKlingSubmitMedia, type KlingFailureClass, type KlingSubmitOptions, type KlingTaskState } from '@/lib/ai/kling-video-provider'
import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'
import { studioUrlForVendorFetch } from '@/lib/storage/studio-signed-playback'

const FAL_QUEUE_BASE = 'https://queue.fal.run'
// FAL returns queue lifecycle URLs at the model-family level, not the inference endpoint
// used for submission. For example an O3 request submitted to
// fal-ai/kling-video/o3/standard/reference-to-video is polled under fal-ai/kling-video.
const FAL_KLING_QUEUE_ID = 'fal-ai/kling-video'
const FAL_JWKS_URL = 'https://rest.fal.ai/.well-known/jwks.json'
const WEBHOOK_CLOCK_SKEW_SECONDS = 300
const JWKS_CACHE_MS = 24 * 60 * 60 * 1000

export type KlingTransport = 'fal' | 'direct'
export type FalMinimaxEndpointId =
  | 'minimax/h3-max/text-to-video'
  | 'minimax/h3-max/image-to-video'
  | 'minimax/h3-max/reference-to-video'
export type FalKlingEndpointId =
  | 'fal-ai/kling-video/v3/standard/text-to-video'
  | 'fal-ai/kling-video/v3/pro/text-to-video'
  | 'fal-ai/kling-video/v3/4k/text-to-video'
  | 'fal-ai/kling-video/v3/standard/image-to-video'
  | 'fal-ai/kling-video/v3/pro/image-to-video'
  | 'fal-ai/kling-video/v3/4k/image-to-video'
  | 'fal-ai/kling-video/v3/turbo/standard/text-to-video'
  | 'fal-ai/kling-video/v3/turbo/pro/text-to-video'
  | 'fal-ai/kling-video/v3/turbo/standard/image-to-video'
  | 'fal-ai/kling-video/v3/turbo/pro/image-to-video'
  | 'fal-ai/kling-video/o3/standard/reference-to-video'
  | 'fal-ai/kling-video/o3/pro/reference-to-video'
  | 'fal-ai/kling-video/o3/4k/reference-to-video'
  | 'fal-ai/kling-video/v3/standard/motion-control'
  | 'fal-ai/kling-video/v3/pro/motion-control'

/** ENG-1249 — Power Studio Reframe. Not a stored Kling endpoint, so it is not in FAL_ENDPOINTS. */
export type FalLumaEndpointId = 'luma/agent/ray/v3.2/reframe'

/** ENG-1495 — background removal. Polled under `fal-ai/birefnet` (first two path segments). */
export type FalBirefnetEndpointId = 'fal-ai/birefnet/v2' | 'fal-ai/birefnet/v2/video'

/** ENG-1779 — Seedance face overflow. Stored on the row so the poll and the callback can read it. */
export type FalSeedanceEndpointId =
  | 'bytedance/seedance-2.0/reference-to-video'
  | 'bytedance/seedance-2.5/reference-to-video'

export type FalEndpointId = FalKlingEndpointId | FalMinimaxEndpointId | FalLumaEndpointId | FalBirefnetEndpointId | FalSeedanceEndpointId

const FAL_ENDPOINTS = new Set<FalEndpointId>([
  'minimax/h3-max/text-to-video',
  'minimax/h3-max/image-to-video',
  'minimax/h3-max/reference-to-video',
  'fal-ai/kling-video/v3/standard/text-to-video',
  'fal-ai/kling-video/v3/pro/text-to-video',
  'fal-ai/kling-video/v3/4k/text-to-video',
  'fal-ai/kling-video/v3/standard/image-to-video',
  'fal-ai/kling-video/v3/pro/image-to-video',
  'fal-ai/kling-video/v3/4k/image-to-video',
  'fal-ai/kling-video/v3/turbo/standard/text-to-video',
  'fal-ai/kling-video/v3/turbo/pro/text-to-video',
  'fal-ai/kling-video/v3/turbo/standard/image-to-video',
  'fal-ai/kling-video/v3/turbo/pro/image-to-video',
  'fal-ai/kling-video/o3/standard/reference-to-video',
  'fal-ai/kling-video/o3/pro/reference-to-video',
  'fal-ai/kling-video/o3/4k/reference-to-video',
  'fal-ai/kling-video/v3/standard/motion-control',
  'fal-ai/kling-video/v3/pro/motion-control',
  'bytedance/seedance-2.0/reference-to-video',
  'bytedance/seedance-2.5/reference-to-video',
])

export type FalFailureClass = 'retryable' | 'moderation' | 'config' | 'indeterminate'

export class FalKlingApiError extends Error {
  readonly httpStatus?: number
  readonly failureClass: FalFailureClass

  constructor(message: string, failureClass: FalFailureClass, httpStatus?: number) {
    super(message)
    this.name = 'FalKlingApiError'
    this.failureClass = failureClass
    this.httpStatus = httpStatus
  }
}

export function getKlingTransport(stored: Record<string, unknown>): KlingTransport {
  return stored.transport === 'fal' ? 'fal' : 'direct'
}

export function useFalForNewKlingJobs(): boolean {
  return process.env.FAL_KLING_ENABLED !== 'false'
}

/** Persist execution metadata on the row the drain and submit paths both read. */
export function attachKlingExecutionMetadata(
  options: Record<string, unknown>,
  modelSlug: string,
  useFal: boolean,
): Record<string, unknown> {
  if (!useFal) return { ...options, transport: 'direct' as const }
  return {
    ...options,
    transport: 'fal' as const,
    falEndpointId: resolveFalKlingEndpoint(modelSlug, klingSubmitOptionsFromStored(options)),
  }
}

export async function validateFalKlingImageAspectRatios(urls: string[]): Promise<string | null> {
  for (const url of urls) {
    const fetchUrl = await studioUrlForVendorFetch(url)
    let response: Response
    try {
      response = await fetch(fetchUrl, { signal: AbortSignal.timeout(15_000) })
    } catch {
      return 'Unable to inspect a Kling reference image. Please re-upload it and try again.'
    }
    if (!response.ok) return 'Unable to inspect a Kling reference image. Please re-upload it and try again.'
    const metadata = await sharp(Buffer.from(await response.arrayBuffer())).metadata().catch(() => null)
    if (!metadata?.width || !metadata.height) return 'Unable to read a Kling reference image. Please use JPEG, PNG, or WebP.'
    const ratio = metadata.width / metadata.height
    if (ratio < 0.4 || ratio > 2.5) {
      return `Kling reference images must have an aspect ratio between 0.4 and 2.5. This image is ${metadata.width}×${metadata.height}.`
    }
  }
  return null
}

export async function inspectFalMotionVideoDuration(url: string): Promise<number> {
  const response = await fetch(await studioUrlForVendorFetch(url), { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new FalKlingApiError('Unable to inspect the Motion Control video', 'config')
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength > 50 * 1024 * 1024) throw new FalKlingApiError('Motion Control video exceeds 50 MB', 'config')
  const durationSeconds = parseIsoMediaDuration(bytes)
  if (!durationSeconds || !Number.isFinite(durationSeconds)) {
    throw new FalKlingApiError('Unable to read the Motion Control video duration', 'config')
  }
  return durationSeconds
}

export function parseIsoMediaDuration(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let offset = 4; offset + 24 <= bytes.byteLength; offset++) {
    if (bytes[offset] !== 0x6d || bytes[offset + 1] !== 0x76 || bytes[offset + 2] !== 0x68 || bytes[offset + 3] !== 0x64) continue
    const version = bytes[offset + 4]
    const timescaleOffset = version === 1 ? offset + 28 : offset + 16
    const durationOffset = version === 1 ? offset + 32 : offset + 20
    if (durationOffset + (version === 1 ? 8 : 4) > bytes.byteLength) continue
    const timescale = view.getUint32(timescaleOffset)
    if (!timescale) continue
    const duration = version === 1
      ? Number(view.getBigUint64(durationOffset))
      : view.getUint32(durationOffset)
    const seconds = duration / timescale
    if (Number.isFinite(seconds) && seconds > 0) return seconds
  }
  return null
}

export function resolveFalKlingEndpoint(
  modelSlug: string,
  options: Pick<KlingSubmitOptions, 'resolution' | 'firstFrameUrl' | 'lastFrameUrl' | 'referenceImageUrls' | 'motionControl'>,
): FalKlingEndpointId {
  const is4k = options.resolution.toLowerCase() === '4k'
  if (is4k && (modelSlug === 'kling-3-0-turbo' || modelSlug === 'kling-3-0-motion' || options.motionControl)) {
    throw new FalKlingApiError('Kling Turbo and Motion Control do not support 4K on FAL', 'config')
  }
  const quality = is4k ? '4k' : options.resolution === '1080p' ? 'pro' : 'standard'
  if (modelSlug === 'kling-3-0-motion' || options.motionControl) {
    return `fal-ai/kling-video/v3/${quality}/motion-control` as FalKlingEndpointId
  }
  if (modelSlug === 'kling-3-0-omni') {
    return `fal-ai/kling-video/o3/${quality}/reference-to-video` as FalKlingEndpointId
  }
  if (modelSlug === 'kling-3-0-turbo') {
    if (options.lastFrameUrl || (options.referenceImageUrls?.length ?? 0) > 0) {
      throw new FalKlingApiError('Kling 3.0 Turbo does not take a last frame or reference images', 'config')
    }
    const kind = options.firstFrameUrl ? 'image-to-video' : 'text-to-video'
    return `fal-ai/kling-video/v3/turbo/${quality}/${kind}` as FalKlingEndpointId
  }
  if (modelSlug === 'kling-3-0') {
    return `fal-ai/kling-video/v3/${quality}/${options.firstFrameUrl ? 'image-to-video' : 'text-to-video'}` as FalKlingEndpointId
  }
  throw new FalKlingApiError(`Unsupported Kling model slug: ${modelSlug}`, 'config')
}

export function buildFalKlingInput(
  endpointId: FalKlingEndpointId,
  prompt: string,
  options: KlingSubmitOptions,
  negativePrompt?: string | null,
): Record<string, unknown> {
  if (options.lastFrameUrl && !options.firstFrameUrl) {
    throw new FalKlingApiError('Kling: last frame requires a first frame', 'config')
  }

  const isTurbo = endpointId.includes('/turbo/')
  const isOmni = endpointId.includes('/o3/')
  const isMotion = endpointId.endsWith('/motion-control')
  const finalPrompt = (isTurbo || isOmni)
    ? foldNegativeIntoPrompt(prompt.trim(), negativePrompt)
    : prompt.trim()

  if (isMotion) {
    if (!options.motionImageUrl || !options.motionVideoUrl || !options.characterOrientation) {
      throw new FalKlingApiError('Motion Control requires image, video, and character orientation', 'config')
    }
    return {
      image_url: options.motionImageUrl,
      video_url: options.motionVideoUrl,
      character_orientation: options.characterOrientation,
      prompt: finalPrompt,
      keep_original_sound: options.generateAudio,
    }
  }

  const input: Record<string, unknown> = {
    prompt: finalPrompt,
    duration: String(options.duration),
    aspect_ratio: options.aspectRatio || '16:9',
  }

  if (!isTurbo) {
    input.generate_audio = options.generateAudio
    input.shot_type = 'customize'
  }
  if (!isTurbo && !isOmni && negativePrompt?.trim()) input.negative_prompt = negativePrompt.trim()

  if (endpointId.endsWith('/image-to-video')) {
    if (!options.firstFrameUrl) throw new FalKlingApiError('Image-to-video requires a start image', 'config')
    // Turbo's image-to-video schema names the first frame image_url. V3 uses start_image_url.
    if (isTurbo) input.image_url = options.firstFrameUrl
    else input.start_image_url = options.firstFrameUrl
    if (options.lastFrameUrl) input.end_image_url = options.lastFrameUrl
    delete input.aspect_ratio
  }

  if (isOmni) {
    if (options.firstFrameUrl) input.start_image_url = options.firstFrameUrl
    if (options.lastFrameUrl) input.end_image_url = options.lastFrameUrl
    if (options.referenceImageUrls?.length) input.image_urls = options.referenceImageUrls
  }

  return input
}

export function getFalKey(): string {
  const key = process.env.FAL_KEY
  if (!key) throw new FalKlingApiError('FAL_KEY not configured', 'config')
  return key
}

export function classifyFalFailure(status: number, message: string): KlingFailureClass {
  const text = message.replace(/_/g, ' ')
  if (/moderation|content policy|safety|content risk/i.test(text)) return 'moderation'
  if (status === 429 || status >= 500) return 'retryable'
  if (
    /rate limit|too many requests|throttl|over resource pack limit|parallel task over|temporar(?:y|ily) unavailable|service busy|overloaded/i.test(text)
  ) {
    return 'retryable'
  }
  return 'config'
}

export async function submitFalKlingJob(args: {
  endpointId: FalKlingEndpointId
  prompt: string
  options: KlingSubmitOptions
  negativePrompt?: string | null
  webhookUrl?: string
}): Promise<string> {
  assertLiveVendorCallsAllowed('fal')
  const input = buildFalKlingInput(args.endpointId, args.prompt, await signKlingSubmitMedia(args.options), args.negativePrompt)
  return submitFalQueueInput(args.endpointId, input, args.webhookUrl)
}

/** Posts one prepared input to a FAL queue endpoint and returns the request id. */
export async function submitFalQueueInput(
  endpointId: FalEndpointId,
  input: Record<string, unknown>,
  webhookUrl?: string,
): Promise<string> {
  assertLiveVendorCallsAllowed('fal')
  // A missing key throws before the request. It must not be reported as an unknown submit.
  const key = getFalKey()
  const url = new URL(`${FAL_QUEUE_BASE}/${endpointId}`)
  if (webhookUrl) url.searchParams.set('fal_webhook', webhookUrl)

  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(30_000),
    })
  } catch (error) {
    // The POST may have reached FAL. Retrying could buy a duplicate render; refunding could
    // give away a render. Callers keep the charge held and flag the row for reconciliation.
    throw new FalKlingApiError(
      `FAL submit outcome indeterminate: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200),
      'indeterminate',
    )
  }

  const payload = await response.json().catch(() => null) as { request_id?: string; detail?: unknown; message?: string } | null
  if (!response.ok) {
    const message = typeof payload?.message === 'string' ? payload.message : JSON.stringify(payload?.detail ?? 'unknown error')
    throw new FalKlingApiError(`FAL submit failed: HTTP ${response.status} ${message}`.slice(0, 240), classifyFalFailure(response.status, message), response.status)
  }
  if (!payload?.request_id) throw new FalKlingApiError('FAL accepted submission without a request_id', 'indeterminate', response.status)
  return payload.request_id
}

export function falKlingEndpointFromStored(stored: Record<string, unknown>): FalEndpointId {
  const endpoint = stored.falEndpointId
  if (typeof endpoint !== 'string' || !FAL_ENDPOINTS.has(endpoint as FalEndpointId)) {
    throw new FalKlingApiError('Missing stored FAL endpoint', 'config')
  }
  return endpoint as FalEndpointId
}

/**
 * FAL queue lifecycle URLs hang off the model family, not the inference endpoint: Kling
 * under `fal-ai/kling-video`, MiniMax H3 Max under its first two path segments.
 */
export function falQueueIdForEndpoint(endpointId: FalEndpointId): string {
  if (endpointId.startsWith('fal-ai/kling-video/')) return FAL_KLING_QUEUE_ID
  return endpointId.split('/').slice(0, 2).join('/')
}

function readJsonObject(raw: string): Record<string, unknown> | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null
  } catch {
    return null
  }
}

export async function cancelFalKlingJob(
  requestId: string,
  endpointId?: FalEndpointId,
): Promise<'cancelled' | 'already-terminal'> {
  const queueId = endpointId ? falQueueIdForEndpoint(endpointId) : FAL_KLING_QUEUE_ID
  const response = await fetch(`${FAL_QUEUE_BASE}/${queueId}/requests/${encodeURIComponent(requestId)}/cancel`, {
    method: 'PUT',
    headers: { Authorization: `Key ${getFalKey()}` },
    signal: AbortSignal.timeout(20_000),
  })
  const raw = await response.text().catch(() => '')
  const payload = readJsonObject(raw)
  const queueStatus = typeof payload?.status === 'string' ? payload.status : ''

  // FAL queue cancel: 202 {status:"CANCELLATION_REQUESTED"} — there is no `success` field.
  if (response.status === 202 || queueStatus === 'CANCELLATION_REQUESTED') return 'cancelled'
  // Docs use 400 ALREADY_COMPLETED; 404 NOT_FOUND; keep 409 as already-terminal.
  if (
    response.status === 404
    || response.status === 409
    || queueStatus === 'ALREADY_COMPLETED'
    || queueStatus === 'NOT_FOUND'
  ) {
    return 'already-terminal'
  }
  throw new FalKlingApiError(
    `FAL cancel failed: HTTP ${response.status} ${raw}`.slice(0, 240),
    classifyFalFailure(response.status, raw),
    response.status,
  )
}

export type FalQueuePhase = 'queued' | 'running' | 'done' | 'missing' | 'unknown'

/** Queue status only. A 202 cancel does not say whether the job was still waiting. */
export async function readFalQueuePhase(
  requestId: string,
  endpointId?: FalEndpointId,
): Promise<FalQueuePhase> {
  const queueId = endpointId ? falQueueIdForEndpoint(endpointId) : FAL_KLING_QUEUE_ID
  const response = await fetch(`${FAL_QUEUE_BASE}/${queueId}/requests/${encodeURIComponent(requestId)}/status`, {
    headers: { Authorization: `Key ${getFalKey()}` },
    signal: AbortSignal.timeout(20_000),
  })
  if (response.status === 404) return 'missing'
  const payload = await response.json().catch(() => null) as { status?: string } | null
  if (!response.ok) return 'unknown'
  if (payload?.status === 'IN_QUEUE') return 'queued'
  if (payload?.status === 'IN_PROGRESS') return 'running'
  if (payload?.status === 'COMPLETED') return 'done'
  return 'unknown'
}

export async function pollFalKlingJob(endpointId: FalEndpointId, requestId: string): Promise<KlingTaskState> {
  const base = `${FAL_QUEUE_BASE}/${falQueueIdForEndpoint(endpointId)}/requests/${encodeURIComponent(requestId)}`
  const statusResponse = await fetch(`${base}/status`, {
    headers: { Authorization: `Key ${getFalKey()}` },
    signal: AbortSignal.timeout(20_000),
  })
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
  if (statusPayload?.status === 'IN_PROGRESS') return { status: 'processing' }
  if (statusPayload?.status !== 'COMPLETED') return { status: 'processing' }

  const completedError = typeof statusPayload.error === 'string' && statusPayload.error.trim()
    ? statusPayload.error.trim()
    : typeof statusPayload.error_type === 'string' && statusPayload.error_type.trim()
      ? statusPayload.error_type.trim()
      : null
  if (completedError) {
    const classifyText = completedError.replace(/_/g, ' ')
    return {
      status: 'failed',
      errorMessage: completedError,
      failureClass: classifyFalFailure(statusResponse.status, classifyText),
    }
  }

  const resultResponse = await fetch(base, {
    headers: { Authorization: `Key ${getFalKey()}` },
    signal: AbortSignal.timeout(20_000),
  })
  const result = await resultResponse.json().catch(() => null) as { video?: { url?: string; duration?: number }; error?: string; detail?: unknown } | null
  if (!resultResponse.ok) {
    const message = JSON.stringify(result?.detail ?? result?.error ?? 'unknown error')
    return { status: 'failed', errorMessage: message, failureClass: classifyFalFailure(resultResponse.status, message) }
  }
  if (!result?.video?.url) return { status: 'failed', errorMessage: 'FAL completed without a video URL', failureClass: 'config' }
  return { status: 'succeeded', videoUrl: result.video.url, durationSec: Number.isFinite(result.video.duration) ? result.video.duration : undefined }
}

export interface FalWebhookPayload {
  request_id?: string
  status?: 'OK' | 'ERROR'
  payload?: { video?: { url?: string; duration?: number }; detail?: unknown; error?: string }
}

let jwksCache: { expiresAt: number; keys: CryptoJsonWebKey[] } | null = null

async function getFalWebhookKeys(): Promise<CryptoJsonWebKey[]> {
  if (jwksCache && jwksCache.expiresAt > Date.now()) return jwksCache.keys
  const response = await fetch(FAL_JWKS_URL, { signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error(`FAL JWKS fetch failed: HTTP ${response.status}`)
  const body = await response.json() as { keys?: CryptoJsonWebKey[] }
  if (!Array.isArray(body.keys)) throw new Error('FAL JWKS response contained no keys')
  jwksCache = { keys: body.keys, expiresAt: Date.now() + JWKS_CACHE_MS }
  return body.keys
}

export async function verifyFalWebhook(rawBody: string, headers: Headers): Promise<boolean> {
  const requestId = headers.get('x-fal-webhook-request-id')
  const userId = headers.get('x-fal-webhook-user-id')
  const timestamp = headers.get('x-fal-webhook-timestamp')
  const signature = headers.get('x-fal-webhook-signature')
  if (!requestId || !userId || !timestamp || !signature) return false
  const timestampSeconds = Number(timestamp)
  if (!Number.isFinite(timestampSeconds) || Math.abs(Date.now() / 1000 - timestampSeconds) > WEBHOOK_CLOCK_SKEW_SECONDS) return false

  const bodyHash = createHash('sha256').update(rawBody).digest('hex')
  const message = Buffer.from(`${requestId}\n${userId}\n${timestamp}\n${bodyHash}`)
  const signatureBytes = Buffer.from(signature, 'hex')
  const keys = await getFalWebhookKeys()
  return keys.some(jwk => {
    try {
      return verify(null, message, createPublicKey({ key: jwk, format: 'jwk' }), signatureBytes)
    } catch {
      return false
    }
  })
}

function falRowToken(rowId: string): string | null {
  const key = (process.env.FAL_KEY ?? '').trim()
  return key ? createHmac('sha256', key).update(`fal-webhook-row:${rowId}`).digest('hex') : null
}

/**
 * ENG-1386 — the webhook address for one row, so a callback can claim a row whose submit got no
 * answer. FAL's signature covers the body, not the address, so the row id carries its own HMAC:
 * without it any FAL account could aim a signed callback at our row.
 */
export function falCallbackUrlForRow(webhookUrl: string | undefined, rowId: string): string | undefined {
  const token = falRowToken(rowId)
  if (!webhookUrl || !token) return webhookUrl
  const url = new URL(webhookUrl)
  url.searchParams.set('row', rowId)
  url.searchParams.set('token', token)
  return url.toString()
}

export function falRowTokenValid(rowId: string, token: string): boolean {
  const expected = falRowToken(rowId)
  if (!expected) return false
  const left = Buffer.from(token)
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}

export function parseFalWebhook(payload: FalWebhookPayload): { taskId: string; state: KlingTaskState } | null {
  if (!payload.request_id || (payload.status !== 'OK' && payload.status !== 'ERROR')) return null
  if (payload.status === 'ERROR') {
    const message = payload.payload?.error ?? JSON.stringify(payload.payload?.detail ?? 'Generation failed')
    return {
      taskId: payload.request_id,
      state: {
        status: 'failed',
        errorMessage: message,
        failureClass: classifyFalFailure(200, String(message)),
      },
    }
  }
  const videoUrl = payload.payload?.video?.url
  if (!videoUrl) return null
  const duration = payload.payload?.video?.duration
  return {
    taskId: payload.request_id,
    state: { status: 'succeeded', videoUrl, durationSec: Number.isFinite(duration) ? duration : undefined },
  }
}

export function falKlingOptionsFromStored(stored: Record<string, unknown>): KlingSubmitOptions {
  return klingSubmitOptionsFromStored(stored)
}
