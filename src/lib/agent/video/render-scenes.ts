/**
 * U6 — multi-scene render orchestration for agent-native video.
 *
 * After the operator APPROVES a storyboard (U5), each scene is rendered into a real clip + a brand-voice
 * narration WAV, landed in the workspace-scoped feed. This module is libraries-only reuse of the proven
 * Story Studio / AI-Videos generation stack — NOT the `story_*` orchestration (which is episode-coupled):
 *   keyframe  → `generateStoryImage` (the shared GPT default, GPT Image 2.5 Flare, best-effort; text→video fallback on failure)
 *   clip      → `routeShot`/`autoModel` + the provider submit via `drainPendingJobs` (charge-once
 *               `ai_video_generations` pending row + refund-on-failure)
 *   narration → the workspace's BRAND VOICE through the provider-agnostic TTS seam
 *               (`getProvider` + `chunkTextForTTS`/`concatenateWavBuffers`) — NOT
 *               `generateEpisodeNarration`.
 *
 * SECURITY (R4): {@link renderApprovedScenes} re-reads the `content_outputs` item and REFUSES unless it
 * is `review_status='approved'` (server-side approval re-check — same rule as `publish_content`); a
 * caller can never point it at an un-approved storyboard. Work is serialized per content-output with the
 * row-lease advisory lock, and each scene is pre-claimed on `runs.storyboard.sections[i].render_status`
 * BEFORE the paid provider call, so a crash-resume (the cron) never double-charges a scene.
 *
 * NARRATION VOICE: the follow-up this docblock used to promise. ENG-481 PR 2 made narration
 * provider-agnostic, so scene narration is now read in the workspace's BRAND VOICE — a cloned voice
 * (DashScope) or a stock one (ElevenLabs), whichever the client chose on Brand Setup — resolved by
 * `resolveWorkspaceBrandVoice` and synthesised through `getProvider`. A workspace that has chosen
 * nothing still falls back to the default `video_voices` row, which is what every client was hearing
 * before. Until then this file held an ElevenLabs singleton, which is exactly why a client could
 * clone their own voice and never hear it over a video.
 *
 * FINAL STITCH IS U7 (DEFERRED): this unit ends at "every approved scene rendered + landed in the feed"
 * (`content_outputs.video_status='rendered'`). The single concatenated/muxed 9:16 MP4 is U7.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { withAdvisoryLock, hashLockKey } from '@/lib/api/advisory-lock'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'
import { autoModel, routeShot } from '@/lib/story-studio/model-routing'
import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'
import { generateStoryImage, StoryImageError } from '@/lib/story-studio/generate-image'
import { bridgeImage } from '@/lib/story-studio/bucket-bridge'
import { buildKeyframePrompt } from '@/lib/ai/story-studio/prompts'
import { chunkTextForTTS, concatenateWavBuffers } from '@/lib/ai/audio-utils'
import { getProvider, getVoiceIdFromConfig, type VoiceConfig } from '@/lib/ai/tts-provider'
import { resolveWorkspaceBrandVoice } from '@/lib/brand/brand-identity'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { triggerStitch, patchAgentVideoMeta, MAX_STITCH_REDISPATCHES, STITCH_FAILED_RETRYABLE_STAGE, type AgentVideoMeta } from './stitch'
import { generationBelongs } from './scene-ownership'
import { AGENT_VIDEO_SOURCE } from './submit-single-scene'
import type { StoryboardSection, SceneRenderStatus } from './build-storyboard'
import type { StoryAspectRatio, VisualStyle } from '@/types/story-studio'

/** Narration WAVs live in the same public bucket the clips reupload to. */
const NARRATION_BUCKET = 'ai_videos'
/**
 * Narration voiceover = the workspace's BRAND VOICE (ENG-481 PR 2), with the default
 * `video_voices` row as the fallback when a client has not chosen one.
 *
 * It used to be an ElevenLabs id and an ElevenLabs singleton, which is why a client could clone
 * their own voice and still hear a stock reader over every video: the clone lives with a different
 * provider and this file never asked for it. The voice now arrives as a `VoiceConfig` and the
 * provider comes from `getProvider`, so a clone and a stock voice travel the same path.
 *
 * Chunk size comes from the PROVIDER, not from a constant here: ElevenLabs takes 2000 characters a
 * call and DashScope 500, so a hardcoded 2000 would have made every cloned narration fail at the
 * provider the moment this bridge opened.
 */
/** Scenes rendered per call — bounds request latency (keyframe gen is synchronous). The cron
 *  drains the rest across ticks, so a large storyboard still completes. */
export const SCENES_PER_RENDER_CALL = 2

/** Reconcile-heal grace: a section pre-linked (generation_id set) but with NO gen row is only recovered
 *  once it has been in that state longer than this window — long enough to never act during the brief
 *  legitimate pre-link→insert gap or a transient gen-row read blip, short enough to unwedge promptly. */
