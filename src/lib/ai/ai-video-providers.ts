/**
 * AI Video Generator — provider API clients
 * Seedance 1.5 via BytePlus ModelArk
 *
 * POST /contents/generations/tasks → task id → GET /contents/generations/tasks/{id}
 * Status values: submitted (→ pending), processing, succeeded, failed
 */

// ============================================================
// SSRF Protection — allowlist of trusted video CDN hostnames
// ============================================================

const ALLOWED_VIDEO_HOSTS = [
  'ark.ap-southeast.bytepluses.com',
  'volces.com',                                 // Seedance video CDN (*.tos-ap-southeast-1.volces.com)
  'tos-cn-i-qvj2lq49k0.cloud.bytedance.com',  // BytePlus CDN
  'tos-s-drcn-cn.cloud.huawei.com',            // Occasional BytePlus CDN
  ...(process.env.USE_MOCK_PROVIDER === 'true' ? ['test-videos.co.uk'] : []),
]

export function isAllowedVideoUrl(url: string): boolean {
  try {
    const { hostname } = new URL(url)
    return ALLOWED_VIDEO_HOSTS.some(h => hostname === h || hostname.endsWith(`.${h}`))
  } catch {
    return false
  }
}

// ============================================================
// BytePlus ModelArk — Seedance 1.5
// Docs: https://docs.byteplus.com/en/docs/ModelArk/1520757
// ============================================================

const ARK_BASE = 'https://ark.ap-southeast.bytepluses.com/api/v3'

export interface SeedanceOptions {
  ratio: string           // '16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive'
  duration: number        // 4–12 integer seconds
  resolution: string      // '720p' | '1080p'
  generate_audio: boolean
  watermark: boolean
  firstFrameUrl?: string      // optional — triggers I2V mode
  lastFrameUrl?: string       // optional — can combine with firstFrameUrl
  referenceImageUrl?: string  // optional — influences style/subject without constraining frames
  callbackUrl?: string        // optional — BytePlus sends status callbacks to this URL
}
// Note: quantity is deliberately excluded — it controls how many times route.ts
// calls submitSeedanceJob(), not anything the provider needs to know.

// Retry config for transient failures (429 rate-limit, 5xx server errors)
const SUBMIT_MAX_RETRIES = 3
const SUBMIT_BASE_DELAY_MS = 1_000 // 1s, 2s, 4s with jitter

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500
}

/** Sleep for `ms` ± random jitter (up to ±50%) to spread thundering-herd retries */
function sleepWithJitter(ms: number): Promise<void> {
  const jitter = ms * (0.5 + Math.random()) // 0.5x – 1.5x
  return new Promise(resolve => setTimeout(resolve, jitter))
}

// ============================================================
// Mock Provider — USE_MOCK_PROVIDER=true for stress testing
// Returns fake task IDs; pollSeedanceJob returns 'succeeded'
// with a real small MP4 URL after a configurable delay.
// ============================================================

const USE_MOCK = process.env.USE_MOCK_PROVIDER === 'true'

// Mock delay before job "succeeds" (seconds). Default 5s.
const MOCK_DELAY_SEC = parseInt(process.env.MOCK_DELAY_SEC || '5', 10)

// Small public domain MP4 for download testing (~750KB)
const MOCK_VIDEO_URL = 'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_1MB.mp4'

if (USE_MOCK && process.env.VERCEL_ENV === 'production') {
  throw new Error('[MOCK MODE] Cannot use mock provider in production!')
}

