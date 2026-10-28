/**
 * AI Video Generator — provider API clients
 * Seedance 1.5 via BytePlus ModelArk
 *
 * POST /contents/generations/tasks → task id → GET /contents/generations/tasks/{id}
 * Status values: submitted (→ pending), processing, succeeded, failed
 */

import { AI_VIDEO_MODELS, isSeedance2, resolveStrictFrameRatio } from '@/lib/ai/ai-video-models'
import { parseSeedance25TotalTokens, type Seedance25InputTier } from '@/lib/ai/seedance-2-5-pricing'
import { SEEDANCE_EDIT_REFUSAL_MESSAGE, seedanceEditPrompt, seedanceExtendPrompt } from '@/lib/power-studio/video-extend'
import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'
import { studioUrlForVendorFetch, studioUrlForVendorFetchOptional } from '@/lib/storage/studio-signed-playback'
import { isOutcomeUnknownFetchError, SubmitOutcomeUnknownError } from '@/lib/ai/submit-indeterminate'

// ============================================================
// SSRF Protection — allowlist of trusted video CDN hostnames
// ============================================================

const ALLOWED_VIDEO_HOSTS = [
  // BytePlus (Seedance)
  'ark.ap-southeast.bytepluses.com',
  'ark-content-generation-ap-southeast-1.bytepluses.com', // BytePlus content CDN
  'volces.com',                                 // Seedance video CDN (*.tos-ap-southeast-1.volces.com)
  'tos-cn-i-qvj2lq49k0.cloud.bytedance.com',  // BytePlus CDN
  'tos-s-drcn-cn.cloud.huawei.com',            // Occasional BytePlus CDN
  // DashScope (Wan 2.7) — subdomain varies per task (dashscope-463f, dashscope-a717, etc.)
  'oss-accelerate.aliyuncs.com',
  'oss-cn-shanghai.aliyuncs.com',
  // HeyGen (AI Avatars) — rendered video + asset hosts (server-side reupload)
  'files2.heygen.ai',
  'resource2.heygen.ai',
  // Google Gemini Omni Flash — server-side fetch ONLY (download+reupload before the
  // client sees anything; the key-bearing URL never reaches the browser → no CSP change)
  'generativelanguage.googleapis.com',
  // Kling (ENG-205) — SUFFIX entries, deliberately not a pinned hostname. Live completions
  // serve from v15-kling-fdl.klingai.com, which appears in NONE of Kling's own doc examples
  // (those use p2-kling.klingai.com, s15-kling.klingai.com, v4-kling.kechuangai.com), and the
  // v15- prefix reads as a numbered pool — a literal entry would rot silently. kechuangai.com
  // is a second Kling-operated domain seen on input assets.
  'klingai.com',
  'kechuangai.com',
  // FAL-hosted Kling output. FAL uses numbered media pools (v3b observed live), so trust
  // the provider-owned parent domain while retaining exact suffix-boundary matching.
  'fal.media',
  // Higgsfield & Genjutsu output CDNs
  'cloudfront.net',
  'higgsfield.ai',
]

export function isAllowedVideoUrl(url: string): boolean {
  try {
    const { hostname } = new URL(url)
    return ALLOWED_VIDEO_HOSTS.some(h => hostname === h || hostname.endsWith(`.${h}`))
  } catch {
    return false
  }
}

/**
 * Provider hosts a completed clip can still play from before it is copied into our storage.
 * `generativelanguage.googleapis.com` is deliberately absent: that URL carries an API key and
 * is fetched only on the server, never by a download button.
 */
const CLIENT_VIDEO_DOWNLOAD_HOSTS = ALLOWED_VIDEO_HOSTS.filter(
  (host) => host !== 'generativelanguage.googleapis.com',
)

