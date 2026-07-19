/**
 * B-roll generation for the UGC Reel Generator (U7).
 *
 * For each `kind:'broll'` segment in a derived `ReelSpec`, this:
 *   1. builds a keyframe prompt from the planned shot (prompt + shot vocabulary +
 *      the `BROLL_STYLE_DIRECTIVE` art-direction lock, so every cutaway is coherent),
 *   2. generates a GPT Image 2 keyframe (9:16) via the EXISTING Story Studio image
 *      path (`generateStoryImage` → `ai_image_generations` row + Supabase URL),
 *   3. feeds that keyframe as the first frame of a short clip routed through the
 *      EXISTING video path (`routeShot` → `ai_video_generations` row → the same
 *      provider clients the queue uses), and
 *   4. collects the resulting `ai_video_generations` ids.
 *
 * REUSE, not reimplementation — the providers and credit RPCs are the ones AI
 * Videos / Story Studio already use:
 *   - keyframe:            `@/lib/story-studio/generate-image` `generateStoryImage`
 *   - clip routing:        `@/lib/story-studio/model-routing` `routeShot`
 *   - BytePlus submit:     `@/lib/ai/ai-video-providers` `submitSeedance2Job`
 *   - DashScope submit:    `@/lib/ai/dashscope-video-provider` `submitWanJob`
 *   - refund a failed clip:`@/lib/credits/refund-video-credits` `refundVideoCredits`
 *
 * Guardrails carried from the Story Studio / AI-infra lessons:
 *   - `ratio:'9:16'` is threaded on every submit (DashScope defaults to 16:9).
 *   - GPT Image 2 uses `image_config:{aspect_ratio:'9:16', image_size:'2K'}` — handled
 *     inside `generateStoryImage`/`generateGptImage2` (pixel size is ignored).
 *   - Only TRANSIENT provider errors (InvalidParameter/InternalError/throttle) auto-retry;
 *     moderation (DataInspectionFailed/InputImageSensitiveContentDetected) and copyright
 *     (IPInfringementSuspect) refund + stop — never retried, never auto-fallback.
 *   - Face-bearing b-roll routes to HappyHorse (Seedance moderates photoreal faces),
 *     everything else to Seedance 2.0 — via named model keys whose provider dispatch
 *     comes from `AI_VIDEO_MODELS` config, not hardcoded provider strings.
 *   - Partial failure never fails the batch: a clip that fails after retries refunds its
 *     own credits and records a warning; `ugc_ad` drops that b-roll span (reverts to
 *     A-roll), `faceless` holds the previous frame. Returns the surviving ids + warnings.
 *
 * Plan: docs/plans/2026-07-02-001-feat-ugc-reel-generator-plan.md (U7).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { generateStoryImage } from '@/lib/story-studio/generate-image'
import { routeShot, isCopyrightError, type ShotRoute, type StoryRenderModel } from '@/lib/story-studio/model-routing'
import { submitSeedance2Job, type Seedance2Options } from '@/lib/ai/ai-video-providers'
import { buildWanInput, buildWanOptions, submitWanJob, type WanModel } from '@/lib/ai/dashscope-video-provider'
import { AI_VIDEO_MODELS, type ModelId } from '@/lib/ai/ai-video-models'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { attemptModerationFallback } from '@/lib/ai/moderation-fallback'
import type { GptImage2Size } from '@/lib/ai/ai-image-models'
import type { ShotType } from '@/lib/ai/shot-vocabulary'
import {
  BROLL_STYLE_DIRECTIVE,
  type BrollShot,
  type ReelSegment,
  type ReelSpec,
} from '@/lib/ai/reel/reel-models'

// ------------------------------------------------------------
// Constants
// ------------------------------------------------------------

/** `ai_video_generations.source` discriminator so reel b-roll stays out of the AI Videos history. */
const REEL_BROLL_SOURCE = 'ugc-reel'

/** Provider clip-length bounds (Seedance 4–15s, HappyHorse 2–15s → intersect at 4–15s). */
const MIN_CLIP_SEC = 4
const MAX_CLIP_SEC = 15

/** Transient provider errors are retried this many extra times (2 retries → 3 attempts total). */
const MAX_TRANSIENT_RETRIES = 2

/** Max b-roll clips generated at once. Bounded so parallel GPT Image 2 keyframe calls stay under
 *  the per-user image-gen concurrency limit (~4) while still cutting wall-clock ~3× vs sequential. */