const HEAL_GRACE_MS = 5 * 60 * 1000

/** Whole-second scene duration clamped to the renderable 4–10s band (shared by submit + the heal's
 *  nominal refund cost so the two can't drift). */
function clampSceneDurationSec(d: number | null | undefined): number {
  return Math.min(Math.max(Math.round(d || 6), 4), 10)
}

export interface RenderApprovedScenesResult {
  ok: boolean
  /** True when refused because the item is not approved (R4) — NO deduct happened. */
  refused?: boolean
  reason?: string
  submitted?: number
  failed?: number
  remaining?: number
  /** True when the item transitioned to `rendered` (all scenes done). */
  rendered?: boolean
}

/**
 * The storyboard column. `sections` is the only key this module owns — but the object also carries
 * `assembly_version` (stamped at build time; the review page 404s without it), so it is modelled as
 * open and every write MUST merge rather than replace. See {@link writeSections}.
 */
type Storyboard = { sections?: StoryboardSection[] } & Record<string, unknown>

interface RunRow {
  id: string
  publisher_id: string
  storyboard: Storyboard | null
}

interface ContentOutputRow {
  id: string
  run_id: string
  review_status: string | null
  video_status: string | null
  runs: RunRow | RunRow[] | null
}

function firstRun(co: ContentOutputRow): RunRow | null {
  return Array.isArray(co.runs) ? co.runs[0] ?? null : co.runs
}

/**
 * A scene still needing submission. NEVER re-submits one that already carries a generation id — that is
 * the charge-once guard (the id is written BEFORE the deduct, so a scene with an id was, or is about to
 * be, charged). Besides fresh (`undefined`/`queued`) scenes this also reclaims a crashed pre-claim: a
 * scene marked `submitted` but with NO generation id means the process died between the claim and the
 * gen-row insert — no charge happened, so re-submitting is safe (and required, or it strands forever).
 */
function needsSubmit(s: StoryboardSection): boolean {
  if (s.generation_id) return false
  const st = s.render_status
  return st === undefined || st === 'queued' || st === 'submitted'
}

/**
 * Persist the whole (mutated) sections array back onto the run's storyboard, under the held lock.
 * Returns the write error (if any) rather than swallowing it — a silently-failed persist of the
 * pre-claim or generation_id link would let the next tick re-submit and double-charge the scene.
 *
 * MERGES onto the storyboard read under this same lock — it must NEVER write a bare `{ sections }`.
 * `storyboard` is a whole jsonb column, so replacing the object drops every sibling key, and
 * `assembly_version` is one: the review page (`/w/[workspaceId]/video/[id]`) hard-404s a storyboard
 * without it, so a bare write silently un-renders the review surface for the rest of the item's life
 * — visible only once a human opens the link. The lock is what makes the merge safe: the read that
 * produced `storyboard` and this write are inside the same critical section.
 */
async function writeSections(
  serviceClient: SupabaseClient,
  runId: string,
  storyboard: Storyboard | null,
  sections: StoryboardSection[],
): Promise<{ error: unknown }> {
  const { error } = await serviceClient
    .from('runs')
    .update({ storyboard: { ...(storyboard ?? {}), sections } })
    .eq('id', runId)
  if (error) console.error('[render-scenes] writeSections failed:', (error as { message?: string })?.message ?? error)
  return { error }
}

/**
 * Render up to {@link SCENES_PER_RENDER_CALL} not-yet-submitted scenes of an APPROVED storyboard.
 * Idempotent + crash-safe: serialized per content-output, each scene pre-claimed before its paid call.
 * Called inline by the approve route (immediate progress) and by the drain cron (resume/complete).
 */
