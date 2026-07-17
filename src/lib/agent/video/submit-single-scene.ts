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
import { autoModel } from '@/lib/story-studio/model-routing'
import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'
import type { StoryAspectRatio, VisualStyle } from '@/types/story-studio'
import { linkGenerationToWorkspace } from '@/lib/agent/media-bridge'

/** Origin marker on `ai_video_generations.source` (free-text; history queries filter on it). */
export const AGENT_VIDEO_SOURCE = 'agent-video'

const MIN_SCENE_SECONDS = 3
const MAX_SCENE_SECONDS = 10
const DEFAULT_SCENE_SECONDS = 5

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
}

export interface SubmitSingleSceneResult {
  status: 202 | 400 | 402 | 429 | 500
  body: Record<string, unknown>
}

export async function submitSingleScene(input: SubmitSingleSceneInput): Promise<SubmitSingleSceneResult> {
  const { serviceClient, workspaceId, actorUserId, prompt, aspectRatio, visualStyle, conversationId } = input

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
    provider: 'byteplus' as const,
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
    // Pending row FIRST → the charge is keyed to it, so a retry (new row) charges correctly while
    // replays of THIS row never double-charge (charge-once = the pending row + the per-user lock).
    const { data: genRow, error: insertError } = await serviceClient
      .from('ai_video_generations')
      .insert({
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
      return { status: 500 as const, body: { error: `Failed to create render job: ${insertError?.message ?? 'unknown'}` } }
    }

    const { error: deductError } = await serviceClient.rpc('deduct_credits', {
      p_publisher_id: actorUserId,
      p_amount: route.creditCost,
      p_description: `Agent video — single scene (${durationSec}s)`,
      p_related_id: null,
    })
    if (deductError) {
      const insufficient = deductError.message?.includes('Insufficient credits')
      await serviceClient
        .from('ai_video_generations')
        .update({ status: 'cancelled', error_message: deductError.message?.slice(0, 200) ?? 'charge failed' })
        .eq('id', genRow.id)
      return insufficient
        ? { status: 402 as const, body: { error: `Insufficient credits — this clip needs ${route.creditCost}` } }
        : { status: 500 as const, body: { error: 'Charging failed — no clip submitted, no credits taken' } }
    }

    // Hand to the existing queue machinery (global capacity, account pick, provider submit,
    // refund-on-failure keyed to the row). CAS pending→processing happens inside the drain,
    // before the paid provider call.
    await drainPendingJobs(serviceClient)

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