export function isAllowedClientVideoDownloadUrl(url: string): boolean {
  try {
    const { hostname } = new URL(url)
    return CLIENT_VIDEO_DOWNLOAD_HOSTS.some(h => hostname === h || hostname.endsWith(`.${h}`))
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
  ratio: string           // '16:9', '9:16', '1:1', '4:3', '3:4', 'adaptive'
  duration: number        // 4–12 integer seconds
  resolution: string      // '720p' | '1080p' | '4k'
  generate_audio: boolean
  watermark: boolean
  firstFrameUrl?: string      // optional — triggers I2V mode
  lastFrameUrl?: string       // optional — can combine with firstFrameUrl
  referenceImageUrl?: string  // optional — influences style/subject without constraining frames
  callbackUrl?: string        // optional — BytePlus sends status callbacks to this URL
}
// Note: quantity is deliberately excluded — it controls how many times route.ts
// calls submitSeedanceJob(), not anything the provider needs to know.

// ============================================================
// Seedance 2.0 — multimodal reference content array builder
// ============================================================

export type Seedance2ReferenceRole = 'first_frame' | 'last_frame' | 'reference_image' | 'reference_video' | 'reference_audio'

export interface Seedance2Reference {
  type: 'image' | 'video' | 'audio'
  url: string
  role: Seedance2ReferenceRole
  /** Estimate metadata only; omitted from the provider request content. */
  durationSec?: number
  /** Display name for the composer and the clip. Omitted from the BytePlus body. */
  fileName?: string
  /**
   * Server-measured clip length, kept only after its receipt verified (ENG-1334). The Seedance 2.5
   * hold and the 1080p promote read it. Omitted from the BytePlus body.
   */
  measuredDurationSec?: number
  /**
   * Our storage path for the original file. The provider only receives `url`
   * (`asset://` once a portrait is active). The detail view signs this path.
   */
  previewPath?: string
}

/** Classify only canonical references accepted by server validation; duration metadata is inert. */
export function classifySeedance25InputTier(
  references: readonly Seedance2Reference[],
): Seedance25InputTier {
  return references.some(reference => reference.type === 'video' && reference.role === 'reference_video')
    ? 'with-reference-video'
    : 'without-reference-video'
}

/**
 * The failure line we store from BytePlus, cut to the column's 200 characters. BytePlus's own
 * edit refusal runs longer and lost its ending, so it is stored as one plain sentence instead.
 */
export function byteplusFailureMessage(reason: unknown): string {
  const text = String(reason)
  if (/identified your task as video editing/i.test(text)) return SEEDANCE_EDIT_REFUSAL_MESSAGE
  return text.slice(0, 200)
}

export interface Seedance2Options {
  ratio: string
  duration: number        // 4–15, or -1 for smart
  resolution: string      // registry-validated (Standard: 720p/1080p/4k; Fast/Mini: 720p)
  generate_audio: boolean
  watermark: boolean
  callbackUrl?: string
  references?: Seedance2Reference[]
  safetyIdentifier?: string  // hashed user ID
  /** Seedance 2.5 only. Forces a 480p draft task. Never read this from stored options. */
  draft?: boolean
  /** Seedance 2.5 video extend or edit (ENG-1155). Sent as omni_reference_task_type. */
  omniReferenceTaskType?: 'extend' | 'edit'
}

const SEEDANCE2_REFERENCE_ROLES: readonly Seedance2ReferenceRole[] = [
  'first_frame', 'last_frame', 'reference_image', 'reference_video', 'reference_audio',
]

function seedance2ReferenceFromStored(value: unknown): Seedance2Reference | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const ref = value as Record<string, unknown>
  if (typeof ref.url !== 'string' || !ref.url) return null
  if (ref.type !== 'image' && ref.type !== 'video' && ref.type !== 'audio') return null
  if (typeof ref.role !== 'string' || !SEEDANCE2_REFERENCE_ROLES.includes(ref.role as Seedance2ReferenceRole)) return null
  const role = ref.role as Seedance2ReferenceRole
  const expectedType = role === 'reference_video' ? 'video' : role === 'reference_audio' ? 'audio' : 'image'
  if (ref.type !== expectedType) return null
  const fileName = seedanceReferenceFileName(ref.fileName)
  return {
    type: ref.type,
    url: ref.url,
    role,
    ...(typeof ref.durationSec === 'number' && Number.isFinite(ref.durationSec) ? { durationSec: ref.durationSec } : {}),
    ...(typeof ref.measuredDurationSec === 'number' && Number.isFinite(ref.measuredDurationSec) && ref.measuredDurationSec > 0
      ? { measuredDurationSec: ref.measuredDurationSec } : {}),
    ...(fileName ? { fileName } : {}),
  }
}