export async function submitSeedanceJob(
  prompt: string,
  options: SeedanceOptions,
  negativePrompt?: string | null,
  apiKeyOverride?: string
): Promise<string> {
  // Mock mode — encode submit timestamp in task ID (serverless = no shared memory)
  if (USE_MOCK) {
    const mockId = `mock-${Date.now()}-${crypto.randomUUID()}`
    console.log(`[MOCK] submitSeedanceJob → ${mockId}`)
    return mockId
  }

  const apiKey = apiKeyOverride || process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY
  if (!apiKey) throw new Error('BYTEPLUS_MODELARK_API_KEY / BYTEPLUS_API_KEY not configured')

  // Build content array — images before text (BytePlus convention)
  const content: { type: string; text?: string; image_url?: { url: string }; role?: string }[] = []

  // Reference image — no role field (influences style/subject without constraining frames)
  if (options.referenceImageUrl) {
    content.push({ type: 'image_url', image_url: { url: options.referenceImageUrl } })
  }
  if (options.firstFrameUrl) {
    content.push({ type: 'image_url', image_url: { url: options.firstFrameUrl }, role: 'first_frame' })
  }
  if (options.lastFrameUrl) {
    content.push({ type: 'image_url', image_url: { url: options.lastFrameUrl }, role: 'last_frame' })
  }
  content.push({
    type: 'text',
    text: negativePrompt ? `${prompt} --negative_prompt ${negativePrompt}` : prompt,
  })

  const requestBody = JSON.stringify({
    model: 'seedance-1-5-pro-251215',
    content,
    ratio: options.ratio,
    duration: options.duration,
    resolution: options.resolution,
    generate_audio: options.generate_audio,
    watermark: options.watermark,
    ...(options.callbackUrl && { callback_url: options.callbackUrl }),
  })

  let lastError: Error | null = null

  for (let attempt = 0; attempt <= SUBMIT_MAX_RETRIES; attempt++) {
    if (attempt > 0) {
      const delay = SUBMIT_BASE_DELAY_MS * Math.pow(2, attempt - 1) // 1s, 2s, 4s
      console.warn(`[seedance] retry ${attempt}/${SUBMIT_MAX_RETRIES} after ${delay}ms base delay`)
      await sleepWithJitter(delay)
    }

    const res = await fetch(`${ARK_BASE}/contents/generations/tasks`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: requestBody,
      signal: AbortSignal.timeout(30_000),
    })

    if (res.ok) {
      const data = await res.json()
      if (!data.id) throw new Error('Seedance: no task id in response')
      return data.id
    }

    const body = await res.text().catch(() => '')
    lastError = new Error(`Seedance submit failed: ${res.status} ${body.slice(0, 200)}`)

    // Only retry on 429 (rate limit) or 5xx (server error)
    // 400/401/403 are client errors — retrying won't help
    if (!isRetryableStatus(res.status)) {
      throw lastError
    }
  }

  // All retries exhausted
  throw lastError ?? new Error('Seedance submit failed after retries')
}

export async function pollSeedanceJob(taskId: string, apiKeyOverride?: string): Promise<{
  status: 'pending' | 'processing' | 'succeeded' | 'failed'
  videoUrl?: string
  errorMessage?: string
}> {
  // Mock mode — extract submit timestamp from task ID, succeed after delay
  if (USE_MOCK && taskId.startsWith('mock-')) {
    const submitTime = parseInt(taskId.split('-')[1], 10)
    const elapsed = (Date.now() - submitTime) / 1000
    if (elapsed < MOCK_DELAY_SEC) {
      return { status: 'processing' }
    }
    console.log(`[MOCK] pollSeedanceJob → succeeded (${elapsed.toFixed(1)}s)`)
    return { status: 'succeeded', videoUrl: MOCK_VIDEO_URL }
  }

  const apiKey = apiKeyOverride || process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY
  if (!apiKey) throw new Error('BYTEPLUS_MODELARK_API_KEY / BYTEPLUS_API_KEY not configured')

  const res = await fetch(`${ARK_BASE}/contents/generations/tasks/${encodeURIComponent(taskId)}`, {
    headers: { 'Authorization': `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15_000),
  })

  if (!res.ok) throw new Error(`Seedance poll failed: ${res.status}`)

  const data = await res.json()
  // BytePlus uses 'submitted' for queued — map to our internal 'pending'
  const raw: string = data.status ?? 'failed'
  const status = raw === 'submitted' ? 'pending' : raw as 'pending' | 'processing' | 'succeeded' | 'failed'

  // Extract error detail from BytePlus response (may be in error.message, error.code, or message)
  let errorMessage: string | undefined
  if (status === 'failed') {
    const reason = data.error?.message || data.error?.code || data.message || data.reason
    errorMessage = reason ? String(reason).slice(0, 200) : 'Model generation failed'
  }

  return {
    status,
    videoUrl: status === 'succeeded' ? (data.content?.video_url as string | undefined) : undefined,
    errorMessage,
  }
}
