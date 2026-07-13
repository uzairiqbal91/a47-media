/**
 * UGC Reel submit + status resolution (U4).
 *
 * The submit path is split so `POST /api/reels` can return `202 { id }` fast and run the
 * heavy work in the background (`after()`):
 *   - `createReelPending(...)` is the SYNCHRONOUS-fast path: claim the in-flight guard and
 *     insert the `ugc_reels` row (status 'deriving'), then return `{ id }`.
 *   - `processReelGeneration(reelId, input)` is the HEAVY background work:
 *        1. derive the A/B-roll spec (`deriveReelSpec`),
 *        2. presenter / VO branch:
 *             - ugc_ad  → `submitAvatarGeneration` (REUSED — charges avatar credits itself,
 *                         handles the upload-consent gate) → store `avatar_generation_id`,
 *             - faceless → synthesize the whole script with ElevenLabs → upload the WAV to the
 *                         `ai_videos` bucket → store `voice_audio_path` (NO separate TTS charge),
 *        3. kick off the b-roll clips (`generateReelBroll`) → store the ids + warnings,
 *        4. flip to 'generating_assets'.
 *     On error it marks the row `failed` (never rethrows — nothing awaits it) and, in a
 *     `finally`, releases the in-flight guard claimed by `createReelPending`.
 *
 * `resolveReelStatus(...)` is the PURE status computation behind `GET /api/reels/[id]`:
 * it reads the presenter + b-roll rows and decides generating_assets / ready / failed,
 * gracefully dropping a failed b-roll span (ugc_ad → A-roll, faceless → hold-frame).
 *
 * Guardrails carried from the Story Studio / AI-infra lessons:
 *   - NO new deduct/refund here — the avatar path charges the presenter and U7 charges the
 *     b-roll; this module never calls deduct/refund directly.
 *   - `ready` is gated on `reupload_status='completed'` for the presenter AND every b-roll
 *     clip (CDN-expiry safety) — the permanent url is read off the gen row, never a denorm.
 *   - terminal transitions are CAS'd (the [id] route claims from a non-terminal status).
 *
 * Plan: docs/plans/2026-07-02-001-feat-ugc-reel-generator-plan.md (U4).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { ElevenLabsProvider } from '@/lib/ai/elevenlabs-tts'
import { deriveReelSpec } from '@/lib/ai/reel/derive-reel-spec'
import { generateReelBroll } from '@/lib/ai/reel/generate-broll'
import { submitAvatarGeneration, type AvatarSource } from '@/lib/ai/avatar-submit'
import type { ReelFormat, ReelSegment, ReelSpec } from '@/lib/ai/reel/reel-models'

/** Public bucket the shot clips + narration already live in; reel VO joins them. */
export const REEL_VO_BUCKET = 'ai_videos'
/** Vertical reel — every render is 9:16. */
const REEL_ASPECT_RATIO = '9:16' as const

// ------------------------------------------------------------
// Errors (carry the HTTP status the route should surface)
// ------------------------------------------------------------

/** Raised when a second POST arrives while this user's reel is still submitting. */
export class ReelInFlightError extends Error {
  readonly status = 429
  constructor() {
    super('A reel is already generating. Please wait for it to finish.')
    this.name = 'ReelInFlightError'
  }
}

export class ReelSubmitError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
    this.name = 'ReelSubmitError'
  }
}

// ------------------------------------------------------------
// Submit
// ------------------------------------------------------------

export interface SubmitReelInput {
  userId: string
  reelFormat: ReelFormat
  script: string
  voiceSlug: string
  musicTrackId: string | null
  /** required for ugc_ad (validated at the route); ignored for faceless */
  avatarSource?: AvatarSource
  presetId?: string
  portraitUrl?: string
  uploadPath?: string
  consent?: boolean
  /** optional real product image (public URL) — b-roll animates it instead of a text keyframe */
  productImageUrl?: string
  /** optional pre-built + server-validated spec (from a reviewed brief, R7) — skips deriveReelSpec */
  reelSpec?: ReelSpec
  serviceClient: SupabaseClient
}

/**
 * In-flight guard — one reel submission per user at a time. Keyed by userId and added
 * SYNCHRONOUSLY in `createReelPending` so a double POST rejects immediately, then released in
 * `processReelGeneration`'s `finally` so the guard spans the whole async job (not just the insert).
 */
const inFlight = new Set<string>()

/**
 * Fast path: claim the in-flight guard and insert the pending `ugc_reels` row (status 'deriving').
 * Returns `{ id }` immediately so the route can respond 202 and schedule the heavy work with
 * `after()`. Does NOT derive/avatar/b-roll — that is `processReelGeneration`.
 */
