/**
 * Kling video provider — submit, poll, and failure classification (ENG-205 U4).
 *
 * Three endpoint shapes, routed per model — never pattern-guessed:
 *   kling-3.0 / kling-3.0-turbo, no frames  → POST /text-to-video/<modelId>   (top-level `prompt`)
 *   kling-3.0 / kling-3.0-turbo, with frame → POST /image-to-video/<modelId>  (`contents[]`)
 *   kling-3.0-omni (always)                 → POST /omni-video/kling-3.0-omni (`contents[]`)
 *
 * /text-to-video does NOT take contents[] — sending the array yields 1201 "prompt cannot be
 * empty", a message that points at the prompt rather than the schema (cost a debugging cycle
 * during the 2026-07-31 live probe).
 *
 * Kling invariants encoded here:
 * - `settings.multi_shot: false` on EVERY submission (R17). The API default is true, which
 *   auto-plans shot transitions and returns a multi-cut video — a silent failure for pipelines
 *   that assume one continuous clip.
 * - No `negative_prompt` field exists (R15); negatives fold inline via the shared prompt kit.
 * - `settings.audio` is 'native'/'off' on this family (R18 — Motion Control uses a DIFFERENT
 *   enum, 'original'/'off'; do not generalise this one).
 * - HTTP 200 does not mean success: the body's `code` must be 0. And a `code: 0` submit does
 *   not mean the task will run — over-limit can fail ASYNCHRONOUSLY with "parallel task over
 *   resource pack limit" (measured: 7 submits against a cap of 5 all returned code 0, two then
 *   failed async). That message classifies as retryable infrastructure, never a generation
 *   failure — see classifyKlingFailure.
 */

import { foldNegativeIntoPrompt } from '@/lib/ai/seedance-prompt-kit'
import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'
import { studioUrlForVendorFetch, studioUrlForVendorFetchOptional } from '@/lib/storage/studio-signed-playback'

// Both api.klingai.com and api-singapore.klingai.com accept the same key (verified live
// 2026-07-30); singapore is the documented example host and the closer region.
const KLING_BASE = 'https://api-singapore.klingai.com'

// Kling's hard prompt cap. The registry limits user input to 2500 so the folded negative
// tail cannot push past this; the builder throws rather than submit a guaranteed 1201.
const KLING_PROMPT_HARD_CAP = 3072

const SUBMIT_MAX_RETRIES = 3
const SUBMIT_BASE_DELAY_MS = 1_000

export type KlingModelId = 'kling-3.0' | 'kling-3.0-turbo' | 'kling-3.0-omni'

export interface KlingSubmitOptions {
  duration: number            // 3–15 integer seconds (ignored by Motion Control — output follows the motion video)
  resolution: string          // '720p' | '1080p' | '4k' (4k on 3.0/Omni only; Turbo/Motion stay HD)
  aspectRatio: string         // '16:9' | '9:16' | '1:1' — sent only when no first frame; MC has no such field
  generateAudio: boolean      // → settings.audio 'native'|'off'; Motion Control maps to 'original'|'off' (R18)
  callbackUrl?: string
  externalTaskId?: string     // unique per account; lets the webhook cross-check our row id
  firstFrameUrl?: string
  lastFrameUrl?: string       // requires firstFrameUrl; unsupported on turbo
  referenceImageUrls?: string[] // omni refer_image only, max 7
  // Motion Control (/motion-control/kling-3.0) — all three travel together:
  motionControl?: boolean
  motionVideoUrl?: string           // motion reference video (.mp4/.mov, 3s min; ≤30s video-orientation, ≤10s image-orientation)
  motionImageUrl?: string           // appearance reference image
  characterOrientation?: 'video' | 'image'  // REQUIRED by the endpoint; drives the duration cap
}

