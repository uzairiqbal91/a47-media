/**
 * Shared AI Avatar submit pipeline.
 *
 * Single source of truth for "script → talking-avatar video" used by BOTH the
 * HTTP route (`POST /api/ai-avatars`) and the agent tool (`generate_avatar`).
 * Extracted from the route so the six-agent newsroom can produce avatars without
 * duplicating ~200 lines of validation + TTS + credit + HeyGen-submit logic.
 *
 * The function takes a service-role client + the resolved userId and runs the
 * whole pipeline inline (TTS + asset upload + submit happen before it returns),
 * returning `{ id, status }`. On any failure it throws `AvatarSubmitError` with
 * an HTTP-ish `status` + stable `code`, which the caller maps to its surface
 * (HTTP response vs. agent ToolExecutionResult).
 *
 * Consent invariant: `avatar_source='upload'` (real faces) requires `consent`.
 * The agent surface MUST NOT pass `upload` — consent attestation is human-only
 * (CLAUDE.md). This module enforces the consent CHECK; the agent tool refuses
 * `upload` before it ever reaches here.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { ElevenLabsProvider, wavDurationSeconds } from '@/lib/ai/elevenlabs-tts'
import {
  isAvatarStudioEnabled,
  getPresetById,
  calculateAvatarCreditCost,
  assertAvatarDurationWithinLimit,
  MAX_SCRIPT_CHARS,
  AVATAR_MIN_CREDIT_FLOOR,
  MAX_HEYGEN_CONCURRENT,
  MAX_USER_HOURLY_AVATARS,
  AVATAR_RESOLUTION,
  AVATAR_ASPECT_RATIO,
} from '@/lib/ai/ai-avatar-models'
import {
  uploadAudioWav,
  uploadAsset,
  submitAvatarV2,
  submitAvatarIV,
  HeyGenAvatarError,
} from '@/lib/ai/heygen-avatar-provider'
import { withAdvisoryLock, hashLockKey } from '@/lib/api/advisory-lock'
import { refundAvatarCredits } from '@/lib/credits/refund-avatar-credits'

// Must match the RAISE EXCEPTION text in deduct_credits()
const INSUFFICIENT_CREDITS_ERROR = 'Insufficient credits'

export type AvatarSource = 'preset' | 'generated' | 'upload'

export interface SubmitAvatarInput {
  avatarSource: AvatarSource
  presetId?: string
  portraitUrl?: string
  uploadPath?: string
  script?: string
  voiceSlug?: string
  consent?: boolean
  /** #343 — when the submit runs in a WORKSPACE context (the agent's generate_avatar tool), the
   *  workspace's configured narration slug (or null if none). The voice validation then admits a
   *  system voice OR this slug — workspace-deterministic — instead of the caller-owned predicate.
   *  `undefined` = a personal dashboard/reel call, which keeps the owner-scoped predicate. */
  workspaceVoiceSlug?: string | null
}

/** A `video_voices.slug` must be plain (alnum/dash/underscore) — guards against injecting extra
 *  PostgREST `.or()` clauses when a configured slug is interpolated into an ownership filter. */
const VOICE_SLUG_RE = /^[a-zA-Z0-9_-]+$/

export interface SubmitAvatarResult {
  id: string
  status: 'processing'
}

/** Thrown by submitAvatarGeneration. `status` is the HTTP code the route should return. */
export class AvatarSubmitError extends Error {
  status: number
  /** Optional structured extras (e.g. { required } for an insufficient-credits 402). */
  extra?: Record<string, unknown>
  constructor(message: string, status: number, extra?: Record<string, unknown>) {
    super(message)
    this.name = 'AvatarSubmitError'
    this.status = status
    this.extra = extra
  }
}

/** Outcome of the serialized slot claim (#274). `ok` carries the freshly-inserted pending row id. */
export type SlotClaim =
  | { kind: 'ok'; rowId: string }
  | { kind: 'hourly' }
  | { kind: 'concurrency' }
  | { kind: 'busy' }
  | { kind: 'insert_failed'; message?: string }

/**
 * Atomically re-check the caps and insert the pending claim row under a global advisory lease
 * (#274). This is the STRICT enforcement that closes the read-then-act TOCTOU: the cheap
 * pre-flight checks in `submitAvatarGeneration` can let N racers past a below-limit count, but
 * here the re-count + insert are serialized on one PgBouncer-safe ROW lease (NOT session-scoped
 * `pg_advisory_lock`), so each racer's pending row is visible to the next one's re-check. The
 * lease is held only across two counts + one insert — TTS already ran, so concurrent under-limit
 * submits aren't serialized through it; a rare collision inside this brief window yields a
 * retryable `busy` rather than overrunning the ceiling. A 'pending' row counts as an in-flight slot.
 */