export async function createReelPending(input: SubmitReelInput): Promise<{ id: string }> {
  if (inFlight.has(input.userId)) throw new ReelInFlightError()
  inFlight.add(input.userId)

  const { userId, reelFormat, script, musicTrackId, serviceClient } = input
  const { data: reel, error: insertErr } = await serviceClient
    .from('ugc_reels')
    .insert({
      publisher_id: userId,
      reel_format: reelFormat,
      script,
      music_track_id: musicTrackId,
      product_image_url: input.productImageUrl ?? null,
      aspect_ratio: REEL_ASPECT_RATIO,
      status: 'deriving',
    })
    .select('id')
    .single()
  if (insertErr || !reel) {
    // Release the guard — the background job will never run to release it.
    inFlight.delete(userId)
    throw new ReelSubmitError(`Could not start reel generation: ${insertErr?.message ?? 'no row'}`, 500)
  }

  return { id: reel.id as string }
}

/**
 * Heavy background work for a reel already inserted by `createReelPending`. Runs inside `after()`,
 * so nothing awaits it: on error it marks the row `failed` and does NOT rethrow. Always releases
 * the in-flight guard (claimed in `createReelPending`) in the `finally`.
 */
export async function processReelGeneration(reelId: string, input: SubmitReelInput): Promise<void> {
  const { userId, reelFormat, script, voiceSlug, serviceClient } = input

  try {
    // 1. Use the reviewed brief spec when supplied (R7 — already server-validated at the route);
    //    otherwise derive the A/B-roll spec from the script. Store it either way.
    const reelSpec = input.reelSpec ?? await deriveReelSpec({ script, reelFormat })
    await serviceClient.from('ugc_reels').update({ reel_spec: reelSpec }).eq('id', reelId)

    // 2. Presenter / VO branch.
    if (reelFormat === 'ugc_ad') {
      if (!input.avatarSource) throw new ReelSubmitError('An avatar source is required', 400)
      // Reuse the real Avatar Studio submit (charges avatar credits, enforces the
      // consent gate for uploads). Signature: (serviceClient, userId, SubmitAvatarInput).
      const avatar = await submitAvatarGeneration(serviceClient, userId, {
        avatarSource: input.avatarSource,
        script,
        voiceSlug,
        presetId: input.presetId,
        portraitUrl: input.portraitUrl,
        uploadPath: input.uploadPath,
        consent: input.consent,
      })
      await serviceClient.from('ugc_reels').update({ avatar_generation_id: avatar.id }).eq('id', reelId)
    } else {
      const voiceAudioPath = await synthesizeReelVoiceover({ serviceClient, userId, reelId, script, voiceSlug })
      await serviceClient.from('ugc_reels').update({ voice_audio_path: voiceAudioPath }).eq('id', reelId)
    }

    // 3. Kick off the b-roll clips (each charges/refunds its own credits inside U7).
    //    When a real product image was supplied, b-roll animates it instead of a text keyframe.
    const { brollGenerationIds, warnings } = await generateReelBroll({
      reelSpec,
      publisherId: userId,
      aspectRatio: REEL_ASPECT_RATIO,
      productImageUrl: input.productImageUrl,
      serviceClient,
    })

    // 4. Flip to 'generating_assets'.
    await serviceClient
      .from('ugc_reels')
      .update({
        broll_generation_ids: brollGenerationIds,
        warnings,
        status: 'generating_assets',
      })
      .eq('id', reelId)
  } catch (err) {
    // Nothing awaits this job — mark the row failed and swallow (do NOT rethrow). Guard the
    // status-write itself: if it throws (transient Supabase/network blip), the rejection would
    // escape the unawaited after() as an unhandled rejection and strand the row non-terminal
    // (a permanent spinner). Swallow + log so the last line of defense can't itself strand.
    const message = err instanceof Error ? err.message : 'Reel generation failed'
    try {
      await serviceClient
        .from('ugc_reels')
        .update({ status: 'failed', error_message: message.slice(0, 300) })
        .eq('id', reelId)
    } catch (writeErr) {
      console.error('[reels] FAILED to mark reel failed:', reelId, writeErr instanceof Error ? writeErr.message : writeErr)
    }
  } finally {
    inFlight.delete(userId)
  }
}

/**
 * Faceless VO: synthesize the whole script (ElevenLabs) and upload the WAV to the public
 * `ai_videos` bucket. Returns the bucket-relative storage path (permanent). NO credit charge
 * — b-roll is the cost (KTD8 "no new billing model"). Follows the Story Studio narration
 * upload (supabase-js storage client).
 */