/**
 * Map a row's stored `options` (DB shape — `ratio`, `generateAudio`, …) to KlingSubmitOptions
 * (client shape — `aspectRatio`, …). The ONE mapper both submit paths use: the direct-POST
 * dispatch used to spread stored options raw, so `aspectRatio` arrived undefined — silently
 * defaulted to 16:9 on t2v (a 9:16 request rendered landscape) and hard-failed Omni with
 * 1201 "Aspect ratio must be specified". Field-name drift between the two shapes must die
 * here, not in each caller.
 */
export function klingSubmitOptionsFromStored(
  stored: Record<string, unknown>,
  extras: { externalTaskId?: string; callbackUrl?: string } = {}
): KlingSubmitOptions {
  return {
    duration: Number(stored.duration ?? 5),
    resolution: typeof stored.resolution === 'string' ? stored.resolution : '720p',
    aspectRatio: typeof stored.ratio === 'string' ? stored.ratio : '16:9',
    generateAudio: stored.generateAudio === true,
    callbackUrl: extras.callbackUrl ?? (typeof stored.callbackUrl === 'string' ? stored.callbackUrl : undefined),
    externalTaskId: extras.externalTaskId,
    firstFrameUrl: typeof stored.firstFrameUrl === 'string' && stored.firstFrameUrl ? stored.firstFrameUrl : undefined,
    lastFrameUrl: typeof stored.lastFrameUrl === 'string' && stored.lastFrameUrl ? stored.lastFrameUrl : undefined,
    referenceImageUrls: Array.isArray(stored.referenceImageUrls)
      ? (stored.referenceImageUrls as unknown[]).filter((u): u is string => typeof u === 'string')
      : undefined,
    motionControl: stored.motionControl === true,
    motionVideoUrl: typeof stored.motionVideoUrl === 'string' && stored.motionVideoUrl ? stored.motionVideoUrl : undefined,
    motionImageUrl: typeof stored.motionImageUrl === 'string' && stored.motionImageUrl ? stored.motionImageUrl : undefined,
    characterOrientation: stored.characterOrientation === 'image' || stored.characterOrientation === 'video'
      ? stored.characterOrientation : undefined,
  }
}

export async function signKlingSubmitMedia(options: KlingSubmitOptions): Promise<KlingSubmitOptions> {
  return {
    ...options,
    firstFrameUrl: await studioUrlForVendorFetchOptional(options.firstFrameUrl),
    lastFrameUrl: await studioUrlForVendorFetchOptional(options.lastFrameUrl),
    referenceImageUrls: options.referenceImageUrls
      ? await Promise.all(options.referenceImageUrls.map((url) => studioUrlForVendorFetch(url)))
      : undefined,
    motionVideoUrl: await studioUrlForVendorFetchOptional(options.motionVideoUrl),
    motionImageUrl: await studioUrlForVendorFetchOptional(options.motionImageUrl),
  }
}

/** Typed submit/poll error carrying Kling's service code for classification. */
export class KlingApiError extends Error {
  readonly httpStatus?: number
  readonly serviceCode?: number
  constructor(message: string, opts: { httpStatus?: number; serviceCode?: number } = {}) {
    super(message)
    this.name = 'KlingApiError'
    this.httpStatus = opts.httpStatus
    this.serviceCode = opts.serviceCode
  }
}

// ============================================================
// Failure classification
// ============================================================

export type KlingFailureClass = 'retryable' | 'moderation' | 'config'

/**
 * The async over-limit failure message (measured live 2026-07-31). A task that dies with this
 * was ACCEPTED at submit (code 0) and then killed by the package's concurrency ceiling — the
 * work was never attempted, so the row must re-queue with its charge held, never refund as a
 * generation failure and never surface a refusal to the user.
 */
export const KLING_OVER_LIMIT_MESSAGE = 'parallel task over resource pack limit'

/**
 * Classify a Kling failure by service code, HTTP status, and message.
 *   retryable  → transient: re-queue / back off (rate limits, concurrency, 5xx, async over-limit)
 *   moderation → content policy (1300/1301): user-facing generation failure, refund in full (R13)
 *   config     → auth, invalid params, exhausted package: our problem, fail fast, refund
 */