/** Short label stored on the job. A path is reduced to its last segment. */
export function seedanceReferenceFileName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const base = value.split(/[/\\]/).pop()?.replace(/[\u0000-\u001f]/g, '').trim() ?? ''
  if (!base) return undefined
  return base.slice(0, 80)
}

/**
 * Map persisted `ai_video_generations.options` onto the Seedance 2 submit shape.
 * The row is JSON; this is the ONE place both the POST dispatch and the queue drain
 * rebuild `Seedance2Options` instead of asserting `Record<string, unknown>`.
 * Callback/safety metadata is still added only by {@link withSeedanceRuntimeOptions}.
 */
export function seedance2OptionsFromStored(stored: Record<string, unknown>): Seedance2Options {
  const references = Array.isArray(stored.references)
    ? stored.references.flatMap((entry) => {
        const ref = seedance2ReferenceFromStored(entry)
        return ref ? [ref] : []
      })
    : undefined

  return {
    ratio: typeof stored.ratio === 'string' && stored.ratio ? stored.ratio : 'adaptive',
    duration: typeof stored.duration === 'number' && Number.isFinite(stored.duration) ? stored.duration : 5,
    resolution: typeof stored.resolution === 'string' && stored.resolution ? stored.resolution : '720p',
    generate_audio: typeof stored.generate_audio === 'boolean' ? stored.generate_audio : true,
    watermark: stored.watermark === true,
    ...(stored.omni_reference_task_type === 'extend' || stored.omni_reference_task_type === 'edit'
      ? { omniReferenceTaskType: stored.omni_reference_task_type }
      : {}),
    ...(references && references.length > 0 ? { references } : {}),
    ...(typeof stored.callbackUrl === 'string' && stored.callbackUrl ? { callbackUrl: stored.callbackUrl } : {}),
  }
}

/** Add server-derived Seedance metadata only to the in-memory provider request. */
export function withSeedanceRuntimeOptions(
  options: Seedance2Options,
  publisherId: string,
  callbackUrl?: string,
): Seedance2Options {
  return {
    ...options,
    safetyIdentifier: publisherId.replace(/-/g, '').slice(0, 64),
    ...(callbackUrl ? { callbackUrl } : {}),
  }
}

/**
 * Build the `content[]` array for Seedance 2.0 API.
 * Order: images (first_frame → last_frame → reference_image) → videos → audio → text
 * Mutual exclusivity: first/last frame roles cannot mix with reference_* roles (enforced by caller).
 * Note: Seedance 2.0 does not document a negative_prompt field — it is intentionally not
 * emitted here even when callers pass one, to avoid polluting the prompt with `--negative_prompt`.
 */
function buildSeedance2Content(
  prompt: string,
  references: Seedance2Reference[]
): object[] {
  const content: object[] = []

  // First frame
  const firstFrame = references.find(r => r.role === 'first_frame')
  if (firstFrame) {
    content.push({ type: 'image_url', image_url: { url: firstFrame.url }, role: 'first_frame' })
  }

  // Last frame
  const lastFrame = references.find(r => r.role === 'last_frame')
  if (lastFrame) {
    content.push({ type: 'image_url', image_url: { url: lastFrame.url }, role: 'last_frame' })
  }

  // Reference images
  for (const ref of references.filter(r => r.role === 'reference_image')) {
    content.push({ type: 'image_url', image_url: { url: ref.url }, role: 'reference_image' })
  }

  // Reference videos
  for (const ref of references.filter(r => r.role === 'reference_video')) {
    content.push({ type: 'video_url', video_url: { url: ref.url }, role: 'reference_video' })
  }

  // Reference audio
  for (const ref of references.filter(r => r.role === 'reference_audio')) {
    content.push({ type: 'audio_url', audio_url: { url: ref.url }, role: 'reference_audio' })
  }

  // Text prompt last (BytePlus convention)
  content.push({ type: 'text', text: prompt })

  return content
}

