/**
 * Submit ONE agent-native Seedance scene (the no-presenter "quick clip" route of `generate_video`).
 *
 * Reuses the proven AI-video machinery end-to-end: `routeShot` picks the model + options (a plain
 * text→video Seedance clip — no keyframe/references), a pending `ai_video_generations` row is the
 * charge-once claim, credits are deducted UPFRONT (refund-on-failure via the drain), and
 * `drainPendingJobs` hands the row to the existing submit/poll/reupload pipeline. The result is
 * bridged into the workspace feed via {@link linkGenerationToWorkspace} and stamped with
 * `client_workspace_id` so it is workspace-attributable.
 *
 * Per-user submits are serialized with the row-lease advisory lock (the same slot-budget guard
 * Story Studio uses), so a double-click can't race two charges.
 *
 * NARRATION BOUNDARY (Phase 1a): the clip is self-contained (Seedance `generate_audio` on for ambient
 * audio). Spoken brand-voice narration for a SCENE requires muxing a TTS track onto the silent clip —
 * that is an ffmpeg step Vercel cannot do, so it belongs to the server-side stitch (U7). The genuinely
 * no-stitch NARRATED deliverable in Phase 1a is the avatar (HeyGen speaks the script natively).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { withAdvisoryLock, hashLockKey } from '@/lib/api/advisory-lock'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { formatUsageDollars } from '@/lib/usage/prices'
import { autoModel } from '@/lib/story-studio/model-routing'
import { calculateVideoCreditCost, AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'
import type { StoryAspectRatio, VisualStyle } from '@/types/story-studio'
import { linkGenerationToWorkspace } from '@/lib/agent/media-bridge'
import type { Source } from '@/lib/content/sources'
import type { ContentClass } from '@/lib/content/content-class'
import { SINGLE_CLIP_MAX_SECONDS } from './route-video'
import { AGENT_VIDEO_SOURCE } from './agent-video-source'

/** Origin marker on `ai_video_generations.source` (free-text; history queries filter on it). */
export { AGENT_VIDEO_SOURCE }

const MIN_SCENE_SECONDS = 3
// Duration clamp shares the router's single-clip ceiling (one source of truth for "10s").
const MAX_SCENE_SECONDS = SINGLE_CLIP_MAX_SECONDS
const DEFAULT_SCENE_SECONDS = 5

// Per-user hourly ceiling on agent single-scene spend — a runaway-loop backstop on top of the
// per-user advisory lock (which only serializes concurrency, it caps nothing). Mirrors the avatar
// path's hourly guard; credits remain the primary limiter.
const MAX_AGENT_SCENES_PER_HOUR = 30

export interface SubmitSingleSceneInput {
  serviceClient: SupabaseClient
  workspaceId: string
  /** The human actor (`agent_tasks.triggered_by`) — the run/generation is attributed to them. */
  actorUserId: string
  /** What the clip is about (becomes the Seedance render prompt). */
  prompt: string
  aspectRatio: StoryAspectRatio
  visualStyle: VisualStyle | null
  durationSec?: number
  conversationId?: string | null
  /** Research provenance (#provenance): sources from the backing article, when generated from research. */
  sources?: Source[]
  researchDerived?: boolean
  /** Internal content class (U5 / R18) — forwarded to the media bridge onto the content_outputs row. */
  contentClass?: ContentClass | null
  /** ENG-404 U3 (R3) — the resolved language for this piece; recorded on the feed row. */
  language?: string | null
}

export interface SubmitSingleSceneResult {
  status: 202 | 400 | 402 | 429 | 500
  body: Record<string, unknown>
}

