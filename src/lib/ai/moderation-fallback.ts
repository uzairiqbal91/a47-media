/**
 * Video moderation auto-fallback: Seedance 2.0 real-person block → HappyHorse → Gemini Omni.
 *
 * Seedance moderates photoreal real-person keyframes (`InputImageSensitiveContentDetected`). When a
 * scene submit fails that way, the shared drainer used to mark it `failed` + refund, which strands the
 * parent video/reel/episode (it can't stitch with a missing scene). Instead, `attemptModerationFallback`
 * re-routes the SAME `ai_video_generations` row to the next model in the chain and sets it back to
 * `pending`, so the drainer resubmits it — one helper, wired into every submit-failure path, so all
 * video surfaces (agent video, Story Studio, reels) are covered.
 *
 * HappyHorse (DashScope) does NOT moderate faces — it is the reliable fix. Gemini Omni is a stage-2
 * backstop for the rare case HappyHorse also fails; it has no drainer leg (it is synchronous), so
 * `submit-google-fallback` renders those rows.
 *
 * Credit: the original row's stored `credit_cost` is the user's fallback cap. A re-route keeps that
 * charge — no silent recompute, top-up, partial refund, or double-charge — even when model pricing
 * differs. This explicit invariant keeps an automatic moderation fallback from changing the receipt.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { routeShot, isFaceBlockError, type StoryRenderModel } from '@/lib/story-studio/model-routing'
import { carriedPortraitRelease } from '@/lib/ai/byteplus-library'

export interface FallbackRow {
  id: string
  publisher_id: string
  media_request_id?: string | null
  model: string
  provider: string
  options: Record<string, unknown> | null
  credit_cost: number
  fallback_stage?: number | null
  /** BytePlus account that holds the row's virtual portraits, if any. */
  account_index?: number | null
}

/** The re-route chain by stage: 0 original → [1] HappyHorse → [2] Gemini Omni → exhausted. */
const CHAIN: ReadonlyArray<{ model: string; provider: 'dashscope' | 'google' }> = [
  { model: 'happyhorse-1.1-r2v', provider: 'dashscope' }, // stage 0 → 1
  { model: 'gemini-omni-flash', provider: 'google' }, // stage 1 → 2
]

/** The Gemini Omni fallback model id (its rows carry a keyframe in options for the google submit leg). */
export const OMNI_FALLBACK_MODEL = 'gemini-omni-flash'

export interface ReconstructedInput {
  keyframeUrl: string
  referenceUrls: string[]
  durationSec: number
  aspectRatio: string
  generateAudio: boolean
}

/**
 * Recover the keyframe + refs + params from a stored provider `options` blob. Seedance stores them
 * under `references` ([{url, role, type}]); DashScope under `media` ([{url, type}]). The keyframe is
 * the `first_frame` (i2v) or the first `reference_image` (r2v); extra `reference_image`s are refs.
 */
export function reconstructRouteInput(options: Record<string, unknown> | null): ReconstructedInput | null {
  if (!options) return null
  const raw: Array<{ url?: string; role?: string }> = Array.isArray(options.references)
    ? (options.references as Array<{ url?: string; role?: string }>)
    : Array.isArray(options.media)
      ? (options.media as Array<{ url?: string; type?: string }>).map((m) => ({ url: m.url, role: m.type }))
      : []

  const firstFrame = raw.find((r) => r.role === 'first_frame')?.url
  const referenceImages = raw
    .filter((r) => r.role === 'reference_image')
    .map((r) => r.url)
    .filter((u): u is string => Boolean(u))
  const keyframeUrl = firstFrame ?? referenceImages[0]
  if (!keyframeUrl) return null

  const referenceUrls = firstFrame ? referenceImages : referenceImages.slice(1)
  const durationSec = typeof options.duration === 'number' ? options.duration : 5
  const aspectRatio = typeof options.ratio === 'string' ? options.ratio : '9:16'
  const generateAudio = options.generate_audio !== false
  return { keyframeUrl, referenceUrls, durationSec, aspectRatio, generateAudio }
}