export async function submitSeedance2Job(
  modelId: string,
  prompt: string,
  options: Seedance2Options,
  apiKeyOverride?: string
): Promise<string> {
  assertLiveVendorCallsAllowed('byteplus')
  const apiKey = apiKeyOverride || process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY
  if (!apiKey) throw new Error('BYTEPLUS_MODELARK_API_KEY / BYTEPLUS_API_KEY not configured')

  const references = await Promise.all((options.references ?? []).map(async (ref) => ({
    ...ref,
    url: await studioUrlForVendorFetch(ref.url),
  })))
  const extending = options.omniReferenceTaskType === 'extend'
  const editing = options.omniReferenceTaskType === 'edit'
  const taskPrompt = extending ? seedanceExtendPrompt(prompt) : editing ? seedanceEditPrompt(prompt) : prompt
  const content = buildSeedance2Content(taskPrompt, references)

  const requestBody = JSON.stringify({
    model: modelId,
    content,
    // Last line of defence for the strict-frame constraint: every submit path funnels through
    // here (API route, drain cron replaying a stored row, reel b-roll), so a caller that builds
    // its own options can never reach BytePlus with a ratio the request shape forbids. The API
    // route applies the SAME resolver before persisting, so the stored row and the wire agree —
    // this call is the backstop, not the only application. Idempotent: adaptive → adaptive.
    // Extend must stay adaptive: BytePlus keeps the source clip's shape.
    ratio: extending || editing ? 'adaptive' : resolveStrictFrameRatio(modelId, options.ratio, references),
    duration: options.duration,
    resolution: options.draft ? '480p' : options.resolution,
    generate_audio: options.generate_audio,
    watermark: options.watermark,
    ...(extending || editing ? { omni_reference_task_type: options.omniReferenceTaskType } : {}),
    ...(options.draft ? { draft: true } : {}),
    ...(options.callbackUrl && { callback_url: options.callbackUrl }),
    ...(options.safetyIdentifier && { safety_identifier: options.safetyIdentifier }),
  })

  let lastError: Error | null = null

  for (let attempt = 0; attempt <= SUBMIT_MAX_RETRIES; attempt++) {
    if (attempt > 0) {
      const delay = SUBMIT_BASE_DELAY_MS * Math.pow(2, attempt - 1)
      console.warn(`[seedance2] retry ${attempt}/${SUBMIT_MAX_RETRIES} after ${delay}ms base delay`)
      await sleepWithJitter(delay)
    }

    const res = await postArkTask(apiKey, requestBody)

    if (res.ok) {
      const data = await res.json()
      if (!data.id) throw new SubmitOutcomeUnknownError('byteplus', new Error('Seedance 2.0: no task id in response'))
      return data.id
    }

    const body = await res.text().catch(() => '')
    lastError = new Error(`Seedance 2.0 submit failed: ${res.status} ${body.slice(0, 200)}`)

    if (!isRetryableStatus(res.status)) {
      throw lastError
    }
  }

  throw lastError ?? new Error('Seedance 2.0 submit failed after retries')
}

/**
 * Promote a succeeded Seedance 2.5 draft to 1080p.
 * BytePlus reuses the prompt, pictures, sound, length, and shape. Sending them again is an error.
 * Resolution, watermark, callback, and the user id must be sent: omitted fields use the model
 * default, not the draft's value. mp4 is the webpage-compatible output format.
 */
export function seedance25DraftFinalRequest(input: {
  modelId: string
  draftTaskId: string
  callbackUrl?: string
  safetyIdentifier?: string
}): Record<string, unknown> {
  return {
    model: input.modelId,
    content: [{ type: 'draft_task', draft_task: { id: input.draftTaskId } }],
    resolution: '1080p',
    watermark: false,
    output_format: 'mp4',
    ...(input.callbackUrl ? { callback_url: input.callbackUrl } : {}),
    ...(input.safetyIdentifier ? { safety_identifier: input.safetyIdentifier } : {}),
  }
}