export async function submitSingleScene(input: SubmitSingleSceneInput): Promise<SubmitSingleSceneResult> {
  const { serviceClient, workspaceId, actorUserId, prompt, aspectRatio, visualStyle, conversationId, sources, researchDerived, contentClass, language } = input

  const cleanPrompt = prompt?.trim() ?? ''
  if (!cleanPrompt) return { status: 400, body: { error: 'A prompt is required to generate a scene.' } }

  const durationSec = Math.min(
    Math.max(Math.round(input.durationSec ?? DEFAULT_SCENE_SECONDS), MIN_SCENE_SECONDS),
    MAX_SCENE_SECONDS,
  )

  // A no-reference text→video clip. `routeShot` is keyframe-centric (it always builds a first_frame
  // from the keyframe URL), so for keyframe-less T2V we reuse its MODEL-selection logic (`autoModel`)
  // + the model-aware credit cost, and build the Seedance content directly with EMPTY references
  // (which `submitSeedance2Job` renders as pure text→video). Face-less shots always resolve to
  // Seedance 2.0 (BytePlus). Preferred-model + keyframe conditioning are a multi-scene concern (U6).
  const model = autoModel({ hasCharacterReference: false, visualStyle })
  const route = {
    model,
    // Derive the provider from the model registry rather than hardcoding 'byteplus': the drain
    // dispatches purely on the `provider` column, so a future autoModel change that returns a
    // non-BytePlus model must not silently mismatch the provider. (Face-less T2V is Seedance/BytePlus
    // today; preferredModel/qualityTier are avatar/multi-scene concerns — see VideoConfigSection.)
    provider: AI_VIDEO_MODELS[model].provider,
    creditCost: calculateVideoCreditCost(model, durationSec, '720p'),
    options: {
      ratio: aspectRatio,
      duration: durationSec,
      resolution: '720p',
      generate_audio: true,
      watermark: false,
      references: [] as unknown[],
    },
  }

  const locked = await withAdvisoryLock(serviceClient, hashLockKey(`agent-single-scene:${actorUserId}`), async () => {
    // Per-user hourly cap, counted INSIDE the lock to close the TOCTOU (concurrent submits can't all
    // read a below-limit count and proceed). Scoped to agent scenes via `source`, so it never throttles
    // the operator's dashboard AI-Videos. Bounds a runaway agent loop's paid spend.
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    const { count: recentCount } = await serviceClient
      .from('ai_video_generations')
      .select('id', { count: 'exact', head: true })
      .eq('publisher_id', actorUserId)
      .eq('source', AGENT_VIDEO_SOURCE)
      .gte('created_at', oneHourAgo)
    if ((recentCount ?? 0) >= MAX_AGENT_SCENES_PER_HOUR) {
      return {
        status: 429 as const,
        body: { error: `Hourly limit reached (${MAX_AGENT_SCENES_PER_HOUR} agent videos/hour) — try again later.` },
      }
    }

    // DEDUCT-FIRST (#383 — close the free-render window). Pre-generate the gen-row id and CHARGE
    // before the `pending` row exists, so the shared `drainPendingJobs` cron can never see (and submit
    // to the paid provider) a row that hasn't been charged yet. `p_dedupe_id=genId` makes a same-attempt
    // replay a no-op charge; a retry mints a new id (a distinct charge by design). Insufficient credits
    // raise here with NO row created — nothing to clean up.
    const genId = crypto.randomUUID()
    let deductError: { message?: string } | null = null
    try { // rpc-trycatch-ok: { error } is checked below; the catch handles a TRANSPORT throw only
      const deductRes = await serviceClient.rpc('deduct_credits', {
        p_publisher_id: actorUserId,
        p_amount: route.creditCost,
        p_description: `Agent video — single scene (${durationSec}s)`,
        p_related_id: null,
        p_dedupe_id: genId,
      })
      deductError = deductRes.error
    } catch (deductThrow) {
      // A transport-level throw is AMBIGUOUS — the charge may have committed server-side while the
      // response was lost, and this genId (its dedupe key) is about to be discarded. Do NOT invite a
      // retry (a fresh genId on retry would be a SECOND charge) and do not claim no credits were taken.
      console.error('[submitSingleScene] deduct_credits threw (charge state unknown):', deductThrow)
      return {
        status: 500 as const,
        body: { error: 'Charging was interrupted — do not retry immediately; check the credit history first' },
      }
    }
    if (deductError) {
      const insufficient = deductError.message?.includes('Insufficient credits')
      return insufficient
        ? { status: 402 as const, body: { error: `Insufficient credits — this clip needs ${formatUsageDollars(route.creditCost)} of usage` } }
        : { status: 500 as const, body: { error: 'Charging failed — no clip submitted, no credits taken' } }
    }

    // Charge committed → NOW insert the pending row with the pre-generated id. It only becomes
    // drain-visible after the charge is durable, so the drain never renders an uncharged clip.
    const { data: genRow, error: insertError } = await serviceClient
      .from('ai_video_generations')
      .insert({
        id: genId,
        publisher_id: actorUserId,
        prompt: cleanPrompt,
        model: route.model,
        provider: route.provider,
        options: route.options,
        status: 'pending',
        credit_cost: route.creditCost,
        source: AGENT_VIDEO_SOURCE,
        client_workspace_id: workspaceId,
      })
      .select('id')
      .single()
    if (insertError || !genRow) {
      // The charge landed but no row exists to submit. refundVideoCredits keys idempotency on the gen
      // row (id=genId); with no such row it no-ops, so this compensation errs toward OVERCHARGE
      // (house-safe — the operator-accepted #383 residual), never a free render.
      await refundVideoCredits(serviceClient, genId, actorUserId, route.creditCost, 'render job insert failed')
      return { status: 500 as const, body: { error: `Failed to create render job: ${insertError?.message ?? 'unknown'}` } }
    }

    // Hand to the existing queue machinery (global capacity, account pick, provider submit,
    // refund-on-failure keyed to the row). CAS pending→processing happens inside the drain,
    // before the paid provider call. BEST-EFFORT: the charge already committed and the pending row
    // is a durable claim the ai-video-queue cron will drain, so a transient drain throw must NOT
    // surface as a tool failure — that would prompt the agent to retry and double-charge (a new row).
    try {
      await drainPendingJobs(serviceClient)
    } catch (drainErr) {
      console.error(
        '[submitSingleScene] inline drain failed (the ai-video-queue cron will retry the pending row):',
        drainErr instanceof Error ? drainErr.message : drainErr,
      )
    }

    // Bridge into the workspace feed (best-effort; the paid clip already exists).
    try {
      await linkGenerationToWorkspace({
        serviceClient,
        workspaceId,
        actorUserId,
        generationRef: { table: 'ai_video_generations', id: genRow.id },
        modality: 'video',
        conversationId,
        title: 'Video scene',
        sources,
        researchDerived,
        contentClass,
        language,
      })
    } catch (bridgeErr) {
      console.error('[submitSingleScene] feed link failed:', bridgeErr instanceof Error ? bridgeErr.message : bridgeErr)
    }

    return {
      status: 202 as const,
      body: { generationId: genRow.id, creditCost: route.creditCost, durationSec, model: route.model },
    }
  })

  if (!locked.acquired) {
    return { status: 429, body: { error: 'Another video is being submitted for you — try again in a moment.' } }
  }
  return locked.result
}