export async function claimAvatarSlot(
  serviceClient: SupabaseClient,
  args: { userId: string; oneHourAgo: string; row: Record<string, unknown> },
): Promise<SlotClaim> {
  const { userId, oneHourAgo, row } = args
  const lease = await withAdvisoryLock(serviceClient, hashLockKey('ai-avatar-submit-gate'), async (): Promise<SlotClaim> => {
    const { count: hourlyNow } = await serviceClient
      .from('ai_avatar_generations')
      .select('id', { count: 'exact', head: true })
      .eq('publisher_id', userId)
      .gte('created_at', oneHourAgo)
    if ((hourlyNow ?? 0) >= MAX_USER_HOURLY_AVATARS) return { kind: 'hourly' }

    const { count: activeNow } = await serviceClient
      .from('ai_avatar_generations')
      .select('id', { count: 'exact', head: true })
      .in('status', ['pending', 'processing', 'downloading'])
    if ((activeNow ?? 0) >= MAX_HEYGEN_CONCURRENT) return { kind: 'concurrency' }

    const { data: inserted, error: insErr } = await serviceClient
      .from('ai_avatar_generations')
      .insert(row)
      .select('id')
      .single()
    if (insErr || !inserted) return { kind: 'insert_failed', message: insErr?.message }
    return { kind: 'ok', rowId: inserted.id as string }
  })
  // Lease contention (another submit holds the gate this instant) → retryable backpressure.
  if (!lease.acquired) return { kind: 'busy' }
  return lease.result
}

/**
 * Run the full avatar submit pipeline. Validates the source/voice/script, gates on
 * credits + concurrency + hourly cap, synthesizes TTS, deducts credits, uploads
 * assets, and submits to HeyGen. Returns the row id + 'processing' on success.
 *
 * @param serviceClient RLS-bypassing service-role client (writes go through it)
 * @param userId        the resolved publisher id (caller already authenticated)
 */
