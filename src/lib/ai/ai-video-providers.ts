/**
 * AI Video Generator — provider API clients
 * Seedance 1.5 via BytePlus ModelArk + Wan 2.6 T2V via DashScope
 *
 * IMPORTANT: wan2.6-t2v uses X-DashScope-Async (NOT SSE like wan2.6-image).
 * Do not copy headers from dashscope-t2i.ts — that endpoint requires enable_interleave + SSE.
 */

// ============================================================
// SSRF Protection — allowlist of trusted video CDN hostnames
// ============================================================

const ALLOWED_VIDEO_HOSTS = [
  'ark.ap-southeast.bytepluses.com',
  'volces.com',                                 // Seedance video CDN (*.tos-ap-southeast-1.volces.com)
  'dashscope-intl.aliyuncs.com',
  'cdn.dashscope.cn',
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
// POST /contents/generations/tasks → task id → GET /contents/generations/tasks/{id}
// Status values: submitted (→ pending), processing, succeeded, failed
// ============================================================

const ARK_BASE = 'https://ark.ap-southeast.bytepluses.com/api/v3'

// Task IDs from external APIs must be alphanumeric (with hyphens/underscores) — defense-in-depth
const TASK_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/
function validateTaskId(taskId: string, provider: string): string {
  if (!TASK_ID_PATTERN.test(taskId)) throw new Error(`${provider}: invalid task ID format`)
  return taskId
}

export interface SeedanceOptions {
  ratio: string       // '16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive'
  duration: number    // 5 or 10
  generate_audio: boolean
  watermark: boolean
}

export async function submitSeedanceJob(
  prompt: string,
  options: SeedanceOptions,
  negativePrompt?: string | null
): Promise<string> {
  const apiKey = process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY
  if (!apiKey) throw new Error('BYTEPLUS_MODELARK_API_KEY not configured')

  // Build content array — text prompt (+ optional negative prompt appended)
  const content: { type: string; text?: string }[] = [
    { type: 'text', text: negativePrompt ? `${prompt} --negative_prompt ${negativePrompt}` : prompt },
  ]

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
  return validateTaskId(data.id, 'Seedance')
}

export async function pollSeedanceJob(taskId: string): Promise<{
  status: 'pending' | 'processing' | 'succeeded' | 'failed'
  videoUrl?: string
}> {
  const apiKey = process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY
  if (!apiKey) throw new Error('BYTEPLUS_MODELARK_API_KEY not configured')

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

// ============================================================
// DashScope — Wan 2.6 T2V
// Status values: PENDING (→ pending), RUNNING (→ processing), SUCCEEDED, FAILED
// NOTE: Uses X-DashScope-Async — NOT SSE headers like wan2.6-image
// ============================================================

const DASHSCOPE_BASE = 'https://dashscope-intl.aliyuncs.com/api/v1'

export interface WanOptions {
  size: string
  duration: number
  prompt_extend: boolean
  watermark: boolean
}

export async function submitWanJob(
  prompt: string,
  options: WanOptions,
  negativePrompt?: string | null
): Promise<string> {
  const apiKey = process.env.DASHSCOPE_API_KEY
  if (!apiKey) throw new Error('DASHSCOPE_API_KEY not configured')

  const res = await fetch(
    `${DASHSCOPE_BASE}/services/aigc/video-generation/video-synthesis`,
    {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'X-DashScope-Async': 'enable',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'wan2.6-t2v',
        input: {
          prompt,
          ...(negativePrompt ? { negative_prompt: negativePrompt } : {}),
        },
        parameters: {
          size: options.size,
          duration: options.duration,
          prompt_extend: options.prompt_extend,
          watermark: options.watermark,
        },
      }),
      signal: AbortSignal.timeout(30_000),
    }
  )

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`Wan submit failed: ${res.status} ${body.slice(0, 200)}`)
  }

  const data = await res.json()
  const taskId = data.output?.task_id
  if (!taskId) throw new Error('Wan: no task_id in response')
  return validateTaskId(taskId, 'Wan')
}

export async function pollWanJob(taskId: string): Promise<{
  status: 'pending' | 'processing' | 'succeeded' | 'failed'
  videoUrl?: string
}> {
  const apiKey = process.env.DASHSCOPE_API_KEY
  if (!apiKey) throw new Error('DASHSCOPE_API_KEY not configured')

  const res = await fetch(`${DASHSCOPE_BASE}/tasks/${encodeURIComponent(taskId)}`, {
    headers: { 'Authorization': `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15_000),
  })

  if (!res.ok) throw new Error(`Wan poll failed: ${res.status}`)

  const data = await res.json()
  const raw: string = data.output?.task_status ?? 'FAILED'

  const statusMap: Record<string, 'pending' | 'processing' | 'succeeded' | 'failed'> = {
    PENDING: 'pending',
    RUNNING: 'processing',
    SUCCEEDED: 'succeeded',
    FAILED: 'failed',
  }

  return {
    status: statusMap[raw] ?? 'failed',
    videoUrl: raw === 'SUCCEEDED' ? (data.output?.video_url as string | undefined) : undefined,
  }
}