export async function renderApprovedScenes(params: {
  serviceClient: SupabaseClient
  workspaceId: string
  /** The human this render is BILLED to and attributed as (`deduct_credits`, keyframe ownership).
   *  Usually the run owner; an agent-instructed retry passes the instructing human (R2-F2/F6). */
  actorUserId: string
  contentOutputId: string
  aspectRatio?: StoryAspectRatio
  visualStyle?: VisualStyle | null
  maxScenes?: number
  /** #381 — requeue this item's `failed` scenes before the submit loop (user-initiated retry). Only the
   *  failed scenes re-render; completed scenes keep their gen row (no re-charge). */
  retryFailed?: boolean
}): Promise<RenderApprovedScenesResult> {
  const { serviceClient, workspaceId, actorUserId, contentOutputId } = params
  const aspectRatio = params.aspectRatio ?? '9:16'
  const visualStyle = params.visualStyle ?? null
  const maxScenes = params.maxScenes ?? SCENES_PER_RENDER_CALL
  const retryFailed = params.retryFailed ?? false

  const locked = await withAdvisoryLock(
    serviceClient,
    hashLockKey(`agent-video-render:${contentOutputId}`),
    async (): Promise<RenderApprovedScenesResult> => {
      // Re-read the item FRESH under the lock — never trust a caller-supplied "approved" flag.
      const { data: coData } = await serviceClient
        .from('content_outputs')
        .select('id, run_id, review_status, video_status, runs!inner(id, publisher_id, storyboard)')
        .eq('id', contentOutputId)
        .eq('client_workspace_id', workspaceId)
        .eq('is_current', true)
        .maybeSingle()
      const co = coData as ContentOutputRow | null
      if (!co) return { ok: false, reason: 'content output not found in this workspace' }

      // SERVER-SIDE APPROVAL RE-CHECK (R4) — the same gate `publish_content` applies.
      if (co.review_status !== 'approved') {
        return { ok: false, refused: true, reason: `not approved (review_status=${co.review_status ?? 'null'})` }
      }
      // A `completed` (stitched) item is done, and a `stitching` item is the worker's — this in-lock
      // guard (not just the route's pre-lock read, which can race a concurrent reconcile-triggered
      // stitch) is what makes a retry unable to requeue scenes on an item mid-stitch. A `rendered` item
      // is terminal too — UNLESS this is a failed-scene retry (#381), which re-opens just the failed
      // scenes below.
      if (co.video_status === 'completed' || co.video_status === 'stitching' || (co.video_status === 'rendered' && !retryFailed)) {
        return { ok: true, submitted: 0, remaining: 0, rendered: true }
      }

      const run = firstRun(co)
      const sections = run?.storyboard?.sections
      if (!run || !Array.isArray(sections) || sections.length === 0) {
        return { ok: false, reason: 'no storyboard scenes to render' }
      }

      // #381 retry: requeue only the `failed` scenes (clear their gen link + error) so they re-render;
      // `completed` scenes keep their generation_id → needsSubmit skips them → no re-charge.
      if (retryFailed) {
        const hasFailed = sections.some((s) => s.render_status === 'failed')
        if (hasFailed) {
          // Review F2 (round 2: LOAD-BEARING) — an explicit retry SUPERSEDES a prior accept-partial:
          // clear the consent stamp BEFORE any scene is requeued, and ABORT if the clear does not
          // become durable. A surviving stale stamp + the reconcile's auto-redispatch would stitch
          // WITHOUT the scenes the operator just chose to un-drop — a consent bypass. The same patch
          // persists the retry's billing actor (R2-F2) so the drain cron's resumed batches bill the
          // instructing human, not the run owner. Cleared when the item settles.
          const cleared = await patchAgentVideoMeta(serviceClient, run.id, {
            partialAccept: null,
            retryActor: actorUserId,
          })
          if (!cleared) {
            return { ok: false, reason: 'failed to clear the prior accept — try again' }
          }

          for (const s of sections) {
            if (s.render_status === 'failed') {
              s.render_status = 'queued'
              s.generation_id = null
              s.linked_at = null
              s.error = null
            }
          }
          const requeueWrite = await writeSections(serviceClient, run.id, run.storyboard, sections)
          if (requeueWrite.error) {
            // The requeue never became durable — continuing on in-memory state would report a retry
            // that silently never happens (the cron never passes retryFailed, so the DB's `failed`
            // scenes would just re-settle). Fail loudly; the item stays `rendered` + retryable.
            return { ok: false, reason: 'failed to requeue the failed scenes — try again' }
          }
        }
      }

      // Mark the item rendering (once) so the feed reflects the transition immediately.
      if (co.video_status !== 'rendering') {
        await serviceClient.from('content_outputs').update({ video_status: 'rendering' }).eq('id', co.id)
      }

      // Resolve the narration voice ONCE for this render call: the Brand Kit's ElevenLabs voice, with
      // the workspace default `video_voices` row as the fallback (null → scenes render silent). #343:
      // resolution is now WORKSPACE-deterministic — no actor arm — so every triggerer (owner, or any
      // staff retrying) resolves the SAME configured voice; a video can no longer mix voices by who
      // pressed render.
      const narrationVoice = await resolveNarrationVoice(serviceClient, workspaceId)

      let submitted = 0
      let failed = 0
      let stopForCredits = false

      for (let i = 0; i < sections.length && submitted < maxScenes; i++) {
        if (!needsSubmit(sections[i])) continue

        // Pre-claim so a concurrent cron tick / crash-resume won't re-submit this scene. If the claim
        // can't be persisted, DO NOT charge against it — roll the local state back and skip this scene
        // (it stays needsSubmit and is retried next tick), so a write failure can't double-charge.
        sections[i].render_status = 'submitted'
        sections[i].error = null
        const claim = await writeSections(serviceClient, run.id, run.storyboard, sections)
        if (claim.error) {
          sections[i].render_status = undefined
          continue
        }

        const outcome = await submitScene({
          serviceClient,
          workspaceId,
          actorUserId,
          contentOutputId,
          sceneIndex: i,
          section: sections[i],
          aspectRatio,
          visualStyle,
          narrationVoice,
          // Persist the generation-id link (with a timestamp) the instant the id is minted — BEFORE the
          // charge and the insert (KTD2). needsSubmit() then returns false immediately, so a concurrent
          // cron tick / crash-resume can never re-submit this scene and double-charge. A crash after this
          // leaves a linked-but-rowless section the reconcile heal recovers after its grace window.
          onGenerationLinked: async (generationId) => {
            sections[i].generation_id = generationId
            sections[i].linked_at = new Date().toISOString()
            const link = await writeSections(serviceClient, run.id, run.storyboard, sections)
            if (link.error) {
              // The claim never became durable — undo the local link so the failure patch (and the
              // next tick's re-read) see an unclaimed scene.
              sections[i].generation_id = null
              sections[i].linked_at = null
              return false
            }
            return true
          },
        })

        sections[i] = { ...sections[i], ...outcome.patch }
        await writeSections(serviceClient, run.id, run.storyboard, sections)

        if (outcome.status === 'submitted') submitted++
        else {
          failed++
          if (outcome.insufficientCredits) {
            stopForCredits = true
            break
          }
        }
      }

      // Hand pending clips to the queue machinery (CAS pending→processing before the paid provider call).
      if (submitted > 0) await drainPendingJobs(serviceClient)

      const remaining = sections.filter(needsSubmit).length
      return { ok: true, submitted, failed, remaining, reason: stopForCredits ? 'insufficient credits' : undefined }
    },
  )

  if (!locked.acquired) {
    return { ok: false, reason: 'another render is in progress for this video' }
  }
  return locked.result
}