const BROLL_CONCURRENCY = 3

/**
 * Face-bearing → HappyHorse; everything else → Seedance 2.0. These are model KEYS in
 * `AI_VIDEO_MODELS`; the provider (dashscope vs byteplus) is resolved from that config by
 * `routeShot` + the submit dispatcher — no hardcoded provider branching on a model string.
 */
const REEL_BROLL_MODELS = {
  faceBearing: 'happyhorse-1.0-r2v',
  default: 'seedance-2-0',
} as const satisfies Record<'faceBearing' | 'default', StoryRenderModel>

/** Shot types that inherently frame a person (photoreal faces → Seedance moderates them). */
const FACE_BEARING_SHOT_TYPES: readonly ShotType[] = ['cameo', 'two-shot', 'reaction']

/** Prompt cues that imply a human subject even when the shot type is neutral. */
const FACE_PROMPT_PATTERN =
  /\b(face|person|people|man|woman|men|women|human|presenter|host|customer|founder|team|portrait|selfie|talking)\b/i

// ------------------------------------------------------------
// Public API
// ------------------------------------------------------------

export interface GenerateReelBrollInput {
  reelSpec: ReelSpec
  publisherId: string
  /** Project orientation applied to keyframe + clip. Defaults 9:16 (vertical reel). */
  aspectRatio?: GptImage2Size
  /**
   * Optional real product image (public URL). When set, every b-roll clip animates THIS
   * image (i2v from it, shot prompt as motion) instead of AI-generating a text keyframe —
   * no image credit is charged. When absent, the GPT Image 2 keyframe path is used.
   */
  productImageUrl?: string
  /** Service-role client (RLS bypass) — every peer generation fn takes one. */
  serviceClient: SupabaseClient
}

export interface GenerateReelBrollResult {
  /**
   * One slot per b-roll SEGMENT, in segment order — the `ai_video_generations` id, or `null` for
   * a segment whose clip failed to SUBMIT (moderation/copyright/keyframe error). Position is a
   * load-bearing invariant: `resolveReelStatus`, `applyBrollFallback`, the handover builder, and
   * `rerender-broll` all address the i-th b-roll segment by array index. A submit failure MUST
   * occupy its slot with `null` rather than being compacted out — compacting shifts every later
   * clip onto the wrong segment (b-roll under the wrong VO) and makes the fallback drop the wrong
   * span. Null elements are valid in the `UUID[] NOT NULL` column (NOT NULL binds the array, not
   * its elements); readers filter nulls before `.in('id', …)`.
   */
  brollGenerationIds: (string | null)[]
  /** One human-readable line per b-roll segment that failed and fell back. */
  warnings: string[]
}

/**
 * Generate every b-roll clip for a reel. Never throws on a per-clip failure — a failed
 * clip refunds its own credits, records a warning, and the batch proceeds.
 */
export async function generateReelBroll(input: GenerateReelBrollInput): Promise<GenerateReelBrollResult> {
  const { reelSpec, publisherId, aspectRatio = '9:16', productImageUrl, serviceClient } = input

  const brollSegments = reelSpec.segments.filter(
    (seg): seg is ReelSegment & { brollShot: BrollShot } => seg.kind === 'broll' && !!seg.brollShot,
  )

  // Generate clips CONCURRENTLY (bounded) — each clip's keyframe is a ~120s GPT Image 2 call,
  // so a sequential loop made a 7-segment no-product-image reel take ~15 min. A small pool cuts
  // that to ~(segments / BROLL_CONCURRENCY) × keyframe-time while staying under the per-user
  // image-gen concurrency limit. Results are collected BY INDEX so the successful ids stay in
  // b-roll-segment order (the status resolver maps index ↔ i-th b-roll segment).
  type ClipResult = { ok: true; id: string } | { ok: false; warning: string }
  const results = new Array<ClipResult>(brollSegments.length)
  let cursor = 0
  const worker = async (): Promise<void> => {
    while (true) {
      const index = cursor++
      if (index >= brollSegments.length) return
      const segment = brollSegments[index]
      const label = `${segment.vinRole} b-roll @ ${segment.startSec.toFixed(1)}–${segment.endSec.toFixed(1)}s`
      try {
        const id = await generateOneClip({ segment, publisherId, aspectRatio, productImageUrl, serviceClient, index })
        results[index] = { ok: true, id }
      } catch (err) {
        results[index] = { ok: false, warning: `${label}: ${describeFailure(reelSpec, err)}` }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(BROLL_CONCURRENCY, brollSegments.length) }, worker))

  // Keep ONE slot per b-roll segment, in order: a submit failure records `null` (not a compacted
  // drop) so downstream index↔segment mapping stays exact. `results[i]` is always set (every
  // index is assigned in the worker), but guard defensively.
  const brollGenerationIds: (string | null)[] = []
  const warnings: string[] = []
  for (const r of results) {
    if (r?.ok) {
      brollGenerationIds.push(r.id)
    } else {
      brollGenerationIds.push(null)
      if (r) warnings.push(r.warning)
    }
  }

  return { brollGenerationIds, warnings }
}