export function classifyKlingFailure(input: {
  httpStatus?: number
  serviceCode?: number
  message?: string
}): KlingFailureClass {
  const msg = (input.message ?? '').toLowerCase()
  if (msg.includes(KLING_OVER_LIMIT_MESSAGE)) return 'retryable'

  // Async moderation is MESSAGE-ONLY: a post-submit content block surfaces as status
  // 'failed' with a policy message and no service code (the 1301 code only appears on the
  // HTTP 400 at submit, which sees just the prompt). Without this, the common moderation
  // path — the generated content tripping policy — would classify as 'config' and show the
  // user a generic failure instead of the content-policy message. Refund is identical
  // either way; only the user-facing wording rides on this.
  if (/content (risk|security|policy)|risk control|content moderation/.test(msg)) return 'moderation'

  const code = input.serviceCode
  if (code !== undefined) {
    if (code === 1302 || code === 1303) return 'retryable'          // rate limit / concurrency
    if (code >= 5000 && code <= 5002) return 'retryable'            // server internal
    if (code === 1300 || code === 1301) return 'moderation'         // content security policy
    if (code >= 1000 && code <= 1004) return 'config'               // auth
    if (code >= 1100 && code <= 1103) return 'config'               // account/package (1102 = pack exhausted)
    if (code >= 1200 && code <= 1203) return 'config'               // invalid params
    return 'config'
  }

  const status = input.httpStatus
  if (status === 429 || (status !== undefined && status >= 500)) return 'retryable'
  return 'config'
}

// ============================================================
// Request builder — pure, exported for tests
// ============================================================

interface KlingRequest {
  path: string
  body: Record<string, unknown>
}

/**
 * Build the endpoint path + body for a Kling submission. Pure — no fetch, no env.
 * `prompt` should be the raw user prompt; `negativePrompt` folds in here via the shared kit
 * (one source of truth for the inline-negatives convention, same as the Gemini path).
 */
