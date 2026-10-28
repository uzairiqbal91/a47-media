/**
 * DashScope Video Provider — Wan 2.7 + HappyHorse 1.0
 *
 * Async task flow:
 *   POST /video-synthesis (X-DashScope-Async: enable) → task_id
 *   GET  /tasks/{task_id} → poll status
 *
 * HTTP only — no SDK. Same endpoint for all DashScope video models.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { AI_VIDEO_MODELS } from './ai-video-models'
import { parseWan27Media, type WanI2vMedia, type WanR2vMedia } from './wan-video-inputs'
import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'
import { studioUrlForVendorFetch } from '@/lib/storage/studio-signed-playback'

const DASHSCOPE_BASE = 'https://dashscope-intl.aliyuncs.com/api/v1'

// Retry config (same pattern as Seedance)
const SUBMIT_MAX_RETRIES = 3
const SUBMIT_BASE_DELAY_MS = 1_000

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500
}

function sleepWithJitter(ms: number): Promise<void> {
  const jitter = ms * (0.5 + Math.random())
  return new Promise(resolve => setTimeout(resolve, jitter))
}

// ============================================================
// Types
// ============================================================

// Covers all DashScope video models (Wan 2.7 + HappyHorse 1.0)
// Derived from AI_VIDEO_MODELS keys to prevent drift
export type WanModel = {
  [K in keyof typeof AI_VIDEO_MODELS]: (typeof AI_VIDEO_MODELS)[K]['provider'] extends 'dashscope' ? K : never
}[keyof typeof AI_VIDEO_MODELS]

export interface WanOptions {
  ratio?: string           // '16:9' | '4:3' | '1:1' | '3:4' | '9:16' — T2V/R2V only (I2V derives from image)
  duration: number         // 2–15 seconds
  resolution: string       // '720P' | '1080P'
  // audio is native in wan2.7 — no toggle parameter needed
  prompt_extend?: boolean  // DashScope auto-enhance
  watermark?: boolean      // always false
}

export interface WanT2VInput {
  prompt: string
  negative_prompt?: string
  audio_url?: string
}

export interface WanI2VInput {
  prompt: string
  negative_prompt?: string
  media: WanI2vMedia[]
}

export interface WanR2VInput {
  prompt: string
  negative_prompt?: string
  media: Array<
    | { type: 'first_frame'; url: string; name: string }
    | { type: 'reference_image' | 'reference_video'; url: string; name: string; reference_voice?: string }
  >
}

export type WanInput = WanT2VInput | WanI2VInput | WanR2VInput

// DashScope task statuses (UPPERCASE)
type DashScopeTaskStatus = 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELED' | 'UNKNOWN'

// Our internal status mapping
type InternalPollStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled' | 'unknown'

export interface WanPollResult {
  status: InternalPollStatus
  videoUrl?: string
  errorMessage?: string
  errorCode?: string
  inputVideoDuration?: number
  outputVideoDuration?: number
}

// ============================================================
// Error mapping
// ============================================================

const DASHSCOPE_ERROR_MESSAGES: Record<string, string> = {
  'InvalidApiKey': 'Service temporarily unavailable',
  'AccessDenied': 'Service temporarily unavailable',
  'Throttling': 'Too many requests. Try again in a moment.',
  'Throttling.RateQuota': 'Rate limit exceeded. Try Seedance or wait a moment.',
  'Throttling.AllocationQuota': 'DashScope quota exceeded. Try using Seedance instead.',
  'DataInspectionFailed': 'Your content was flagged by moderation. Please modify and try again.',
  'IPInfringementSuspect': 'Your prompt may reference copyrighted characters or brands. Please rephrase without IP references.',
  'InvalidParameter': 'Invalid generation settings. Please check your options.',
  'BadRequest.TooLarge': 'File exceeds the size limit.',
  'UnsupportedOperation': 'This operation is not supported for the selected model.',
}

export function getDashScopeUserMessage(errorCode: string | undefined): string {
  if (!errorCode) return 'Video generation failed'
  return DASHSCOPE_ERROR_MESSAGES[errorCode] ?? 'Video generation failed'
}

// ============================================================
// Shared WanInput builder — used by route.ts and drain-pending-jobs.ts
// ============================================================

const ALLOWED_R2V_TYPES = ['reference_image', 'reference_video', 'first_frame']

export function buildWanInput(
  model: WanModel,
  prompt: string,
  negativePrompt?: string,
  opts?: Record<string, unknown>
): WanInput {
  const safeOpts = opts ?? {}
  const modelConfig = model in AI_VIDEO_MODELS
    ? AI_VIDEO_MODELS[model as keyof typeof AI_VIDEO_MODELS]
    : null
  const hasWan27InputContract = modelConfig && 'wan27InputContract' in modelConfig && modelConfig.wan27InputContract === true

  if (hasWan27InputContract && model === 'wan2.7-i2v') {
    const parsedMedia = parseWan27Media('i2v', safeOpts.media)
    if (parsedMedia.ok) return { prompt, negative_prompt: negativePrompt, media: parsedMedia.media }
    if (typeof safeOpts.imgUrl === 'string') {
      return { prompt, negative_prompt: negativePrompt, media: [{ type: 'first_frame', url: safeOpts.imgUrl, name: 'input.jpg' }] }
    }
  }

  if (hasWan27InputContract && model === 'wan2.7-r2v') {
    const parsedMedia = parseWan27Media('r2v', safeOpts.media)
    if (parsedMedia.ok) {
      const media = parsedMedia.media as WanR2vMedia[]
      return {
        prompt,
        negative_prompt: negativePrompt,
        media: media.map((item) => item.type === 'first_frame'
          ? { type: 'first_frame' as const, url: item.url, name: item.name }
          : { type: item.type, url: item.url, name: item.name, ...(item.reference_voice && { reference_voice: item.reference_voice }) }),
      }
    }
  }

  // First+last frame (continuous-seam handoff): media carries first_frame +
  // last_frame. Verified on wan2.7-i2v (DashScope). Short-circuits the normal
  // I2V/R2V branches; only triggers when a caller supplies a last_frame.
  if (Array.isArray(safeOpts.media)) {
    const m = safeOpts.media as Array<{ type: string; url: string; name: string }>
    if (m.some(x => x.type === 'last_frame')) {
      const frames = m.filter((x): x is { type: 'first_frame' | 'last_frame'; url: string; name: string } =>
        x.type === 'first_frame' || x.type === 'last_frame')
      return { prompt, negative_prompt: negativePrompt, media: frames }
    }
  }
  const hasAudioSupport = modelConfig && 'supportsAudio' in modelConfig && modelConfig.supportsAudio === true
  const audioUrl = hasAudioSupport && typeof safeOpts.audioUrl === 'string'
    ? safeOpts.audioUrl : undefined

  // I2V: any model with requiresImage (wan2.7-i2v, happyhorse-1.0-i2v, ...)
  if (modelConfig && 'requiresImage' in modelConfig && modelConfig.requiresImage && typeof safeOpts.imgUrl === 'string') {
    // Wan 3.0 stores its optional last frame as lastFrameUrl, like Kling (ENG-1743).
    const supportsFirstLast = 'supportsFirstLastFrame' in modelConfig && modelConfig.supportsFirstLastFrame === true
    const lastFrameUrl = supportsFirstLast && typeof safeOpts.lastFrameUrl === 'string' ? safeOpts.lastFrameUrl : undefined
    return {
      prompt, negative_prompt: negativePrompt, ...(audioUrl && { audio_url: audioUrl }),
      media: [
        { type: 'first_frame', url: safeOpts.imgUrl, name: 'input.jpg' },
        ...(lastFrameUrl ? [{ type: 'last_frame' as const, url: lastFrameUrl, name: 'last.jpg' }] : []),
      ],
    }
  }
  // R2V: any model with requiresReferences (wan2.7-r2v, happyhorse-1.0-r2v, ...)
  if (modelConfig && 'requiresReferences' in modelConfig && modelConfig.requiresReferences && Array.isArray(safeOpts.media)) {
    const rawMedia = safeOpts.media as Array<{ type: string; url: string; name: string }>
    const media = rawMedia.map(m => {
      const mappedType = m.type === 'image'
        ? 'reference_image'
        : m.type === 'video' && model === 'wan3.0-r2v'
          ? 'reference_video'
          : m.type
      const type = (ALLOWED_R2V_TYPES.includes(mappedType) ? mappedType : 'reference_image') as
        'first_frame' | 'reference_image' | 'reference_video'
      return { type, url: m.url, name: m.name }
    })
    return { prompt, negative_prompt: negativePrompt, media }
  }
  // T2V fallback (all other models)
  return { prompt, negative_prompt: negativePrompt, ...(audioUrl && { audio_url: audioUrl }) }
}

export function buildWanOptions(opts: Record<string, unknown>): WanOptions {
  return {
    duration: Number(opts.duration ?? 5),
    resolution: String(opts.resolution ?? '720P'),
    watermark: false,
    prompt_extend: typeof opts.prompt_extend === 'boolean' ? opts.prompt_extend : (typeof opts.promptExtend === 'boolean' ? opts.promptExtend : false),
    ratio: typeof opts.ratio === 'string' ? opts.ratio : undefined,
  }
}

async function signWanInputForVendor(input: WanInput): Promise<WanInput> {
  if ('media' in input) {
    // The map only replaces url. I2V media (last frame, clip, driving audio) and R2V
    // media are different lists; the checker merges them and then rejects last_frame.
    const media = await Promise.all(input.media.map(async (item) => ({
      ...item,
      url: await studioUrlForVendorFetch(item.url),
    })))
    return { ...input, media } as typeof input
  }
  if (input.audio_url) {
    return { ...input, audio_url: await studioUrlForVendorFetch(input.audio_url) }
  }
  return input
}

// ============================================================
// Submit
// ============================================================

export async function submitWanJob(
  model: WanModel,
  input: WanInput,
  options: WanOptions
): Promise<string> {
  assertLiveVendorCallsAllowed('dashscope')
  const apiKey = process.env.DASHSCOPE_API_KEY
  if (!apiKey) throw new Error('DASHSCOPE_API_KEY not configured')

  // The WIRE model id, which is NOT always the registry key. Every Wan 2.7 / HappyHorse entry
  // happens to declare `modelId` identical to its key, so this read is a no-op for them — but
  // Wan 3.0 is a single All-in-One wire model (WAN3_WIRE_MODEL) fronted by three registry keys
  // (t2v/i2v/r2v, distinguished by the media in `input`, not by the model string). Sending the
  // key there is a 400. Seedance and Kling already pass `modelConfig.modelId` at their call
  // sites; deriving it here fixes both DashScope callers (submit route + drain queue) at once.
  const wireModel = AI_VIDEO_MODELS[model as keyof typeof AI_VIDEO_MODELS]?.modelId ?? model
  const signedInput = await signWanInputForVendor(input)

  const requestBody: Record<string, unknown> = {
    model: wireModel,
    input: signedInput,
    parameters: {
      duration: options.duration,
      resolution: options.resolution,
      watermark: options.watermark ?? false,
      ...(options.prompt_extend !== undefined && { prompt_extend: options.prompt_extend }),
      ...(options.ratio && { ratio: options.ratio }),
    },
  }

  if (process.env.NODE_ENV !== 'production') {
    console.log('[dashscope] submitWanJob request:', JSON.stringify(requestBody, null, 2))
  }

  let lastError: Error | null = null

  for (let attempt = 0; attempt <= SUBMIT_MAX_RETRIES; attempt++) {
    if (attempt > 0) {
      const delay = SUBMIT_BASE_DELAY_MS * Math.pow(2, attempt - 1)
      console.warn(`[dashscope] retry ${attempt}/${SUBMIT_MAX_RETRIES} after ${delay}ms base delay`)
      await sleepWithJitter(delay)
    }

    const res = await fetch(
      `${DASHSCOPE_BASE}/services/aigc/video-generation/video-synthesis`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'X-DashScope-Async': 'enable',
        },
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(30_000),
      }
    )

    if (res.ok) {
      const data = await res.json()
      const taskId = data.output?.task_id
      if (!taskId) throw new Error('DashScope: no task_id in response')
      return taskId
    }

    const body = await res.text().catch(() => '')

    // Parse error code from response for user-facing messages
    let errorCode: string | undefined
    try {
      const parsed = JSON.parse(body)
      errorCode = parsed.code || parsed.error?.code
    } catch { /* not JSON */ }

    lastError = new Error(
      `DashScope submit failed: ${res.status} ${errorCode || ''} ${body.slice(0, 200)}`
    )

    // Genuine rejections — never retry: content moderation + copyright/IP.
    if (errorCode === 'DataInspectionFailed' || errorCode === 'IPInfringementSuspect') {
      throw lastError
    }
    // InvalidParameter from these models is most often DashScope's flaky CROSS-REGION
    // fetch of the reference images (a transient — the same shot/options succeed on a
    // retry), not a genuinely bad option. So let it retry with the backoff above
    // instead of failing the render outright. Other non-retryable statuses still throw.
    if (errorCode !== 'InvalidParameter' && !isRetryableStatus(res.status)) {
      throw lastError
    }
  }

  throw lastError ?? new Error('DashScope submit failed after retries')
}