export interface RegenerateReelBrollClipInput {
  reelSpec: ReelSpec
  /** 0-based index among the reel's b-roll segments (matches the preview slot order). */
  brollSegmentIndex: number
  publisherId: string
  aspectRatio?: GptImage2Size
  productImageUrl?: string
  serviceClient: SupabaseClient
}

/**
 * Re-generate ONE b-roll clip by its position among the reel's b-roll segments — used by the
 * per-clip "Re-render" action when a clip failed (e.g. Seedance face rejection → held frame).
 * Reuses the same credit-safe per-clip path (`generateOneClip`: charge on submit, refund on
 * failure). Returns the NEW clip id; throws (classified) on failure. The caller swaps this id
 * into `broll_generation_ids[brollSegmentIndex]`.
 */
export async function regenerateReelBrollClip(input: RegenerateReelBrollClipInput): Promise<string> {
  const { reelSpec, brollSegmentIndex, publisherId, aspectRatio = '9:16', productImageUrl, serviceClient } = input
  const brollSegments = reelSpec.segments.filter(
    (seg): seg is ReelSegment & { brollShot: BrollShot } => seg.kind === 'broll' && !!seg.brollShot,
  )
  const segment = brollSegments[brollSegmentIndex]
  if (!segment) throw new Error(`No b-roll segment at index ${brollSegmentIndex}`)
  try {
    return await generateOneClip({ segment, publisherId, aspectRatio, productImageUrl, serviceClient, index: brollSegmentIndex })
  } catch (err) {
    // The clip row was created + marked failed before the throw — return its id so the caller
    // still swaps it in (the resolver reports it failed → the user can re-render again). Only a
    // pre-row failure (e.g. keyframe gen) has no id to swap → rethrow.
    const failedClipId = (err as { clipId?: string })?.clipId
    if (failedClipId) return failedClipId
    throw err
  }
}

// ------------------------------------------------------------
// Per-clip pipeline
// ------------------------------------------------------------

interface GenerateOneClipInput {
  segment: ReelSegment & { brollShot: BrollShot }
  publisherId: string
  aspectRatio: GptImage2Size
  /** When set, animate this real product image instead of generating a text keyframe. */
  productImageUrl?: string
  serviceClient: SupabaseClient
  index: number
}

/** Keyframe → clip for one b-roll segment. Throws (classified) on terminal failure. */
async function generateOneClip(input: GenerateOneClipInput): Promise<string> {
  const { segment, publisherId, aspectRatio, productImageUrl, serviceClient, index } = input
  const shot = segment.brollShot

  // 1. First frame. With a real product image, animate IT directly (no keyframe gen, no
  //    image credit, and no GPT-Image 429 exposure). Otherwise generate a GPT Image 2
  //    keyframe (deducts + refunds its own image credit) — a keyframe failure only costs
  //    the keyframe. The provider prompt drives motion, so it carries the shot vocabulary
  //    in the product path (where there is no keyframe prompt to carry it).
  let keyframeUrl: string
  let clipPrompt: string
  if (productImageUrl) {
    keyframeUrl = productImageUrl
    clipPrompt = buildProductMotionPrompt(shot)
  } else {
    const keyframe = await generateStoryImage({
      userId: publisherId,
      prompt: buildKeyframePrompt(shot),
      description: `UGC reel b-roll keyframe ${index + 1}`,
      aspectRatio,
      supabase: serviceClient,
      serviceClient,
    })
    keyframeUrl = keyframe.imageUrl
    clipPrompt = shot.prompt
  }

  // 2. Route the clip. Face-bearing → HappyHorse (r2v), else Seedance 2.0 (i2v from the
  //    first frame). Duration = the segment length clamped to provider bounds. ratio threaded.
  //    generateAudio:false — b-roll is a SILENT cutaway under the voiceover (the reel's audio is
  //    VO + ducked music), so generated clip audio is discarded anyway; requesting it also
  //    exposes the clip to the provider's audio moderation (a needless extra failure gate).
  const durationSec = clampDuration(segment.endSec - segment.startSec)
  const model: StoryRenderModel = isFaceBearing(shot) ? REEL_BROLL_MODELS.faceBearing : REEL_BROLL_MODELS.default
  const route = routeShot(
    { durationSec, keyframeUrl, referenceUrls: [], generateAudio: false, aspectRatio },
    model,
  )

  // 3. Pending row → charge (dedupe on the row id) → submit to the provider.
  const clipId = await submitClipRow({ serviceClient, publisherId, route, prompt: clipPrompt })
  return clipId
}