export async function submitSeedance25DraftFinal(
  modelId: string,
  draftTaskId: string,
  runtime: { callbackUrl?: string; safetyIdentifier?: string },
  apiKeyOverride?: string,
): Promise<string> {
  const apiKey = apiKeyOverride || process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY
  if (!apiKey) throw new Error('BYTEPLUS_MODELARK_API_KEY / BYTEPLUS_API_KEY not configured')
  if (!draftTaskId) throw new Error('Seedance 2.5 draft promotion requires the preview task id')

  const requestBody = JSON.stringify(seedance25DraftFinalRequest({
    modelId,
    draftTaskId,
    callbackUrl: runtime.callbackUrl,
    safetyIdentifier: runtime.safetyIdentifier,
  }))

  let lastError: Error | null = null
  for (let attempt = 0; attempt <= SUBMIT_MAX_RETRIES; attempt++) {
    if (attempt > 0) {
      const delay = SUBMIT_BASE_DELAY_MS * Math.pow(2, attempt - 1)
      console.warn(`[seedance2] draft final retry ${attempt}/${SUBMIT_MAX_RETRIES} after ${delay}ms base delay`)
      await sleepWithJitter(delay)
    }
    const res = await postArkTask(apiKey, requestBody)
    if (res.ok) {
      const data = await res.json()
      if (!data.id) throw new SubmitOutcomeUnknownError('byteplus', new Error('Seedance 2.5 draft final: no task id in response'))
      return data.id
    }
    const body = await res.text().catch(() => '')
    lastError = new Error(`Seedance 2.5 draft final failed: ${res.status} ${body.slice(0, 200)}`)
    if (!isRetryableStatus(res.status)) throw lastError
  }
  throw lastError ?? new Error('Seedance 2.5 draft final failed after retries')
}

/**
 * Long enough for BytePlus to answer a submit with large reference clips (30 s cut real requests
 * off mid-flight, ENG-1335), well inside the 300 s route budget across retries.
 */
const SUBMIT_TIMEOUT_MS = 60_000

/**
 * POSTs a task. A timeout or a connection that dies mid-request throws SubmitOutcomeUnknownError:
 * BytePlus may have created the task, so the caller must not fail, refund or resend it (ENG-1335).
 */
async function postArkTask(apiKey: string, requestBody: string): Promise<Response> {
  try {
    return await fetch(`${ARK_BASE}/contents/generations/tasks`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: requestBody,
      signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
    })
  } catch (err) {
    if (isOutcomeUnknownFetchError(err)) throw new SubmitOutcomeUnknownError('byteplus', err)
    throw err
  }
}

export interface SeedanceTaskSummary {
  id: string
  model: string
  status: string
  createdAtMs: number
  /** What we sent as `safety_identifier`: the publisher id without dashes (withSeedanceRuntimeOptions). */
  safetyIdentifier: string | null
}

const TASK_LIST_PAGE_SIZE = 100
const TASK_LIST_MAX_PAGES = 5

/**
 * Tasks on one BytePlus account for one model, newest first, back to `sinceMs` (ENG-1335). Read
 * only. BytePlus keeps the last 7 days. Stops at `TASK_LIST_MAX_PAGES` pages; `complete` says
 * whether the whole window was read, so a caller never treats a truncated list as "no task".
 */