// ============================================================
// Poll
// ============================================================

const STATUS_MAP: Record<DashScopeTaskStatus, InternalPollStatus> = {
  'PENDING': 'pending',
  'RUNNING': 'processing',
  'SUCCEEDED': 'completed',
  'FAILED': 'failed',
  'CANCELED': 'cancelled',
  'UNKNOWN': 'unknown',
}

export async function pollWanJob(taskId: string): Promise<WanPollResult> {
  const apiKey = process.env.DASHSCOPE_API_KEY
  if (!apiKey) throw new Error('DASHSCOPE_API_KEY not configured')

  const res = await fetch(
    `${DASHSCOPE_BASE}/tasks/${encodeURIComponent(taskId)}`,
    {
      headers: { 'Authorization': `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(15_000),
    }
  )

  if (!res.ok) throw new Error(`DashScope poll failed: ${res.status}`)

  const data = await res.json()
  const rawStatus: string = data.output?.task_status ?? 'FAILED'
  const status = STATUS_MAP[rawStatus as DashScopeTaskStatus] ?? 'unknown'

  let errorMessage: string | undefined
  let errorCode: string | undefined

  if (status === 'failed' || status === 'cancelled') {
    errorCode = data.output?.code || data.code
    const reason = data.output?.message || data.message || data.output?.code
    errorMessage = reason ? String(reason).slice(0, 200) : 'Generation failed'
  }

  return {
    status,
    videoUrl: status === 'completed' ? (data.output?.video_url as string | undefined) : undefined,
    errorMessage,
    errorCode,
    inputVideoDuration: status === 'completed' && Number.isFinite(data.usage?.input_video_duration)
      ? Number(data.usage.input_video_duration)
      : undefined,
    outputVideoDuration: status === 'completed' && Number.isFinite(data.usage?.output_video_duration)
      ? Number(data.usage.output_video_duration)
      : undefined,
  }
}

export type DashScopeCancelPhase = 'not_started' | 'running' | 'finished' | 'unknown'

/**
 * POST /tasks/{id}/cancel works for PENDING only.
 * RUNNING returns HTTP 400 and the task keeps going.
 */
export async function cancelPendingWanJob(taskId: string): Promise<DashScopeCancelPhase> {
  let polled: { status: string }
  try {
    polled = await pollWanJob(taskId)
  } catch {
    return 'unknown'
  }
  if (polled.status === 'completed' || polled.status === 'failed' || polled.status === 'cancelled') return 'finished'
  if (polled.status !== 'pending') return 'running'
  const apiKey = process.env.DASHSCOPE_API_KEY
  if (!apiKey) return 'unknown'
  const res = await fetch(`${DASHSCOPE_BASE}/tasks/${encodeURIComponent(taskId)}/cancel`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15_000),
  })
  if (res.ok) return 'not_started'
  if (res.status === 400) return 'running'
  return 'unknown'
}

/**
 * Store the task id only while the row is still in its pre-submit status.
 * A cancel that won first is left cancelled. The DashScope task is then
 * cancelled best-effort, and this function does not refund.
 */
export async function storeWanTaskUnlessCancelled(
  client: SupabaseClient,
  rowId: string,
  taskId: string,
  fromStatus: 'pending' | 'processing',
): Promise<'stored' | 'missed'> {
  const patch = fromStatus === 'pending'
    ? { status: 'processing', external_task_id: taskId }
    : { external_task_id: taskId }
  const { data, error } = await client
    .from('ai_video_generations')
    .update(patch)
    .eq('id', rowId)
    .eq('status', fromStatus)
    .is('external_task_id', null)
    .select('id')
    .maybeSingle()
  if (error) {
    console.error('[dashscope] could not store the task id for', rowId, error.message)
    return 'missed'
  }
  if (data) return 'stored'
  await cancelPendingWanJob(taskId).catch((err) => {
    console.error('[dashscope] cancel after a lost submit write failed:', err instanceof Error ? err.message : err)
  })
  return 'missed'
}