export interface SubmitClipRowInput {
  serviceClient: SupabaseClient
  publisherId: string
  route: ShotRoute
  prompt: string
}

/**
 * Insert the pending `ai_video_generations` row, charge credits (idempotent on the row id),
 * submit to the provider with transient-only retry, and stamp the task id. On a terminal
 * provider failure the credits are refunded and the row is marked failed before rethrowing.
 * Exported so the paper-explainer clip path (U7) reuses the same credit-safe submission.
 */
export async function submitClipRow(input: SubmitClipRowInput): Promise<string> {
  const { serviceClient, publisherId, route, prompt } = input

  const { data: row, error: insertError } = await serviceClient
    .from('ai_video_generations')
    .insert({
      publisher_id: publisherId,
      prompt,
      model: route.model,
      provider: route.provider,
      options: route.options,
      status: 'pending',
      credit_cost: route.creditCost,
      source: REEL_BROLL_SOURCE,
    })
    .select('id')
    .single()
  if (insertError || !row) throw new Error(`Failed to create b-roll clip row: ${insertError?.message ?? 'no row'}`)
  const clipId = row.id as string

  // Charge upfront, deduped on the row id (matches the Avatar Studio pattern:
  // p_related_id stays NULL — it FKs runs(id); p_dedupe_id carries the gen-row id).
  const { error: deductError } = await serviceClient.rpc('deduct_credits', {
    p_publisher_id: publisherId,
    p_amount: route.creditCost,
    p_description: `UGC reel b-roll clip (${route.options.duration ?? ''}s)`,
    p_related_id: null,
    p_dedupe_id: clipId,
  })
  if (deductError) {
    await serviceClient
      .from('ai_video_generations')
      .update({ status: 'cancelled', error_message: deductError.message?.slice(0, 200) ?? 'charge failed' })
      .eq('id', clipId)
    throw new Error(`b-roll clip charge failed: ${deductError.message ?? 'unknown'}`)
  }

  try {
    const taskId = await submitWithRetry(route, prompt)
    await serviceClient
      .from('ai_video_generations')
      .update({ status: 'processing', external_task_id: taskId })
      .eq('id', clipId)
    return clipId
  } catch (err) {
    // Terminal provider failure (moderation / copyright / non-transient / retries exhausted):
    // refund this clip's credits (idempotent via p_video_gen_id) and mark it failed, then rethrow.
    const message = err instanceof Error ? err.message : String(err)
    // Seedance real-person block → re-route this clip to the next model (HappyHorse) instead of
    // failing; the drainer resubmits the now-`pending` row (charge kept). Return the clip id so the
    // reel keeps the same slot — it renders on the fallback model.
    const rerouted = await attemptModerationFallback(
      serviceClient,
      { id: clipId, model: route.model, provider: route.provider, options: route.options, credit_cost: route.creditCost, fallback_stage: 0 },
      message,
    )
    if (rerouted) return clipId
    await refundVideoCredits(serviceClient, clipId, publisherId, route.creditCost, 'b-roll clip submit failed')
    await serviceClient
      .from('ai_video_generations')
      .update({ status: 'failed', error_message: message.slice(0, 200) })
      .eq('id', clipId)
    // Surface the created (now-failed) clip id on the error so the re-render path can still swap
    // it in — otherwise a failed re-render leaves no trace and the UI slot hangs on "re-rendering…".
    if (err instanceof Error) (err as Error & { clipId?: string }).clipId = clipId
    throw err
  }
}