export async function listSeedanceTasks(
  apiKey: string,
  modelId: string,
  sinceMs: number,
): Promise<{ tasks: SeedanceTaskSummary[]; complete: boolean }> {
  const tasks: SeedanceTaskSummary[] = []
  for (let page = 1; page <= TASK_LIST_MAX_PAGES; page++) {
    const query = new URLSearchParams({
      page_num: String(page),
      page_size: String(TASK_LIST_PAGE_SIZE),
      'filter.model': modelId,
    })
    const res = await fetch(`${ARK_BASE}/contents/generations/tasks?${query}`, {
      headers: { 'Authorization': `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) throw new Error(`Seedance task list failed: ${res.status}`)
    const data = await res.json() as { items?: Array<Record<string, unknown>> }
    const items = Array.isArray(data.items) ? data.items : []
    for (const item of items) {
      if (typeof item.id !== 'string' || typeof item.created_at !== 'number') continue
      tasks.push({
        id: item.id,
        model: typeof item.model === 'string' ? item.model : modelId,
        status: typeof item.status === 'string' ? item.status : 'unknown',
        createdAtMs: item.created_at * 1000,
        safetyIdentifier: typeof item.safety_identifier === 'string' ? item.safety_identifier : null,
      })
    }
    const oldest = tasks.length > 0 ? tasks[tasks.length - 1].createdAtMs : Infinity
    if (items.length < TASK_LIST_PAGE_SIZE || oldest < sinceMs) {
      return { tasks: tasks.filter(task => task.createdAtMs >= sinceMs), complete: true }
    }
  }
  return { tasks: tasks.filter(task => task.createdAtMs >= sinceMs), complete: false }
}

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

export async function submitSeedanceJob(
  prompt: string,
  options: SeedanceOptions,
  negativePrompt?: string | null,
  apiKeyOverride?: string
): Promise<string> {
  assertLiveVendorCallsAllowed('byteplus')
  const apiKey = apiKeyOverride || process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY
  if (!apiKey) throw new Error('BYTEPLUS_MODELARK_API_KEY / BYTEPLUS_API_KEY not configured')

  // Build content array — images before text (BytePlus convention)
  const content: { type: string; text?: string; image_url?: { url: string }; role?: string }[] = []

  const referenceImageUrl = await studioUrlForVendorFetchOptional(options.referenceImageUrl)
  const firstFrameUrl = await studioUrlForVendorFetchOptional(options.firstFrameUrl)
  const lastFrameUrl = await studioUrlForVendorFetchOptional(options.lastFrameUrl)

  // Reference image — no role field (influences style/subject without constraining frames)
  if (referenceImageUrl) {
    content.push({ type: 'image_url', image_url: { url: referenceImageUrl } })
  }
  if (firstFrameUrl) {
    content.push({ type: 'image_url', image_url: { url: firstFrameUrl }, role: 'first_frame' })
  }
  if (lastFrameUrl) {
    content.push({ type: 'image_url', image_url: { url: lastFrameUrl }, role: 'last_frame' })
  }
  content.push({
    type: 'text',
    text: negativePrompt ? `${prompt} --negative_prompt ${negativePrompt}` : prompt,
  })

  const requestBody = JSON.stringify({
    model: AI_VIDEO_MODELS['seedance-1-5'].modelId,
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

    const res = await postArkTask(apiKey, requestBody)

    if (res.ok) {
      const data = await res.json()
      if (!data.id) throw new SubmitOutcomeUnknownError('byteplus', new Error('Seedance: no task id in response'))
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

/**
 * The finished video's length in seconds from a BytePlus task or callback body (`duration`, top
 * level). A `-1` request ("match the clip") comes back as the real length (ENG-1730).
 */
export function parseSeedanceDurationSec(payload: unknown): number | undefined {
  const duration = payload && typeof payload === 'object' ? (payload as { duration?: unknown }).duration : undefined
  return typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? Math.round(duration) : undefined
}

export async function pollSeedanceJob(taskId: string, apiKeyOverride?: string): Promise<{
  status: 'pending' | 'processing' | 'succeeded' | 'failed'
  videoUrl?: string
  errorMessage?: string
  completionTokens?: number
  totalTokens?: number
  durationSec?: number
}> {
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
    errorMessage = reason ? byteplusFailureMessage(reason) : 'Model generation failed'
  }

  return {
    status,
    videoUrl: status === 'succeeded' ? (data.content?.video_url as string | undefined) : undefined,
    errorMessage,
    completionTokens: typeof data.usage?.completion_tokens === 'number'
      ? data.usage.completion_tokens
      : undefined,
    totalTokens: status === 'succeeded' ? parseSeedance25TotalTokens(data) : undefined,
    durationSec: status === 'succeeded' ? parseSeedanceDurationSec(data) : undefined,
  }
}

export type UpstreamCancelPhase = 'not_started' | 'running' | 'finished' | 'unknown'

/**
 * DELETE only while the task is still queued.
 * The same call deletes a finished record, so a running or finished task is never sent.
 */
export async function cancelQueuedSeedanceJob(
  taskId: string,
  apiKeyOverride?: string,
): Promise<UpstreamCancelPhase> {
  let polled: { status: string }
  try {
    polled = await pollSeedanceJob(taskId, apiKeyOverride)
  } catch {
    return 'unknown'
  }
  if (polled.status === 'succeeded' || polled.status === 'failed' || polled.status === 'cancelled' || polled.status === 'expired') {
    return 'finished'
  }
  const queued = polled.status === 'pending' || polled.status === 'queued' || polled.status === 'submitted'
  if (!queued) return 'running'
  const apiKey = apiKeyOverride || process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY
  if (!apiKey) return 'unknown'
  const res = await fetch(`${ARK_BASE}/contents/generations/tasks/${encodeURIComponent(taskId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15_000),
  })
  return res.ok ? 'not_started' : 'unknown'
}