export function buildKlingRequest(
  modelId: KlingModelId,
  prompt: string,
  options: KlingSubmitOptions,
  negativePrompt?: string | null
): KlingRequest {
  const finalPrompt = foldNegativeIntoPrompt(prompt.trim(), negativePrompt)
  if (finalPrompt.length > KLING_PROMPT_HARD_CAP) {
    throw new KlingApiError(
      `Prompt with folded negatives is ${finalPrompt.length} chars — Kling's hard cap is ${KLING_PROMPT_HARD_CAP}`
    )
  }

  // Motion Control — its own endpoint and contract, checked before the frame/ref rules
  // (which do not apply to it).
  if (options.motionControl) {
    if (!options.motionVideoUrl || !options.motionImageUrl) {
      throw new KlingApiError('Motion Control requires a motion reference video and an appearance image')
    }
    if (!options.characterOrientation) {
      throw new KlingApiError('Motion Control requires character_orientation (image or video)')
    }
    if (options.firstFrameUrl || options.lastFrameUrl || (options.referenceImageUrls?.length ?? 0) > 0) {
      throw new KlingApiError('Motion Control does not accept frames or reference images')
    }
    return {
      path: `/motion-control/${modelId}`,
      body: {
        contents: [
          { type: 'prompt', text: finalPrompt },
          { type: 'image', url: options.motionImageUrl },
          { type: 'video', url: options.motionVideoUrl },
        ],
        // MC settings: character_orientation REQUIRED; audio enum is 'original'/'off' —
        // NOT 'native' (R18: the two vocabularies are not interchangeable); no multi_shot,
        // no duration, no aspect_ratio fields exist on this endpoint.
        settings: {
          character_orientation: options.characterOrientation,
          audio: options.generateAudio ? 'original' : 'off',
          resolution: options.resolution,
        },
        options: {
          ...(options.callbackUrl && { callback_url: options.callbackUrl }),
          ...(options.externalTaskId && { external_task_id: options.externalTaskId }),
        },
      },
    }
  }

  if (options.lastFrameUrl && !options.firstFrameUrl) {
    // Last-frame-only is unsupported everywhere on 3.x.
    throw new KlingApiError('Kling: last frame requires a first frame')
  }
  if (modelId === 'kling-3.0-turbo' && options.lastFrameUrl) {
    // Turbo's own docs: "First Frame + Last Frame and Last Frame-only are not supported yet."
    throw new KlingApiError('Kling 3.0 Turbo does not support first+last frame')
  }
  const referenceImages = options.referenceImageUrls ?? []
  if (referenceImages.length > 0 && modelId !== 'kling-3.0-omni') {
    throw new KlingApiError('Reference images are only supported on Kling 3.0 Omni')
  }
  if (referenceImages.length > 7) {
    // 7 is the no-reference-video, no-video-role-elements ceiling — the only combination
    // this integration submits (feature_video/base_video/element are deferred).
    throw new KlingApiError('Kling 3.0 Omni accepts at most 7 reference images')
  }

  // settings — shared skeleton across the endpoint shapes.
  // aspect_ratio only when no first frame: i2v has no such field (ratio derives from the
  // frame), and on t2v/omni it is only meaningful when nothing else pins geometry.
  //
  // Turbo's request schema (verified 2026-07-31) has NEITHER settings.audio NOR
  // settings.multi_shot — audio is always-on native at its single rate, and Turbo has no
  // multi-shot capability to disable. Sending unknown keys risks a 1201 "invalid
  // parameters", so both are omitted there. R17's multi_shot:false invariant applies to
  // the models that HAVE the switch (3.0 and Omni, where the API default is true).
  // This per-model wire difference lives here in the adapter by design — R12 bans model-ID
  // branching in route/form code, not in the provider client.
  const isTurbo = modelId === 'kling-3.0-turbo'
  const settings: Record<string, unknown> = {
    ...(isTurbo ? {} : { multi_shot: false, audio: options.generateAudio ? 'native' : 'off' }),
    resolution: options.resolution,
    duration: options.duration,
    // Defensive default: an undefined aspectRatio silently defaults to 16:9 on t2v but
    // 1201-fails Omni — never emit the key with an undefined value.
    ...(options.firstFrameUrl ? {} : { aspect_ratio: options.aspectRatio || '16:9' }),
  }

  const requestOptions: Record<string, unknown> = {
    ...(options.callbackUrl && { callback_url: options.callbackUrl }),
    ...(options.externalTaskId && { external_task_id: options.externalTaskId }),
  }

  if (modelId === 'kling-3.0-omni') {
    // Omni always speaks contents[] — prompt entry + optional frames + optional refer_images.
    const contents: Record<string, unknown>[] = [{ type: 'prompt', text: finalPrompt }]
    if (options.firstFrameUrl) contents.push({ type: 'first_frame', url: options.firstFrameUrl })
    if (options.lastFrameUrl) contents.push({ type: 'last_frame', url: options.lastFrameUrl })
    for (const url of referenceImages) contents.push({ type: 'refer_image', url })
    return {
      path: '/omni-video/kling-3.0-omni',
      body: { contents, settings, options: requestOptions },
    }
  }

  if (options.firstFrameUrl) {
    const contents: Record<string, unknown>[] = [
      { type: 'prompt', text: finalPrompt },
      { type: 'first_frame', url: options.firstFrameUrl },
    ]
    if (options.lastFrameUrl) contents.push({ type: 'last_frame', url: options.lastFrameUrl })
    return {
      path: `/image-to-video/${modelId}`,
      body: { contents, settings, options: requestOptions },
    }
  }

  // Text-to-video: top-level prompt string, NOT contents[].
  return {
    path: `/text-to-video/${modelId}`,
    body: { prompt: finalPrompt, settings, options: requestOptions },
  }
}

// ============================================================
// Submit
// ============================================================