/** The next chain entry for a stage, or null when exhausted. Stage N indexes CHAIN[N]. */
export function nextFallback(stage: number): { model: string; provider: 'dashscope' | 'google'; nextStage: number } | null {
  const entry = CHAIN[stage]
  return entry ? { model: entry.model, provider: entry.provider, nextStage: stage + 1 } : null
}

/**
 * Re-route a face-blocked (or already-in-fallback) row to the next model, keeping its charge.
 * Returns true when it re-routed (caller must NOT fail/refund) — the row is now `pending` for the
 * drainer / google submit leg. Returns false to fall through to the normal fail+refund.
 *
 * The chain only STARTS (stage 0) on a genuine face-block; a row already in the fallback (stage ≥ 1)
 * escalates on ANY failure ("if HappyHorse also fails, try Omni").
 */
export async function attemptModerationFallback(
  client: SupabaseClient,
  row: FallbackRow,
  message: string,
): Promise<boolean> {
  const stage = row.fallback_stage ?? 0
  if (stage === 0 && !isFaceBlockError(message)) return false

  // Auto's saved model is the approved model. Only a confirmed Manual/legacy receipt may switch it.
  if (row.media_request_id != null) {
    let allowsFallback = false
    try {
      const { data, error } = await client
        .from('media_generation_requests')
        .select('settings')
        .eq('id', row.media_request_id)
        .eq('publisher_id', row.publisher_id)
        .maybeSingle()
      const settings: unknown = data?.settings
      allowsFallback = !error && settings !== null && typeof settings === 'object' && !Array.isArray(settings)
        && (!('routingMode' in settings) || settings.routingMode === 'manual')
    } catch {
      // A failed policy read cannot authorize a provider switch.
    }
    if (!allowsFallback) {
      console.warn('[moderation-fallback] Receipt policy does not authorize provider fallback')
      return false
    }
  }

  const next = nextFallback(stage)
  if (!next) return false // chain exhausted → caller fails + refunds

  const input = reconstructRouteInput(row.options)
  if (!input) return false // can't rebuild the route → fail normally

  let newModel: string
  let newProvider: string
  let newOptions: Record<string, unknown>

  if (next.provider === 'dashscope') {
    // Reuse the canonical router (keyframe → reference_image media, ratio required, no seam on HH).
    const route = routeShot(
      { ...input, hasCharacterReference: input.referenceUrls.length > 0, visualStyle: 'cinematic' },
      next.model as StoryRenderModel,
    )
    newModel = route.model
    newProvider = route.provider
    newOptions = route.options
  } else {
    // Gemini Omni: rendered by the synchronous google submit leg (the drainer skips google). Carry the
    // keyframe + params it needs.
    newModel = OMNI_FALLBACK_MODEL
    newProvider = 'google'
    newOptions = {
      keyframeUrl: input.keyframeUrl,
      ratio: input.aspectRatio,
      duration: input.durationSec,
      resolution: '720p',
    }
  }

  // CAS on a non-terminal status so a late completion/refund can't be clobbered. Keep credit_cost.
  const { data: claimed } = await client
    .from('ai_video_generations')
    .update({
      status: 'pending',
      external_task_id: null,
      account_index: null,
      // Clear the previous attempt's clock so the stale-cleanup measures the NEW provider attempt from
      // its claim, not from time already spent on Seedance (drain stamps a fresh value on claim).
      processing_started_at: null,
      model: newModel,
      provider: newProvider,
      // ENG-1688: keep the portraits this row still holds, so the release sweep frees them.
      options: { ...newOptions, ...carriedPortraitRelease(row.options, row.account_index) },
      fallback_stage: next.nextStage,
      error_message: `moderation fallback → ${newModel} (stage ${next.nextStage})`,
    })
    .eq('id', row.id)
    .in('status', ['pending', 'processing', 'downloading'])
    .select('id')
    .maybeSingle()

  return Boolean(claimed)
}