export async function submitAvatarGeneration(
  serviceClient: SupabaseClient,
  userId: string,
  input: SubmitAvatarInput,
): Promise<SubmitAvatarResult> {
  if (!isAvatarStudioEnabled()) {
    throw new AvatarSubmitError('AI Avatars is temporarily unavailable', 503)
  }

  // ---- validate, fail loud per field ----
  const avatarSource: AvatarSource =
    input.avatarSource === 'generated' ? 'generated'
    : input.avatarSource === 'upload' ? 'upload'
    : 'preset'
  const script = input.script?.trim()
  const voiceSlug = input.voiceSlug?.trim()

  const preset = avatarSource === 'preset' ? getPresetById(input.presetId?.trim() ?? '') : undefined
  const portraitUrl = input.portraitUrl?.trim()
  const uploadPath = input.uploadPath?.trim()
  const generatedPrefix =
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_avatars/${userId}/portraits/`

  if (avatarSource === 'preset') {
    if (!preset) throw new AvatarSubmitError('Unknown avatar', 400)
  } else if (avatarSource === 'generated') {
    if (!portraitUrl || !portraitUrl.startsWith(generatedPrefix)) {
      throw new AvatarSubmitError('Generate an avatar first', 400)
    }
  } else {
    // upload: a path in the private bucket, scoped to this user's folder; consent required
    if (!uploadPath || !uploadPath.startsWith(`${userId}/`) || uploadPath.includes('..')) {
      throw new AvatarSubmitError('Upload a photo first', 400)
    }
    if (input.consent !== true) {
      throw new AvatarSubmitError('Please confirm you have the right to use this photo', 400)
    }
  }
  if (!script) throw new AvatarSubmitError('A script is required', 400)
  if (script.length > MAX_SCRIPT_CHARS) {
    throw new AvatarSubmitError(`Script must be ${MAX_SCRIPT_CHARS} characters or fewer`, 400)
  }
  if (!voiceSlug) throw new AvatarSubmitError('A voice is required', 400)

  // ---- pre-flight balance (advisory; the atomic deduct below is authoritative) ----
  const { data: creditRow } = await serviceClient
    .from('credits')
    .select('balance')
    .eq('publisher_id', userId)
    .maybeSingle()
  if ((creditRow?.balance ?? 0) < AVATAR_MIN_CREDIT_FLOOR) {
    throw new AvatarSubmitError(INSUFFICIENT_CREDITS_ERROR, 402)
  }

  // ---- ADVISORY pre-flight caps (cheap early reject before TTS) ----
  // These are read-then-act and intentionally NON-authoritative: they short-circuit the common
  // clearly-over case before paying for TTS. The STRICT enforcement is the serialized re-check
  // under the advisory lock just before the row insert below (#274 — closes the TOCTOU where N
  // concurrent submits could all read a below-limit count and all proceed).
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const { count: recentCount } = await serviceClient
    .from('ai_avatar_generations')
    .select('id', { count: 'exact', head: true })
    .eq('publisher_id', userId)
    .gte('created_at', oneHourAgo)
  if ((recentCount ?? 0) >= MAX_USER_HOURLY_AVATARS) {
    throw new AvatarSubmitError('Hourly limit reached. Please try again later.', 429)
  }

  // A 'pending' row is already an in-flight slot claim, so it counts toward the ceiling.
  const { count: activeCount } = await serviceClient
    .from('ai_avatar_generations')
    .select('id', { count: 'exact', head: true })
    .in('status', ['pending', 'processing', 'downloading'])
  if ((activeCount ?? 0) >= MAX_HEYGEN_CONCURRENT) {
    throw new AvatarSubmitError('Studio busy — all avatar slots are in use. Try again shortly.', 429)
  }

  // ---- resolve voice ----
  // Personal (dashboard/reel) call: a system voice OR one THIS user owns. Workspace (agent) call:
  // a system voice OR the workspace's configured slug (#343 KTD3 — workspace-deterministic, so every
  // triggerer resolves the same voice, with no private-voice escalation). The configured slug is
  // charset-guarded before it reaches the raw `.or()` filter.
  const workspaceSlug = input.workspaceVoiceSlug
  const ownershipFilter =
    workspaceSlug !== undefined
      ? workspaceSlug && VOICE_SLUG_RE.test(workspaceSlug)
        ? `created_by.is.null,slug.eq.${workspaceSlug}`
        : 'created_by.is.null'
      : `created_by.is.null,created_by.eq.${userId}`
  const { data: voiceRow } = await serviceClient
    .from('video_voices')
    .select('elevenlabs_voice_id')
    .eq('slug', voiceSlug)
    .eq('status', 'active')
    .or(ownershipFilter)
    .maybeSingle()
  if (!voiceRow?.elevenlabs_voice_id) {
    throw new AvatarSubmitError('Selected voice is unavailable', 400)
  }

  // ---- TTS (cheap; before the credit deduct) ----
  let wav: ArrayBuffer
  try {
    const tts = new ElevenLabsProvider()
    wav = await tts.synthesize(tts.prepareText(script), voiceRow.elevenlabs_voice_id)
  } catch (err) {
    console.error('[avatar-submit] TTS failed', {
      errorClass: err instanceof Error ? err.name : typeof err,
    })
    throw new AvatarSubmitError('Voice synthesis failed. Try a different voice or a shorter script.', 502)
  }
  const audioSec = wavDurationSeconds(wav)
  try {
    assertAvatarDurationWithinLimit(audioSec)
  } catch {
    throw new AvatarSubmitError('Synthesized audio duration is invalid or exceeds the 5-minute limit.', 400)
  }
  const credits = calculateAvatarCreditCost(audioSec)

  // ---- insert row first, pre-stamped with the amount we are about to charge ----
  const poster =
    avatarSource === 'preset' ? preset!.previewUrl
    : avatarSource === 'generated' ? portraitUrl!
    : null
  // ---- STRICT cap enforcement (#274): claim a slot via the serialized gate. ----
  const claim = await claimAvatarSlot(serviceClient, {
    userId,
    oneHourAgo,
    row: {
      publisher_id: userId,
      avatar_source: avatarSource,
      preset_id: avatarSource === 'preset' ? preset!.id : null,
      portrait_url: avatarSource === 'preset' ? null : avatarSource === 'generated' ? portraitUrl : uploadPath,
      consent_given_at: avatarSource === 'upload' ? new Date().toISOString() : null,
      voice_slug: voiceSlug,
      script,
      audio_duration_sec: audioSec,
      status: 'pending',
      credits_charged: credits,
      thumbnail_url: poster,
    },
  })
  if (claim.kind === 'busy') {
    throw new AvatarSubmitError('Studio busy — please retry in a moment.', 429)
  }
  if (claim.kind === 'hourly') {
    throw new AvatarSubmitError('Hourly limit reached. Please try again later.', 429)
  }
  if (claim.kind === 'concurrency') {
    throw new AvatarSubmitError('Studio busy — all avatar slots are in use. Try again shortly.', 429)
  }
  if (claim.kind === 'insert_failed') {
    console.error('[avatar-submit] insert failed', { failureClass: 'database_insert' })
    throw new AvatarSubmitError('Could not start generation', 500)
  }
  const rowId = claim.rowId

  // ---- deduct exact credits (atomic, authoritative). dedupe on the row id. ----
  // supabase-js .rpc() does NOT throw on a Postgres RAISE EXCEPTION — it resolves with
  // { error }. Inspect { error } explicitly.
  const { error: deductErr } = await serviceClient.rpc('deduct_credits', {
    p_publisher_id: userId,
    p_amount: credits,
    p_description: `AI Avatar — ${audioSec}s @ ${AVATAR_RESOLUTION} — ${credits} credits`,
    p_dedupe_id: rowId,
  })
  if (deductErr) {
    const insufficient = deductErr.message?.includes(INSUFFICIENT_CREDITS_ERROR)
    await serviceClient.from('ai_avatar_generations')
      .update({
        status: 'failed',
        error_code: 'provider',
        error_message: insufficient ? 'Insufficient credits' : 'Credit deduction failed',
      })
      .eq('id', rowId)
    if (insufficient) {
      throw new AvatarSubmitError(INSUFFICIENT_CREDITS_ERROR, 402, { required: credits })
    }
    console.error('[avatar-submit] deduct failed', { failureClass: 'credit_deduction' })
    throw new AvatarSubmitError('Credit deduction failed', 500)
  }

  // ---- upload audio + submit to HeyGen (any failure → refund + mark failed) ----
  try {
    const audioAssetId = await uploadAudioWav(wav)
    await serviceClient.from('ai_avatar_generations')
      .update({ heygen_audio_asset_id: audioAssetId })
      .eq('id', rowId)

    let videoId: string
    if (avatarSource === 'preset') {
      videoId = await submitAvatarV2({ avatarId: preset!.avatarId, audioAssetId, width: 1080, height: 1920 })
    } else {
      let imgBuf: ArrayBuffer
      let contentType: string
      if (avatarSource === 'generated') {
        const supabaseHost = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname
        let imgHost: string
        try {
          imgHost = new URL(portraitUrl!).hostname
        } catch {
          throw new HeyGenAvatarError('Invalid avatar image URL', 'provider')
        }
        if (imgHost !== supabaseHost) {
          throw new HeyGenAvatarError('Avatar image must be a project-hosted upload', 'provider')
        }
        const imgRes = await fetch(portraitUrl!, { redirect: 'error', signal: AbortSignal.timeout(30_000) })
        if (!imgRes.ok) throw new HeyGenAvatarError('Could not fetch the avatar image', 'provider')
        const rawType = (imgRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
        contentType = ['image/jpeg', 'image/png', 'image/webp'].includes(rawType) ? rawType : 'image/png'
        imgBuf = await imgRes.arrayBuffer()
      } else {
        // Uploaded photo: download privately via the service role by path.
        const { data: blob, error: dlErr } = await serviceClient.storage
          .from('ai_avatar_uploads')
          .download(uploadPath!)
        if (dlErr || !blob) throw new HeyGenAvatarError('Could not read the uploaded photo', 'provider')
        const rawType = (blob.type || '').toLowerCase()
        contentType = ['image/jpeg', 'image/png', 'image/webp'].includes(rawType) ? rawType : 'image/jpeg'
        imgBuf = await blob.arrayBuffer()
      }
      const imageAssetId = await uploadAsset(imgBuf, contentType)
      await serviceClient.from('ai_avatar_generations')
        .update({ heygen_image_key: imageAssetId })
        .eq('id', rowId)
      videoId = await submitAvatarIV({ imageAssetId, audioAssetId, resolution: AVATAR_RESOLUTION, aspectRatio: AVATAR_ASPECT_RATIO })
    }

    await serviceClient.from('ai_avatar_generations')
      .update({
        status: 'processing',
        external_task_id: videoId,
        processing_started_at: new Date().toISOString(),
      })
      .eq('id', rowId)

    return { id: rowId, status: 'processing' }
  } catch (err) {
    const code = err instanceof HeyGenAvatarError ? err.code : 'retryable'
    const message = err instanceof Error ? err.message : 'HeyGen submission failed'
    await refundAvatarCredits(serviceClient, rowId, userId, credits, `submit failed (${code})`)
    await serviceClient.from('ai_avatar_generations')
      .update({ status: 'failed', error_code: code, error_message: message })
      .eq('id', rowId)

    if (code === 'content_reject') {
      throw new AvatarSubmitError('This avatar photo could not be used. Please pick a clear, front-facing avatar.', 400)
    }
    if (code === 'retryable') {
      throw new AvatarSubmitError('Studio busy — try again shortly.', 429)
    }
    console.error('[avatar-submit] submit failed', { failureClass: code })
    throw new AvatarSubmitError('Avatar generation failed', 502)
  }
}