interface SubmitSceneOutcome {
  status: 'submitted' | 'failed'
  insufficientCredits?: boolean
  patch: Partial<StoryboardSection>
}

/**
 * Submit ONE scene: (best-effort) keyframe → route → charge-once pending clip row → narration WAV.
 * Never throws — returns a `patch` for the section (status + urls + error) so the batch continues even
 * if this scene fails (failure isolation, plan R2 edge case).
 */
async function submitScene(params: {
  serviceClient: SupabaseClient
  workspaceId: string
  actorUserId: string
  contentOutputId: string
  sceneIndex: number
  section: StoryboardSection
  aspectRatio: StoryAspectRatio
  visualStyle: VisualStyle | null
  /** The resolved ElevenLabs voice id for narration (null → silent scene). */
  /** The workspace's brand voice, or the house default. Null → the scene renders silent. */
  narrationVoice: VoiceConfig | null
  /** Persists the section↔generation link; resolves false when the persist FAILED (do not charge). */
  onGenerationLinked: (generationId: string) => Promise<boolean>
}): Promise<SubmitSceneOutcome> {
  const { serviceClient, workspaceId, actorUserId, contentOutputId, sceneIndex, section, aspectRatio, visualStyle } = params
  const durationSec = clampSceneDurationSec(section.duration)

  // 1. Keyframe (best-effort). generateStoryImage needs both an RLS client (concurrency count + insert)
  //    and a service client; the agent executes as the human via the SERVICE client only, so we pass it
  //    for both. publisher_id is set to the actor explicitly, so the concurrency count (by publisher_id)
  //    stays accurate even though the insert runs service-role. A keyframe failure is non-fatal → the
  //    scene falls back to text→video.
  let keyframeUrl: string | null = null
  try {
    const image = await generateStoryImage({
      userId: actorUserId,
      prompt: buildKeyframePrompt(section.image_prompt, visualStyle),
      description: 'Agent video keyframe',
      aspectRatio,
      supabase: serviceClient,
      serviceClient,
    })
    // Bridge to a provider-fetchable URL (raw ai-generated-images paths aren't reliably fetchable by
    // the video providers — the same reason Story Studio bridges keyframes before routeShot).
    try {
      keyframeUrl = await bridgeImage(
        serviceClient,
        actorUserId,
        image.storagePath,
        `scene-${sceneIndex}.png`,
        contentOutputId,
      )
    } catch {
      keyframeUrl = image.imageUrl // fall back to the raw public URL rather than losing the keyframe
    }
  } catch (err) {
    if (!(err instanceof StoryImageError)) {
      console.error('[render-scenes] keyframe error:', err instanceof Error ? err.message : err)
    }
    keyframeUrl = null // text→video fallback
  }

  // 2. Route the clip. With a keyframe → i2v (keyframe rides as first_frame). Without → text→video
  //    (autoModel + empty references, mirroring submit-single-scene). Narrated scenes render SILENT
  //    (generate_audio:false) — the narration WAV is the audio track, muxed at stitch time (U7).
  const route = keyframeUrl
    ? routeShot({
        durationSec,
        keyframeUrl,
        referenceUrls: [],
        generateAudio: false,
        aspectRatio,
        hasCharacterReference: false,
        visualStyle,
      })
    : (() => {
        const model = autoModel({ hasCharacterReference: false, visualStyle })
        return {
          model,
          provider: 'byteplus' as const,
          creditCost: calculateVideoCreditCost(model, durationSec, '720p'),
          options: {
            ratio: aspectRatio,
            duration: durationSec,
            resolution: '720p',
            generate_audio: false,
            watermark: false,
            references: [] as unknown[],
          },
        }
      })()

  // 3. DEDUCT-FIRST (#383) with a pre-link claim (KTD2). Mint the gen-row id, PRE-LINK it to the section
  //    (persisted before the charge, so a reclaim/crash-resume can never re-submit and double-charge),
  //    CHARGE (dedupe on the id), then insert the drain-visible `pending` row. The shared drain therefore
  //    never sees an uncharged pending row (the free-render window), and a crash between charge and insert
  //    leaves a linked-but-rowless section the reconcile heal recovers instead of double-charging.
  const renderPrompt = section.image_prompt?.trim() || section.title || 'scene'
  const genId = crypto.randomUUID()

  // Pre-link BEFORE the charge (KTD2 double-charge guard). If the link write did NOT persist,
  // charging would be unsafe: a crash-resume would find an id-less 'submitted' section, reclaim it
  // via needsSubmit() and charge a second time. Abort with the scene left reclaimable instead.
  const linked = await params.onGenerationLinked(genId)
  if (!linked) {
    return {
      status: 'failed',
      patch: { render_status: 'queued', generation_id: null, linked_at: null, error: 'scene claim could not be persisted — will retry' },
    }
  }

  const { error: deductError } = await serviceClient.rpc('deduct_credits', {
    p_publisher_id: actorUserId,
    p_amount: route.creditCost,
    p_description: `Agent video — scene ${sceneIndex + 1} (${durationSec}s)`,
    p_related_id: null,
    p_dedupe_id: genId,
  })
  if (deductError) {
    const insufficient = Boolean(deductError.message?.includes('Insufficient credits'))
    // deduct_credits is atomic (it raises before writing any transaction), so a deduct error means NO
    // charge landed — no refund needed. Unlink so the scene isn't treated as claimed; a `failed` scene
    // is terminal (needsSubmit skips it).
    return {
      status: 'failed',
      insufficientCredits: insufficient,
      patch: { render_status: 'failed', generation_id: null, linked_at: null, error: insufficient ? 'insufficient credits' : 'charge failed' },
    }
  }

  // Charge committed → insert the pending row with the pre-generated id (drain-visible only now).
  const { data: genRow, error: insertError } = await serviceClient
    .from('ai_video_generations')
    .insert({
      id: genId,
      publisher_id: actorUserId,
      prompt: renderPrompt,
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
    // Charge landed but no row exists to submit. refundVideoCredits no-ops without a row → house-safe
    // OVERCHARGE (accepted #383 residual), never a free render. Unlink + fail (terminal).
    await refundVideoCredits(serviceClient, genId, actorUserId, route.creditCost, 'agent scene render job insert failed')
    return { status: 'failed', patch: { render_status: 'failed', generation_id: null, linked_at: null, error: `render job insert failed: ${insertError?.message ?? 'unknown'}` } }
  }

  // 4. Narration (best-effort). A synth failure keeps the scene (silent) rather than failing the render.
  const narrationUrl = await synthesizeSceneNarration({
    serviceClient,
    actorUserId,
    contentOutputId,
    sceneIndex,
    text: section.narration,
    voice: params.narrationVoice,
  }).catch((e) => {
    console.error('[render-scenes] narration failed:', e instanceof Error ? e.message : e)
    return null
  })

  return { status: 'submitted', patch: { render_status: 'submitted', generation_id: genRow.id, narration_url: narrationUrl, error: null } }
}

/**
 * TTS one scene's narration → upload WAV → public URL. Empty text or no resolved voice → null
 * (a silent scene).
 *
 * Provider-agnostic since ENG-481 PR 2: the workspace's brand voice decides who reads, so this
 * chunks at `provider.defaultChunkSize` rather than a constant. That is load-bearing — ElevenLabs
 * takes 2000 characters and DashScope 500, and the old hardcoded 2000 would have failed every
 * cloned narration. The stitch worker resamples to the mix format, so provider sample rates need
 * not agree here.
 */
async function synthesizeSceneNarration(params: {
  serviceClient: SupabaseClient
  actorUserId: string
  contentOutputId: string
  sceneIndex: number
  text: string
  voice: VoiceConfig | null
}): Promise<string | null> {
  const text = params.text?.trim()
  if (!text || !params.voice) return null

  // Every chunk of one scene comes from one provider, so `concatenateWavBuffers`' format-match
  // check (which hard-fails on a sample-rate mismatch) can never see two shapes here.
  const provider = getProvider(params.voice)
  const voiceId = getVoiceIdFromConfig(params.voice)
  const chunks = chunkTextForTTS(provider.prepareText(text), provider.defaultChunkSize)
  const parts: ArrayBuffer[] = []
  for (const chunk of chunks) {
    parts.push(await provider.synthesize(chunk, voiceId))
  }
  const wav = parts.length > 1 ? concatenateWavBuffers(parts) : parts[0]

  const storagePath = `${params.actorUserId}/agent-scene-narration/${params.contentOutputId}-${params.sceneIndex}.wav`
  const { error } = await params.serviceClient.storage
    .from(NARRATION_BUCKET)
    .upload(storagePath, Buffer.from(wav), { contentType: 'audio/wav', upsert: true })
  if (error) throw error
  return params.serviceClient.storage.from(NARRATION_BUCKET).getPublicUrl(storagePath).data.publicUrl
}

/**
 * Resolve the narration voice for this workspace: the BRAND VOICE, falling back to the workspace
 * default `video_voices` row. Returns null only when there is no usable voice at all (scenes then
 * render silent).
 *
 * Voice-id security: a raw `elevenlabs_voice_id` and a raw dashscope clone id are both read
 * server-side only, and leave here inside a `VoiceConfig` consumed by the TTS provider — never
 * surfaced to a client.
 *
 * #343 (KTD3 — config-time validation, render-time trust): the configured-slug lookup inside
 * `resolveWorkspaceBrandVoice` has NO `created_by` arm. Ownership was checked when the operator
 * WROTE the voice into the config, and slugs are immutable by DB trigger, so a validated slug
 * cannot be re-pointed. Resolution is therefore WORKSPACE-deterministic — identical for every
 * triggerer — instead of picking a different voice depending on who happened to own the row.
 */
async function resolveNarrationVoice(
  serviceClient: SupabaseClient,
  workspaceId: string,
): Promise<VoiceConfig | null> {
  // ENG-481 PR 2 — one question, asked of the brand: what voice does this client speak in? It
  // answers a clone or a stock voice, and this path no longer cares which.
  // ENG-1642 — an ILMU brand narrator is for audio pieces only (it is not asked for here, so it
  // reads as null); a video narrates in the house voice.
  const brandVoice = await resolveWorkspaceBrandVoice(workspaceId, serviceClient)
  if (brandVoice && brandVoice.type !== 'ilmu') return brandVoice

  // No brand voice chosen: use the supported house voice. Returning null here would render a
  // paid scene silently after its generation has already been created.
  return { type: 'stock', voiceId: 'Aiden' }
}

// ─── Reconcile (drain cron) ───

/** Map an `ai_video_generations.status` onto a scene render status. */
function genStatusToScene(status: unknown): SceneRenderStatus {
  if (status === 'completed') return 'completed'
  if (status === 'failed' || status === 'cancelled') return 'failed'
  return 'submitted'
}

export interface ReconcileResult {
  reconciled: number
  rendered: boolean
}

/**
 * Reconcile a rendering item's submitted scenes against their generation rows, RE-SYNCING the denorm
 * clip URL from the (possibly reuploaded, permanent) generation `video_url` on every pass — this is the
 * CDN-expiry re-sync rule (the section copy must follow the gen row from CDN → permanent Supabase URL).
 * When every scene is `completed` on a permanent URL, hands off to the U7 stitch worker (→ `stitching`,
 * the worker flips it to `completed`); with no worker configured it flips to `rendered` (awaiting stitch).
 * Serialized with the same per-content-output lock so it never races {@link renderApprovedScenes}.
 */
export async function reconcileAgentVideoScenes(params: {
  serviceClient: SupabaseClient
  workspaceId: string
  contentOutputId: string
  runId: string
  /** Aspect ratio for the stitch job (from the run's stored settings); defaults 9:16. */
  aspectRatio?: string
}): Promise<ReconcileResult> {
  const { serviceClient, workspaceId, contentOutputId, runId } = params
  const aspectRatio = params.aspectRatio ?? '9:16'

  const locked = await withAdvisoryLock(
    serviceClient,
    hashLockKey(`agent-video-render:${contentOutputId}`),
    async (): Promise<ReconcileResult> => {
      const { data: runData } = await serviceClient
        .from('runs')
        .select('storyboard, publisher_id, metadata')
        .eq('id', runId)
        .maybeSingle()
      const storyboard = (runData as { storyboard?: Storyboard | null } | null)?.storyboard ?? null
      const sections = storyboard?.sections
      const publisherId = (runData as { publisher_id?: string } | null)?.publisher_id ?? null
      const agentVideoMeta = ((runData as { metadata?: { agent_video?: AgentVideoMeta } } | null)?.metadata?.agent_video ?? null)
      if (!Array.isArray(sections) || sections.length === 0) return { reconciled: 0, rendered: false }

      // Idempotency guard: once the item has moved past `rendering` (a prior reconcile already handed it
      // to the stitch worker → `stitching`, or it's `completed`/`failed`), NEVER re-trigger — that would
      // race the worker's completion write and flap the status. The cron already filters to `rendering`,
      // but guard here too so a direct or duplicate call is safe.
      const { data: coStatus } = await serviceClient
        .from('content_outputs')
        .select('video_status, video_stage')
        .eq('id', contentOutputId)
        .maybeSingle()
      const currentStatus = (coStatus as { video_status?: string } | null)?.video_status
      const currentStage = (coStatus as { video_stage?: string | null } | null)?.video_stage ?? null
      if (currentStatus && currentStatus !== 'rendering' && currentStatus !== 'storyboarding') {
        // R2-F6 — a COMPLETED stitch retires the auto-redispatch budget (and any lingering retry
        // billing actor): the next accepted partial starts with a fresh cap.
        if (
          currentStatus === 'completed' &&
          (agentVideoMeta?.stitchRedispatchCount || agentVideoMeta?.retryActor)
        ) {
          await patchAgentVideoMeta(serviceClient, runId, { stitchRedispatchCount: null, retryActor: null })
        }
        return { reconciled: 0, rendered: currentStatus === 'completed' }
      }

      let reconciled = 0
      let allSettled = true // every scene is terminal (completed OR failed) — none still queued/rendering
      let allCompletedPermanent = true // every COMPLETED scene is on a permanent (reuploaded) URL
      let anyCompleted = false
      for (const s of sections) {
        if (!s.generation_id) {
          // A scene that failed at charge/insert time is patched { render_status: 'failed',
          // generation_id: null }; needsSubmit() never re-submits a 'failed' scene, so it is TERMINAL
          // by construction — treat it as settled, or the item wedges in 'rendering' forever and the
          // oldest-first cron re-selects it every tick. Only a not-yet-charged scene
          // (undefined/'queued'/'submitted' with no id) keeps the item un-settled.
          if (s.render_status !== 'failed') allSettled = false
          continue
        }
        const { data: gen, error: genReadError } = await serviceClient
          .from('ai_video_generations')
          .select('status, video_url, storage_path, publisher_id, client_workspace_id')
          .eq('id', s.generation_id)
          .maybeSingle()
        if (genReadError) {
          // A FAILED read is NOT a missing row — every normal in-flight/completed scene has a stale
          // linked_at, so treating a transient read blip as "row missing" would refund + requeue a
          // LIVE render. Leave the scene untouched; the next pass re-reads.
          allSettled = false
          continue
        }
        if (!gen) {
          // The section is linked to a gen row that doesn't exist → the process died between the
          // pre-link and the gen-row insert (the KTD2 crash window). After a grace window (never act
          // during the brief legitimate pre-link→insert gap or a transient read blip), REFUND
          // best-effort (no-ops without a row → never over-credits; a landed charge errs toward the
          // accepted overcharge residual) and RESET the scene to `queued` so it re-renders, instead of
          // wedging `rendering` forever. Legacy sections without `linked_at` can't be grace-bounded →
          // left as-is (unsettled) as before.
          const linkedMs = s.linked_at ? Date.parse(s.linked_at) : NaN
          // Never heal a `completed` scene — its clip already exists; a refund + requeue there could
          // only be the product of a state inconsistency, and re-rendering it would double-charge.
          if (s.render_status !== 'completed' && publisherId && !Number.isNaN(linkedMs) && Date.now() - linkedMs > HEAL_GRACE_MS) {
            // Nominal cost (1cr/s @ 720p) — the refund no-ops without a row anyway; the value is only
            // used if a row unexpectedly exists.
            const nominalCost = clampSceneDurationSec(s.duration)
            await refundVideoCredits(serviceClient, s.generation_id, publisherId, nominalCost, 'agent scene gen row missing (crash heal)')
            s.render_status = 'queued'
            s.generation_id = null
            s.linked_at = null
            s.error = null
            reconciled++
          }
          allSettled = false // re-queued (or still within grace) → not terminal; item stays `rendering`
          continue
        }
        // ENG-2383: only a video of the run's owner or this workspace. Its address is never copied here.
        if (!generationBelongs(gen, publisherId, workspaceId)) {
          console.error('[render-scenes] a scene names a video from outside its workspace', { runId, generationId: s.generation_id })
          if (s.render_status !== 'failed' || s.clip_url) {
            s.render_status = 'failed'
            s.clip_url = null
            s.error = 'This scene named a video from outside this workspace.'
            reconciled++
          }
          continue
        }
        const mapped = genStatusToScene(gen.status)
        // Re-sync the denorm clip URL from the gen row EVERY pass — INCLUDING an already-`completed`
        // scene: the reupload cron swaps the gen's video_url from the provider CDN (expires ~24h) to the
        // permanent Supabase URL AFTER completion, so a completed section that stopped following the gen
        // row would strand on a dead CDN URL. This is the CDN-expiry re-sync rule.
        if (gen.video_url && s.clip_url !== gen.video_url) {
          s.clip_url = gen.video_url
          reconciled++
        }
        if (s.render_status !== mapped) {
          s.render_status = mapped
          reconciled++
        }
        if (mapped === 'completed') {
          anyCompleted = true
          if (!gen.storage_path) allCompletedPermanent = false // still on the expiring CDN URL
        } else if (mapped !== 'failed') {
          allSettled = false // 'submitted' → still rendering
        }
      }
      if (reconciled > 0) await writeSections(serviceClient, runId, storyboard, sections)

      // Terminal when EVERY scene has settled (a provider-moderation/failure on one scene must not strand
      // the whole item in `rendering` forever) AND every COMPLETED clip is on a permanent URL (never flip
      // while a clip is still on an expiring CDN URL — the cron ignores non-`rendering` items). At least
      // one completed clip → `rendered` (awaiting the U7 stitch; a failed scene is shown per-section and
      // is retryable). All scenes failed → `failed`.
      const terminal = allSettled && allCompletedPermanent
      let rendered = false
      if (terminal) {
        if (anyCompleted) {
          // #381 — a PARTIAL item (≥1 failed scene) is held at `rendered` instead of auto-stitching:
          // stitching flips it `stitching`→`completed`, and the failed-scene retry gate requires
          // `rendered`, so auto-stitching a partial item would permanently foreclose the retry this
          // feature exists for. The user retries (all scenes complete → clean → auto-stitch on a later
          // reconcile) or takes the pre-U7 handover. An explicit "accept partial & stitch anyway"
          // affordance is a follow-up.
          const anyFailed = sections.some((s) => s.render_status === 'failed')
          // Review F3 — a WATCHDOG-RECLAIMED accepted partial must not strand at `rendered`: the
          // consent stamp is durable, so when the item settles with failures AND partialAccept
          // exists, re-enter the stitch dispatch instead of parking. Deliberately NOT after a real
          // stitch failure (`video_stage` 'stitch failed…') — that state stays a MANUAL retry, or a
          // broken worker would loop dispatch→fail→recover→dispatch forever.
          const acceptedPartial =
            anyFailed && Boolean(agentVideoMeta?.partialAccept) && !(currentStage ?? '').startsWith('stitch failed')
          // R2-F6 — the auto-redispatch budget: reclaim→settle→redispatch can cycle forever against
          // a worker that accepts jobs and dies mid-run (never writing a failure). After
          // MAX_STITCH_REDISPATCHES automatic re-entries, park for a MANUAL retry instead.
          const redispatches = agentVideoMeta?.stitchRedispatchCount ?? 0
          const redispatchBudgetExhausted = acceptedPartial && redispatches >= MAX_STITCH_REDISPATCHES
          if (acceptedPartial && !redispatchBudgetExhausted) {
            await patchAgentVideoMeta(serviceClient, runId, { stitchRedispatchCount: redispatches + 1 })
          }
          // U7: hand a CLEAN fully-rendered, permanent item to the stitch worker (→ `stitching`; it
          // flips to `completed`). If the worker is unconfigured or the handoff fails, `triggerStitch`
          // leaves the item `rendered` — the pre-U7 terminal state (awaiting the local-ffmpeg handover).
          const stitch =
            (anyFailed && !acceptedPartial) || redispatchBudgetExhausted
              ? { triggered: false as const, reason: redispatchBudgetExhausted ? 'auto-redispatch budget exhausted' : 'partial render — held for failed-scene retry' }
              : await triggerStitch({ serviceClient, workspaceId, contentOutputId, runId, sections, aspectRatio })
          if (!stitch.triggered) {
            await serviceClient
              .from('content_outputs')
              .update({
                video_status: 'rendered',
                video_stage: redispatchBudgetExhausted
                  ? STITCH_FAILED_RETRYABLE_STAGE // manual retry affordance (SmartAssembly keys on it)
                  : anyFailed
                    ? 'awaiting retry or stitch'
                    : 'awaiting stitch',
              })
              .eq('id', contentOutputId)
              .eq('client_workspace_id', workspaceId)
          }
          // The item has settled — a persisted retry billing actor has served its purpose (R2-F2).
          if (agentVideoMeta?.retryActor) {
            await patchAgentVideoMeta(serviceClient, runId, { retryActor: null })
          }
          rendered = true
        } else {
          await serviceClient
            .from('content_outputs')
            .update({ video_status: 'failed' })
            .eq('id', contentOutputId)
            .eq('client_workspace_id', workspaceId)
          // Settled (all failed) — the retry billing actor is spent here too (R2-F2).
          if (agentVideoMeta?.retryActor) {
            await patchAgentVideoMeta(serviceClient, runId, { retryActor: null })
          }
        }
      }
      return { reconciled, rendered }
    },
  )

  if (!locked.acquired) return { reconciled: 0, rendered: false }
  return locked.result
}