async function synthesizeReelVoiceover(input: {
  serviceClient: SupabaseClient
  userId: string
  reelId: string
  script: string
  voiceSlug: string
}): Promise<string> {
  const { serviceClient, userId, reelId, script, voiceSlug } = input

  const elevenlabsVoiceId = await resolveElevenLabsVoiceId(serviceClient, userId, voiceSlug)

  let wav: ArrayBuffer
  try {
    const tts = new ElevenLabsProvider()
    wav = await tts.synthesize(tts.prepareText(script), elevenlabsVoiceId)
  } catch (err) {
    console.error('[reels] VO synthesis failed:', err instanceof Error ? err.message : err)
    throw new ReelSubmitError('Voiceover synthesis failed. Try a different voice or a shorter script.', 502)
  }

  const storagePath = `${userId}/reel-vo/${reelId}.wav`
  const { error: upErr } = await serviceClient.storage
    .from(REEL_VO_BUCKET)
    .upload(storagePath, Buffer.from(wav), { contentType: 'audio/wav', upsert: true })
  if (upErr) throw new ReelSubmitError(`Voiceover upload failed: ${upErr.message}`, 502)

  return storagePath
}

/** Resolve a voice slug to its ElevenLabs voice id (system defaults or caller-owned only). */
async function resolveElevenLabsVoiceId(
  serviceClient: SupabaseClient,
  userId: string,
  voiceSlug: string,
): Promise<string> {
  const { data: voiceRow } = await serviceClient
    .from('video_voices')
    .select('elevenlabs_voice_id')
    .eq('slug', voiceSlug)
    .eq('status', 'active')
    .or(`created_by.is.null,created_by.eq.${userId}`)
    .maybeSingle()
  const voiceId = voiceRow?.elevenlabs_voice_id as string | undefined
  if (!voiceId) throw new ReelSubmitError('Selected voice is unavailable', 400)
  return voiceId
}

// ------------------------------------------------------------
// Status resolution (pure)
// ------------------------------------------------------------

/** Terminal state of a single referenced asset (presenter clip or one b-roll clip). */
export type ReelClipState = 'ready' | 'failed' | 'pending'

/** The presenter row fields the resolver reads (from `ai_avatar_generations`). */
export interface AvatarStatusRow {
  status: string
  reupload_status: string | null
  video_url: string | null
}

/** The b-roll row fields the resolver reads (from `ai_video_generations`). */
export interface BrollStatusRow {
  id: string
  status: string
  reupload_status: string | null
  video_url: string | null
}

/** The reel-row fields the resolver reads. */
export interface ReelStatusRow {
  status: string
  reel_format: ReelFormat
  reel_spec: ReelSpec | null
  voice_audio_path: string | null
  warnings: unknown
}

export interface ResolveReelStatusInput {
  reel: ReelStatusRow
  /** the presenter row (ugc_ad); null for faceless or when not yet submitted */
  avatarRow: AvatarStatusRow | null
  /** the b-roll rows fetched for `brollGenerationIds` (any order) */
  brollRows: BrollStatusRow[]
  /** the ordered ids stored on the reel (index ↔ i-th b-roll segment); `null` = submit-failed slot */
  brollGenerationIds: (string | null)[]
}

/** Per-clip state for the progressive preview (index ↔ i-th recorded b-roll clip). */
export interface ReelBrollClip {
  /** the ai_video_generations id — 0-based position also = the b-roll segment to re-render */
  id: string
  state: ReelClipState
  url: string | null
}

export interface ResolvedReelStatus {
  status: 'generating_assets' | 'ready' | 'failed'
  warnings: string[]
  /** the timeline with failed b-roll spans dropped (ugc_ad) / flagged (faceless) — null if none */
  adjustedSpec: ReelSpec | null
  presenterReady: boolean
  presenterUrl: string | null
  /** permanent urls for every READY b-roll clip, in order */
  brollUrls: string[]
  /** per-recorded-clip state (pending/ready/failed) + url, in order — for the progressive preview */
  brollClips: ReelBrollClip[]
  /** how many b-roll clips the plan expects (b-roll segments in the spec) */
  expectedBrollCount: number
}

/** A single b-roll clip is ready only once it is completed AND reuploaded to Supabase. */
function clipState(row: BrollStatusRow): ReelClipState {
  if (row.status === 'failed' || row.status === 'cancelled') return 'failed'
  if (row.status === 'completed' && row.reupload_status === 'completed') return 'ready'
  return 'pending'
}

/**
 * Decide the reel's status from its referenced asset rows. Pure — the [id] route does the
 * I/O (fetch rows, CAS-persist a terminal transition) around this.
 */
