/**
 * HeyGen Avatar IV provider client (website-side).
 *
 * Verified contract: the adjacent provider implementation and tests
 *  - Upload assets to upload.heygen.com/v1/asset (WAV MUST be Content-Type audio/x-wav).
 *  - Create via v3 POST /v3/videos  {type:'image', image:{type:'asset_id', asset_id}, audio_asset_id, resolution, aspect_ratio}.
 *  - Poll GET /v3/videos/{id}  → waiting → processing → completed.
 *  - Face detection is a synchronous 400 at submit ("No face detected").
 */

const API_BASE = 'https://api.heygen.com'
const UPLOAD_BASE = 'https://upload.heygen.com'
const FETCH_TIMEOUT_MS = 30_000
const SUBMIT_RETRIES = 3
const SUBMIT_BACKOFF_MS = [5_000, 10_000, 20_000]

export type AvatarErrorCode = 'retryable' | 'content_reject' | 'provider'

export class HeyGenAvatarError extends Error {
  code: AvatarErrorCode
  status?: number
  constructor(message: string, code: AvatarErrorCode, status?: number) {
    super(message)
    this.name = 'HeyGenAvatarError'
    this.code = code
    this.status = status
  }
}

function apiKey(): string {
  const k = process.env.HEYGEN_API_KEY
  if (!k) throw new HeyGenAvatarError('HEYGEN_API_KEY is not configured', 'provider')
  return k
}

/** Map an HTTP status + message to our error taxonomy. */
function classify(status: number, message: string): AvatarErrorCode {
  if (status === 429 || status >= 500) return 'retryable'
  const m = message.toLowerCase()
  if (
    m.includes('no face') ||
    m.includes('face detected') ||
    m.includes('moderation') ||
    m.includes('content') ||
    m.includes('not allowed')
  ) {
    return 'content_reject'
  }
  return 'provider' // 400/401/402/403 and other 4xx — non-retryable
}

// ============================================================
// Asset upload (image or audio). Returns the HeyGen asset data.id.
// ============================================================
export async function uploadAsset(
  bytes: ArrayBuffer | Uint8Array,
  contentType: string,
): Promise<string> {
  const res = await fetch(`${UPLOAD_BASE}/v1/asset`, {
    method: 'POST',
    headers: { 'x-api-key': apiKey(), 'Content-Type': contentType },
    // Cast: undici accepts ArrayBuffer/Uint8Array, but the DOM BodyInit type
    // rejects Uint8Array<ArrayBufferLike> under this TS lib version.
    body: bytes as BodyInit,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.data?.id) {
    const message = json?.message || json?.error?.message || `HeyGen asset upload failed (${res.status})`
    throw new HeyGenAvatarError(message, classify(res.status, String(message)), res.status)
  }
  return json.data.id as string
}

/** WAV from ElevenLabs: HeyGen sniffs it as audio/x-wav and rejects audio/wav. */
export function uploadAudioWav(wav: ArrayBuffer): Promise<string> {
  return uploadAsset(wav, 'audio/x-wav')
}

// ============================================================
// Create Avatar IV video (v3). Returns the HeyGen video_id.
// ============================================================
export interface SubmitAvatarParams {
  imageAssetId: string
  audioAssetId: string
  resolution?: string
  aspectRatio?: string
}

async function submitOnce(params: SubmitAvatarParams): Promise<string> {
  const res = await fetch(`${API_BASE}/v3/videos`, {
    method: 'POST',
    headers: { 'x-api-key': apiKey(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'image',
      image: { type: 'asset_id', asset_id: params.imageAssetId },
      audio_asset_id: params.audioAssetId,
      resolution: params.resolution ?? '1080p',
      aspect_ratio: params.aspectRatio ?? '9:16',
    }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.data?.video_id) {
    const message = json?.error?.message || `HeyGen create failed (${res.status})`
    throw new HeyGenAvatarError(message, classify(res.status, String(message)), res.status)
  }
  return json.data.video_id as string
}

/** Retry a submit on retryable errors only (429/5xx/network). Fail fast otherwise. */
async function withSubmitRetry(fn: () => Promise<string>): Promise<string> {
  let lastErr: unknown
  for (let attempt = 0; attempt < SUBMIT_RETRIES; attempt++) {
    try {
      return await fn()
    } catch (err) {
      lastErr = err
      const retryable = err instanceof HeyGenAvatarError ? err.code === 'retryable' : true
      if (!retryable || attempt === SUBMIT_RETRIES - 1) throw err
      await new Promise(r => setTimeout(r, SUBMIT_BACKOFF_MS[attempt] ?? 20_000))
    }
  }
  throw lastErr instanceof Error ? lastErr : new HeyGenAvatarError('HeyGen submit failed', 'retryable')
}

/** Avatar IV (uploaded image → talking video). For Phase 2 user-uploaded photos. */
export function submitAvatarIV(params: SubmitAvatarParams): Promise<string> {
  return withSubmitRetry(() => submitOnce(params))
}

// ============================================================
// Stock avatar render (v2) — native full-bleed vertical, no source cropping.
// Used for preset avatars (the v3 image path letterboxes a non-9:16 source).
// ============================================================
export interface SubmitAvatarV2Params {
  avatarId: string
  audioAssetId: string
  width?: number
  height?: number
  avatarStyle?: string
}

async function submitV2Once(p: SubmitAvatarV2Params): Promise<string> {
  const res = await fetch(`${API_BASE}/v2/video/generate`, {
    method: 'POST',
    headers: { 'x-api-key': apiKey(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      video_inputs: [{
        character: { type: 'avatar', avatar_id: p.avatarId, avatar_style: p.avatarStyle ?? 'normal' },
        voice: { type: 'audio', audio_asset_id: p.audioAssetId },
      }],
      dimension: { width: p.width ?? 1080, height: p.height ?? 1920 },
    }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.data?.video_id) {
    const message = json?.error?.message || json?.message || `HeyGen create failed (${res.status})`
    throw new HeyGenAvatarError(String(message), classify(res.status, String(message)), res.status)
  }
  return json.data.video_id as string
}

export function submitAvatarV2(params: SubmitAvatarV2Params): Promise<string> {
  return withSubmitRetry(() => submitV2Once(params))
}

// ============================================================
// Poll status
// ============================================================
export interface AvatarPollResult {
  status: 'waiting' | 'processing' | 'completed' | 'failed' | 'unknown'
  videoUrl?: string
  thumbnailUrl?: string
  durationSec?: number
  errorMessage?: string
}

export async function pollAvatarStatus(videoId: string): Promise<AvatarPollResult> {
  // /v1/video_status.get is the universal status endpoint — works for both the
  // v2 stock-avatar renders (presets) and v3 Avatar IV renders (Phase 2 uploads).
  const res = await fetch(`${API_BASE}/v1/video_status.get?video_id=${encodeURIComponent(videoId)}`, {
    method: 'GET',
    headers: { 'x-api-key': apiKey() },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.data) {
    // Treat lookup failures as transient — caller keeps polling
    return { status: 'unknown', errorMessage: json?.error?.message }
  }
  const d = json.data
  const status = d.status as string
  if (status === 'completed') {
    return {
      status: 'completed',
      videoUrl: d.video_url,
      thumbnailUrl: d.thumbnail_url,
      durationSec: typeof d.duration === 'number' ? d.duration : undefined,
    }
  }
  if (status === 'failed') {
    const err = d.error
    const errorMessage = typeof err === 'string' ? err : (err?.message || 'HeyGen render failed')
    return { status: 'failed', errorMessage }
  }
  // waiting / pending / processing / anything else → keep polling
  return { status: 'processing' }
}
