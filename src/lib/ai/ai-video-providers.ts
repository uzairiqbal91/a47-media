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
  resolution: string      // '480p' | '720p' | '1080p'
  generate_audio: boolean
  watermark: boolean
  firstFrameUrl?: string  // optional — triggers I2V mode
  lastFrameUrl?: string   // optional — can combine with firstFrameUrl
}
// Note: quantity is deliberately excluded — it controls how many times route.ts
// calls submitSeedanceJob(), not anything the provider needs to know.

export async function submitSeedanceJob(
  prompt: string,
  options: SeedanceOptions,
  negativePrompt?: string | null
): Promise<string> {
  const apiKey = process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY
  if (!apiKey) throw new Error('ARK_API_KEY / BYTEPLUS_API_KEY not configured')

  // Build content array — images before text (BytePlus convention)
  const content: { type: string; text?: string; image_url?: { url: string }; role?: string }[] = []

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

  const res = await fetch(`${ARK_BASE}/contents/generations/tasks`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'seedance-1-5-pro-251215',
      content,
      ratio: options.ratio,
      duration: options.duration,
      resolution: options.resolution,
      generate_audio: options.generate_audio,
      watermark: options.watermark,
    }),
    signal: AbortSignal.timeout(30_000),
  })

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`Seedance submit failed: ${res.status} ${body.slice(0, 200)}`)
  }

  const data = await res.json()
  if (!data.id) throw new Error('Seedance: no task id in response')
  return data.id
}

export async function pollSeedanceJob(taskId: string): Promise<{
  status: 'pending' | 'processing' | 'succeeded' | 'failed'
  videoUrl?: string
}> {
  const apiKey = process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY
  if (!apiKey) throw new Error('ARK_API_KEY / BYTEPLUS_API_KEY not configured')

  const res = await fetch(`${ARK_BASE}/contents/generations/tasks/${encodeURIComponent(taskId)}`, {
    headers: { 'Authorization': `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15_000),
  })

  if (!res.ok) throw new Error(`Seedance poll failed: ${res.status}`)

  const data = await res.json()
  // BytePlus uses 'submitted' for queued — map to our internal 'pending'
  const raw: string = data.status ?? 'failed'
  const status = raw === 'submitted' ? 'pending' : raw as 'pending' | 'processing' | 'succeeded' | 'failed'

  return {
    status,
    videoUrl: status === 'succeeded' ? (data.content?.video_url as string | undefined) : undefined,
  }
}