export function resolveReelStatus(input: ResolveReelStatusInput): ResolvedReelStatus {
  const { reel, avatarRow, brollRows, brollGenerationIds } = input

  const baseWarnings = Array.isArray(reel.warnings)
    ? reel.warnings.filter((w): w is string => typeof w === 'string')
    : []

  // ---- presenter / VO ----
  let presenterReady = false
  let presenterFailed = false
  let presenterUrl: string | null = null
  if (reel.reel_format === 'ugc_ad') {
    if (avatarRow) {
      if (avatarRow.status === 'failed' || avatarRow.status === 'cancelled') {
        presenterFailed = true
      } else if (avatarRow.status === 'completed' && avatarRow.reupload_status === 'completed') {
        presenterReady = true
        presenterUrl = avatarRow.video_url
      }
    }
  } else {
    presenterReady = !!reel.voice_audio_path
  }

  // ---- b-roll (order matters: index ↔ i-th b-roll segment) ----
  const rowById = new Map(brollRows.map((r) => [r.id, r]))
  const brollUrls: string[] = []
  const brollClips: ReelBrollClip[] = []
  const failedBrollIndexes: number[] = []
  let anyBrollPending = false
  brollGenerationIds.forEach((id, index) => {
    // A null slot = a clip that failed to SUBMIT → terminal 'failed'. It still occupies its
    // segment slot so `failedBrollIndexes` (and thus applyBrollFallback) tags the RIGHT span and
    // never blocks `ready`. A non-null id with no row yet is genuinely still 'pending'.
    const row = id ? rowById.get(id) : undefined
    const state: ReelClipState = !id ? 'failed' : row ? clipState(row) : 'pending'
    brollClips.push({ id: id ?? '', state, url: state === 'ready' ? (row?.video_url ?? null) : null })
    if (state === 'pending') anyBrollPending = true
    else if (state === 'failed') failedBrollIndexes.push(index)
    else if (row?.video_url) brollUrls.push(row.video_url)
  })

  const expectedBrollCount = (reel.reel_spec?.segments ?? []).filter((s) => s.kind === 'broll').length
  // Criterion 1 (all assets submitted): processReelGeneration keeps the reel at 'deriving' through
  // the whole build and only sets 'generating_assets' atomically with writing broll_generation_ids.
  // So while status is still 'deriving', b-roll submission is NOT finished — never resolve ready,
  // even if the VO is done and no clips are listed yet (the list defaults to '{}', so "no pending"
  // is not "all done"). This is the authoritative signal (broll_generation_ids !== null is not —
  // that column defaults to an empty array).
  const brollStillSubmitting = expectedBrollCount > 0 && reel.status === 'deriving'

  // ---- decide ----
  if (presenterFailed) {
    return {
      status: 'failed',
      warnings: [...baseWarnings, 'Presenter render failed.'],
      adjustedSpec: reel.reel_spec,
      presenterReady,
      presenterUrl,
      brollUrls,
      brollClips,
      expectedBrollCount,
    }
  }
  if (!presenterReady || anyBrollPending || brollStillSubmitting) {
    return {
      status: 'generating_assets',
      warnings: baseWarnings,
      adjustedSpec: reel.reel_spec,
      presenterReady,
      presenterUrl,
      brollUrls,
      brollClips,
      expectedBrollCount,
    }
  }

  // Everything terminal + presenter ready → ready. Fold in any failed-b-roll fallback.
  const { spec, addedWarnings } = applyBrollFallback(reel.reel_spec, reel.reel_format, failedBrollIndexes)
  return {
    status: 'ready',
    warnings: [...baseWarnings, ...addedWarnings],
    adjustedSpec: spec,
    presenterReady,
    presenterUrl,
    brollUrls,
    brollClips,
    expectedBrollCount,
  }
}

/**
 * Graceful b-roll fallback: for each failed b-roll clip, ugc_ad DROPS the span (reverts to
 * presenter A-roll) while faceless KEEPS it (a hold-frame downstream). Returns the adjusted
 * spec + one warning per failed span.
 */
function applyBrollFallback(
  spec: ReelSpec | null,
  reelFormat: ReelFormat,
  failedBrollIndexes: number[],
): { spec: ReelSpec | null; addedWarnings: string[] } {
  if (!spec || failedBrollIndexes.length === 0) return { spec, addedWarnings: [] }

  const failed = new Set(failedBrollIndexes)
  const addedWarnings: string[] = []
  const segments: ReelSegment[] = []
  let brollCursor = -1

  for (const seg of spec.segments) {
    if (seg.kind === 'broll') {
      brollCursor++
      if (failed.has(brollCursor)) {
        if (reelFormat === 'ugc_ad') {
          addedWarnings.push(`B-roll clip ${brollCursor + 1} failed — reverted this span to presenter A-roll.`)
          continue // drop the span
        }
        addedWarnings.push(`B-roll clip ${brollCursor + 1} failed — holding the previous frame.`)
      }
    }
    segments.push(seg)
  }

  return { spec: { ...spec, segments }, addedWarnings }
}
