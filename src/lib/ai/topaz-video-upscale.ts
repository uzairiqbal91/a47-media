/**
 * ENG-1250 — Topaz Labs video upscale (Proteus, `prob-4`), REST with `X-API-Key`.
 *
 * A job is three calls. `POST /video/` makes a request and returns a credit quote; it is free and
 * starts nothing. `PATCH /video/{id}/accept` reserves the credits and, because the source is a
 * signed link (`source.external`), starts processing. `GET /video/{id}/status` is the truth for
 * every later step. Topaz bills the quote's LOWER bound.
 *
 * Topaz's webhook body is undocumented and unsigned, so it is only ever a nudge to read the status.
 */
import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'
import { DEFAULT_TOPAZ_MODEL_ID, topazFilter, type TopazChoice } from '@/lib/ai/topaz-models'

const TOPAZ_API_BASE = 'https://api.topazlabs.com'
const DEFAULT_CHOICE: TopazChoice = { modelId: DEFAULT_TOPAZ_MODEL_ID, settings: {} }
/** Topaz rejects a create body over 3,000 bytes (413). */
const MAX_CREATE_BODY_BYTES = 3000

export type UpscaleTarget = '1080p' | '4k'

/** The short side of the output, in pixels. */
export const UPSCALE_TARGET_SHORT_SIDE: Record<UpscaleTarget, number> = { '1080p': 1080, '4k': 2160 }

/** Longest source accepted (ENG-1250). */
export const UPSCALE_MAX_SOURCE_SECONDS = 60

/**
 * - `rejected`: Topaz answered and said no. Nothing was reserved.
 * - `retryable`: Topaz answered 429 / 5xx on a call that changes nothing.
 * - `indeterminate`: the call may have reached Topaz; only a status read can tell.
 * - `config`: our side is wrong (no key).
 */
export type TopazFailureClass = 'rejected' | 'retryable' | 'indeterminate' | 'config'

export class TopazApiError extends Error {
  constructor(
    message: string,
    public readonly failureClass: TopazFailureClass,
    public readonly httpStatus?: number,
    public readonly errorCode?: string,
  ) {
    super(message)
    this.name = 'TopazApiError'
  }
}

export interface UpscaleSource {
  /** A signed GET link Topaz downloads the source from. */
  signedUrl: string
  container: string
  sizeBytes: number
  durationSec: number
  frameRate: number
  width: number
  height: number
  hasAudio: boolean
}

export interface TopazQuote {
  requestId: string
  /** Credits Topaz bills (the lower bound of its estimate). */
  credits: number
  creditRange: [number, number]
  /** Processing seconds once the source is received, lower and upper bound. */
  timeRange: [number, number] | null
}

export type TopazJobStatus =
  | 'requested'
  | 'accepted'
  | 'initializing'
  | 'preprocessing'
  | 'processing'
  | 'postprocessing'
  | 'complete'
  | 'canceling'
  | 'canceled'
  | 'failed'

export interface TopazStatus {
  status: TopazJobStatus | string
  progress: number | null
  errorCode: string | null
  message: string | null
  downloadUrl: string | null
  downloadExpiresAt: number | null
}

function apiKey(): string {
  const key = process.env.TOPAZ_API_KEY?.trim()
  if (!key) throw new TopazApiError('TOPAZ_API_KEY not configured', 'config')
  return key
}

function headers(): Record<string, string> {
  return { 'X-API-Key': apiKey(), Accept: 'application/json', 'Content-Type': 'application/json' }
}

function even(n: number): number {
  return Math.max(2, Math.round(n / 2) * 2)
}

/** Output size for `target`, keeping the source's shape; the short side becomes the target. */
export function upscaleOutputSize(width: number, height: number, target: UpscaleTarget): { width: number; height: number } {
  const short = UPSCALE_TARGET_SHORT_SIDE[target]
  if (width <= height) return { width: short, height: even((height * short) / width) }
  return { width: even((width * short) / height), height: short }
}

/** True when the source's short side is already at or above the target. */
export function alreadyAtTarget(width: number, height: number, target: UpscaleTarget): boolean {
  return Math.min(width, height) >= UPSCALE_TARGET_SHORT_SIDE[target]
}

export function buildTopazCreateBody(
  source: UpscaleSource,
  target: UpscaleTarget,
  webhookUrl?: string | null,
  choice: TopazChoice = DEFAULT_CHOICE,
): string {
  const output = upscaleOutputSize(source.width, source.height, target)
  const body = {
    source: {
      container: source.container,
      size: source.sizeBytes,
      duration: source.durationSec,
      frameCount: Math.max(1, Math.round(source.durationSec * source.frameRate)),
      frameRate: source.frameRate,
      resolution: { width: source.width, height: source.height },
      external: { provider: 's3', presignedUrl: source.signedUrl },
    },
    filters: [topazFilter(choice)],
    output: {
      resolution: output,
      frameRate: source.frameRate,
      // H.264 plays in every browser; its 4096 limit fits 3840×2160 either way round.
      videoEncoder: 'H264',
      container: 'mp4',
      ...(source.hasAudio ? { audioTransfer: 'Copy', audioCodec: 'AAC' } : { audioTransfer: 'None' }),
    },
    ...(webhookUrl ? { notifications: { webhookUrl } } : {}),
  }
  const json = JSON.stringify(body)
  // A long signed link can push the body over Topaz's limit; the poll covers a missing webhook.
  if (webhookUrl && Buffer.byteLength(json) > MAX_CREATE_BODY_BYTES) return buildTopazCreateBody(source, target, null, choice)
  return json
}