function getApiKey(): string {
  const key = process.env.KLING_API_KEY
  if (!key) throw new Error('KLING_API_KEY not configured')
  return key
}

function isRetryableForSubmit(err: unknown): boolean {
  return err instanceof KlingApiError && classifyKlingFailure(err) === 'retryable'
}

/** Sleep for `ms` ± jitter (0.5x–1.5x) to spread thundering-herd retries. */
function sleepWithJitter(ms: number): Promise<void> {
  const jitter = ms * (0.5 + Math.random())
  return new Promise(resolve => setTimeout(resolve, jitter))
}

/**
 * Submit a Kling generation. Returns the provider task id.
 * Retries transient failures (429/5xx/1302/1303) with backoff; throws KlingApiError otherwise.
 * A resolved return means Kling ACCEPTED the task — not that it will run (see the async
 * over-limit invariant in the module header).
 */
export async function submitKlingJob(
  modelId: KlingModelId,
  prompt: string,
  options: KlingSubmitOptions,
  negativePrompt?: string | null
): Promise<string> {
  assertLiveVendorCallsAllowed('kling')
  const apiKey = getApiKey()
  const { path, body } = buildKlingRequest(modelId, prompt, await signKlingSubmitMedia(options), negativePrompt)
  const requestBody = JSON.stringify(body)

  let lastError: KlingApiError | null = null

  for (let attempt = 0; attempt <= SUBMIT_MAX_RETRIES; attempt++) {
    if (attempt > 0) {
      const delay = SUBMIT_BASE_DELAY_MS * Math.pow(2, attempt - 1)
      console.warn(`[kling] retry ${attempt}/${SUBMIT_MAX_RETRIES} after ${delay}ms base delay`)
      await sleepWithJitter(delay)
    }

    // A transport failure (AbortSignal.timeout → DOMException, DNS/socket → TypeError) is NOT
    // a KlingApiError, so left unwrapped it escapes this retry loop entirely and every caller's
    // classifyKlingFailure() reads it as `config` → fail + REFUND. That is the wrong call twice
    // over: it skips the backoff this loop exists for, and a timed-out POST may well have been
    // accepted by Kling — refunding it strands a task we are paying for with no row tracking it.
    // Convert transport failures into a retryable KlingApiError so backoff runs, and so an
    // exhausted submit re-queues with the charge held (the KTD2 invariant) instead of refunding.
    let res: Response
    try {
      res = await fetch(`${KLING_BASE}${path}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: requestBody,
        signal: AbortSignal.timeout(30_000),
      })
    } catch (err) {
      lastError = new KlingApiError(
        `Kling submit transport failure: ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`.slice(0, 200),
        { httpStatus: 503 }
      )
      if (!isRetryableForSubmit(lastError)) throw lastError
      continue
    }

    let payload: { code?: number; message?: string; data?: { id?: string } } | null = null
    try {
      payload = await res.json()
    } catch {
      payload = null
    }

    // Success requires BOTH transport ok and service code 0.
    if (res.ok && payload?.code === 0) {
      const taskId = payload.data?.id
      if (!taskId) throw new KlingApiError('Kling: code 0 but no task id in response')
      return taskId
    }

    lastError = new KlingApiError(
      `Kling submit failed: HTTP ${res.status} code ${payload?.code ?? '?'} ${String(payload?.message ?? '').slice(0, 200)}`,
      { httpStatus: res.status, serviceCode: payload?.code }
    )
    if (!isRetryableForSubmit(lastError)) throw lastError
  }

  throw lastError ?? new KlingApiError('Kling submit failed after retries')
}

// ============================================================
// Poll
// ============================================================

export interface KlingTaskState {
  status: 'pending' | 'processing' | 'succeeded' | 'failed'
  videoUrl?: string
  /** Provider-reported output duration in seconds — NOT the requested duration (a 5s request
   *  measured 5.041s live). Callers must not assume request == output. */
  durationSec?: number
  errorMessage?: string
  failureClass?: KlingFailureClass
  /** Raw billing entries for diagnostics/margin tracking. NEVER gates the user refund (R13). */
  billing?: Array<{ charge_type?: string; amount?: string; package_type?: string }>
}

interface KlingTaskPayload {
  id?: string
  status?: string
  message?: string
  outputs?: Array<{ type?: string; url?: string; duration?: string }>
  billing?: Array<{ charge_type?: string; amount?: string; package_type?: string }>
}

/** Map a Kling task payload (poll entry or new-shape callback) to our internal state. */
export function parseKlingTask(task: KlingTaskPayload): KlingTaskState {
  // An unrecognised or absent status must NOT mean `failed`. This parser feeds the poll leg,
  // which fails the row and refunds — so mapping "we don't know" onto "it failed" turns any
  // vocabulary Kling adds (or a truncated/partial payload) into a refusal for a generation
  // that may well be succeeding. Default to `processing` instead: the row stays in flight and
  // is bounded by the 30-minute stale reap, so the worst case is a delay, not a false failure.
  // `succeed` is accepted alongside `succeeded` for the same reason parseKlingCallback handles
  // both — Kling documents the two spellings, and treating the legacy one as unrecognised here
  // would have failed-and-refunded a SUCCESSFUL generation.
  const raw = task.status ?? ''
  const status: 'pending' | 'processing' | 'succeeded' | 'failed' =
    raw === 'submitted' ? 'pending'
    : raw === 'succeed' ? 'succeeded'
    : (['processing', 'succeeded', 'failed'].includes(raw) ? raw as 'processing' | 'succeeded' | 'failed' : 'processing')
  if (status === 'processing' && raw !== 'processing') {
    console.warn('[kling] unrecognised task status, holding row in processing:', JSON.stringify(raw).slice(0, 80))
  }

  const video = (task.outputs ?? []).find(o => o?.type === 'video' && typeof o.url === 'string')
  const durationSec = video?.duration !== undefined ? Number(video.duration) : undefined

  const state: KlingTaskState = {
    status,
    videoUrl: status === 'succeeded' ? video?.url : undefined,
    durationSec: Number.isFinite(durationSec) ? durationSec : undefined,
    billing: task.billing,
  }
  if (status === 'failed') {
    const message = task.message ? String(task.message).slice(0, 200) : 'Model generation failed'
    state.errorMessage = message
    state.failureClass = classifyKlingFailure({ message })
  }
  return state
}

/**
 * Reconcile a Kling row's upfront charge down to the observed output duration (ENG-205
 * Motion Control, Gemini Omni pattern). Kling bills BY OUTPUT and rounds to the nearest
 * whole second (measured: 5.041s billed as 5s), so the user-side charge mirrors that.
 * Returns refund 0 when the output matches or exceeds the billed duration, when the
 * observed duration is unknown, or when inputs are nonsensical — never a negative refund,
 * never more than was billed.
 */
export function computeKlingReconcileRefund(
  billedCredits: number,
  observedSeconds: number | undefined,
  creditCostForSeconds: (seconds: number) => number
): { refund: number; reconciledCost: number } {
  if (observedSeconds === undefined || !Number.isFinite(observedSeconds) || observedSeconds <= 0) {
    return { refund: 0, reconciledCost: billedCredits }
  }
  const billedSeconds = Math.max(1, Math.round(observedSeconds)) // Kling's nearest-second rounding, floor 1
  const reconciledCost = Math.min(creditCostForSeconds(billedSeconds), billedCredits)
  return { refund: Math.max(0, billedCredits - reconciledCost), reconciledCost }
}

export interface KlingCallback {
  taskId: string
  state: KlingTaskState
}

/**
 * Parse a Kling webhook callback body into our internal state (KTD4).
 *
 * Kling documents TWO mutually exclusive callback schemas that share no field names, and its
 * own docs contradict each other about which applies to 3.0 Omni (the Callback Protocol page
 * says the legacy shape covers "Kling 3.0 Omni and earlier", while its discriminator rule —
 * model version in the path = new standard — and every in-scope endpoint's Query Task example
 * say new). Both parse here; the one-character difference in the success value ('succeeded'
 * vs 'succeed') must never be the thing that drops a completion.
 *
 * Returns null for a body matching NEITHER shape — the receiver surfaces that loudly rather
 * than acking it, so a third undocumented shape shows up in logs instead of vanishing.
 */
export function parseKlingCallback(body: unknown): KlingCallback | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>

  // New shape: { id, status, message?, outputs[], billing[] }
  if (typeof b.id === 'string' && typeof b.status === 'string') {
    return { taskId: b.id, state: parseKlingTask(b as KlingTaskPayload) }
  }

  // Legacy shape: { task_id, task_status ('succeed'!), task_status_msg?, task_result.videos[] }
  if (typeof b.task_id === 'string' && typeof b.task_status === 'string') {
    const raw = b.task_status
    const status = raw === 'submitted' ? 'pending'
      : raw === 'processing' ? 'processing'
      : (raw === 'succeed' || raw === 'succeeded') ? 'succeeded'
      : raw === 'failed' ? 'failed'
      : null
    if (!status) return null

    const taskResult = (b.task_result && typeof b.task_result === 'object') ? b.task_result as Record<string, unknown> : undefined
    const videos = Array.isArray(taskResult?.videos) ? taskResult.videos as Array<{ url?: unknown; duration?: unknown }> : []
    const video = videos.find(v => typeof v?.url === 'string')
    const durationSec = video?.duration !== undefined ? Number(video.duration) : undefined

    const state: KlingTaskState = {
      status,
      videoUrl: status === 'succeeded' ? video?.url as string | undefined : undefined,
      durationSec: Number.isFinite(durationSec) ? durationSec : undefined,
    }
    if (status === 'failed') {
      const message = typeof b.task_status_msg === 'string' && b.task_status_msg
        ? b.task_status_msg.slice(0, 200)
        : 'Model generation failed'
      state.errorMessage = message
      state.failureClass = classifyKlingFailure({ message })
    }
    return { taskId: b.task_id, state }
  }

  return null
}

/**
 * Poll one or more tasks by provider task id. Returns a map keyed by task id — GET /tasks
 * supports comma-separated batch queries, so the cron can poll a page in one call.
 */
export async function pollKlingJobs(taskIds: string[]): Promise<Map<string, KlingTaskState>> {
  const apiKey = getApiKey()
  const result = new Map<string, KlingTaskState>()
  if (taskIds.length === 0) return result

  const query = encodeURIComponent(taskIds.join(','))
  const res = await fetch(`${KLING_BASE}/tasks?task_ids=${query}`, {
    headers: { 'Authorization': `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15_000),
  })

  let payload: { code?: number; message?: string; data?: KlingTaskPayload[] } | null = null
  try {
    payload = await res.json()
  } catch {
    payload = null
  }

  if (!res.ok || payload?.code !== 0 || !Array.isArray(payload.data)) {
    throw new KlingApiError(
      `Kling poll failed: HTTP ${res.status} code ${payload?.code ?? '?'} ${String(payload?.message ?? '').slice(0, 200)}`,
      { httpStatus: res.status, serviceCode: payload?.code }
    )
  }

  for (const task of payload.data) {
    if (typeof task.id === 'string') {
      result.set(task.id, parseKlingTask(task))
    }
  }
  return result
}

/** Single-task convenience wrapper matching the pollSeedanceJob call shape. */
export async function pollKlingJob(taskId: string): Promise<KlingTaskState> {
  const states = await pollKlingJobs([taskId])
  const state = states.get(taskId)
  if (!state) {
    // Kling returned code 0 but no entry for this id — treat as still-processing rather than
    // failing a row over a possibly-eventual-consistency read; the reconcile poll re-asks.
    return { status: 'processing' }
  }
  return state
}