// ------------------------------------------------------------
// Provider submit + retry classification
// ------------------------------------------------------------

/** Dispatch to the real provider client the queue uses, chosen by the routed provider. */
async function submitToProvider(route: ShotRoute, prompt: string): Promise<string> {
  if (route.provider === 'byteplus') {
    const modelConfig = AI_VIDEO_MODELS[route.model as ModelId]
    if (!modelConfig) throw new Error(`Unknown BytePlus model: ${route.model}`)
    return submitSeedance2Job(modelConfig.modelId, prompt, route.options as unknown as Seedance2Options)
  }
  // dashscope (HappyHorse r2v) — reuse the shared Wan input/options builders.
  const model = route.model as WanModel
  const wanInput = buildWanInput(model, prompt, undefined, route.options)
  const wanOptions = buildWanOptions(route.options)
  return submitWanJob(model, wanInput, wanOptions)
}

type ProviderErrorClass = 'transient' | 'moderation' | 'copyright' | 'other'

const MODERATION_PATTERN = /DataInspectionFailed|InputImageSensitiveContentDetected|moderation|flagged|sensitive content/i
const TRANSIENT_PATTERN = /InvalidParameter|InternalError|Throttling|rate limit|timeout|timed out|\b(?:429|500|502|503|504)\b/i

function classifyProviderError(message: string): ProviderErrorClass {
  // Copyright first — reuse Story Studio's detector so both features agree.
  if (isCopyrightError(message)) return 'copyright'
  if (MODERATION_PATTERN.test(message)) return 'moderation'
  if (TRANSIENT_PATTERN.test(message)) return 'transient'
  return 'other'
}

/** Submit, retrying ONLY transient failures. Moderation/copyright/other stop immediately. */
async function submitWithRetry(route: ShotRoute, prompt: string): Promise<string> {
  let attempt = 0
  for (;;) {
    try {
      return await submitToProvider(route, prompt)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (classifyProviderError(message) === 'transient' && attempt < MAX_TRANSIENT_RETRIES) {
        attempt++
        continue
      }
      throw err
    }
  }
}

// ------------------------------------------------------------
// Helpers
// ------------------------------------------------------------

/** Keyframe prompt = shot description + explicit shot vocabulary + the b-roll style lock. */
function buildKeyframePrompt(shot: BrollShot): string {
  return [
    shot.prompt,
    `Shot size: ${shot.shotSize}. Camera angle: ${shot.angle}. Shot type: ${shot.shotType}. Movement: ${shot.movement}.`,
    BROLL_STYLE_DIRECTIVE,
  ].join(' ')
}

/**
 * Motion prompt for the product-image path (i2v): the first frame IS the real product, so
 * the prompt describes how to ANIMATE it, carrying the shot vocabulary the keyframe prompt
 * would normally hold. It pins the product's identity so the model adds motion without
 * replacing or distorting it (product on a surface, hands using it, slow push-in).
 */
function buildProductMotionPrompt(shot: BrollShot): string {
  return [
    shot.prompt,
    `Animate the product already in frame: ${shot.movement} movement, ${shot.shotType} shot, ` +
      `${shot.shotSize} framing, ${shot.angle} angle.`,
    'Keep the real product identical to the first frame — do not replace, restyle, or distort it. ' +
      'Add natural, subtle motion only (the product resting on a surface, hands using it, a slow push-in).',
  ].join(' ')
}

function isFaceBearing(shot: BrollShot): boolean {
  if (FACE_BEARING_SHOT_TYPES.includes(shot.shotType)) return true
  return FACE_PROMPT_PATTERN.test(shot.prompt)
}

function clampDuration(seconds: number): number {
  return Math.min(MAX_CLIP_SEC, Math.max(MIN_CLIP_SEC, Math.round(seconds)))
}

/** Format-specific fallback wording appended to a failed clip's warning. */
function describeFailure(reelSpec: ReelSpec, err: unknown): string {
  const reason = err instanceof Error ? err.message : String(err)
  const fallback =
    reelSpec.reelFormat === 'ugc_ad'
      ? 'reverted this span to presenter A-roll'
      : 'holding the previous b-roll frame'
  return `${reason} — ${fallback} (credits refunded)`
}