function errorFromBody(payload: unknown): { message: string; errorCode?: string } {
  const p = payload as { message?: unknown; errorCode?: unknown } | null
  return {
    message: typeof p?.message === 'string' ? p.message : 'unknown error',
    errorCode: typeof p?.errorCode === 'string' ? p.errorCode : undefined,
  }
}

function pair(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length < 2) return null
  const [a, b] = value
  return typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b) ? [a, b] : null
}

/** Free: creates a request and returns its quote. Nothing is reserved until `acceptTopazRequest`. */
export async function createTopazQuote(
  source: UpscaleSource,
  target: UpscaleTarget,
  webhookUrl?: string | null,
  choice: TopazChoice = DEFAULT_CHOICE,
): Promise<TopazQuote> {
  assertLiveVendorCallsAllowed('topaz')
  const requestHeaders = headers()
  let response: Response
  try {
    response = await fetch(`${TOPAZ_API_BASE}/video/`, {
      method: 'POST',
      headers: requestHeaders,
      body: buildTopazCreateBody(source, target, webhookUrl, choice),
      signal: AbortSignal.timeout(30_000),
    })
  } catch (error) {
    // Creating a request reserves nothing, so a lost answer is simply a failed quote.
    throw new TopazApiError(`Topaz quote failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200), 'retryable')
  }
  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    const { message, errorCode } = errorFromBody(payload)
    const failureClass = response.status === 429 || response.status >= 500 ? 'retryable' : 'rejected'
    throw new TopazApiError(`Topaz quote failed: HTTP ${response.status} ${message}`.slice(0, 240), failureClass, response.status, errorCode)
  }
  const p = payload as { requestId?: unknown; estimates?: { cost?: unknown; time?: unknown } } | null
  const cost = pair(p?.estimates?.cost)
  if (typeof p?.requestId !== 'string' || !cost || cost[0] <= 0) {
    throw new TopazApiError('Topaz quote had no request id or cost', 'retryable', response.status)
  }
  return { requestId: p.requestId, credits: Math.ceil(cost[0]), creditRange: cost, timeRange: pair(p.estimates?.time) }
}

/**
 * Reserves the credits and starts processing. A thrown `indeterminate` means the job may be
 * running: read its status, never re-accept or refund on this alone.
 */
export async function acceptTopazRequest(requestId: string): Promise<void> {
  assertLiveVendorCallsAllowed('topaz')
  const requestHeaders = headers()
  let response: Response
  try {
    response = await fetch(`${TOPAZ_API_BASE}/video/${encodeURIComponent(requestId)}/accept`, {
      method: 'PATCH',
      headers: requestHeaders,
      signal: AbortSignal.timeout(30_000),
    })
  } catch (error) {
    throw new TopazApiError(`Topaz accept outcome unknown: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200), 'indeterminate')
  }
  if (response.ok) return
  const { message, errorCode } = errorFromBody(await response.json().catch(() => null))
  // A 5xx may come after the reservation was made; only 4xx is a clean no.
  const failureClass = response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429
    ? 'rejected'
    : 'indeterminate'
  throw new TopazApiError(`Topaz accept failed: HTTP ${response.status} ${message}`.slice(0, 240), failureClass, response.status, errorCode)
}

export async function readTopazStatus(requestId: string): Promise<TopazStatus> {
  const requestHeaders = headers()
  let response: Response
  try {
    response = await fetch(`${TOPAZ_API_BASE}/video/${encodeURIComponent(requestId)}/status`, {
      method: 'GET',
      headers: requestHeaders,
      signal: AbortSignal.timeout(20_000),
    })
  } catch (error) {
    throw new TopazApiError(`Topaz status read failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200), 'retryable')
  }
  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    const { message, errorCode } = errorFromBody(payload)
    const failureClass = response.status === 404 ? 'rejected' : 'retryable'
    throw new TopazApiError(`Topaz status failed: HTTP ${response.status} ${message}`.slice(0, 240), failureClass, response.status, errorCode)
  }
  const p = (payload ?? {}) as {
    status?: unknown
    progress?: unknown
    errorCode?: unknown
    message?: unknown
    download?: { url?: unknown; expiresAt?: unknown }
  }
  return {
    status: typeof p.status === 'string' ? p.status : 'unknown',
    progress: typeof p.progress === 'number' ? p.progress : null,
    errorCode: typeof p.errorCode === 'string' ? p.errorCode : null,
    message: typeof p.message === 'string' ? p.message : null,
    downloadUrl: typeof p.download?.url === 'string' ? p.download.url : null,
    downloadExpiresAt: typeof p.download?.expiresAt === 'number' ? p.download.expiresAt : null,
  }
}

/** Topaz states that are still moving toward an answer. */
export function topazInFlight(status: string): boolean {
  return ['accepted', 'initializing', 'preprocessing', 'processing', 'postprocessing', 'canceling'].includes(status)
}
