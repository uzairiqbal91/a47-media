/**
 * Paper-Explainer generation orchestration — the live-spend glue for the paper_explainer format.
 *
 * ISOLATED from the shared UGC submit path (submit-reel.ts) so the live UGC reels are untouched.
 * Two phases split by the contact-sheet gate:
 *   A. runPaperExplainerStills  — VO → estimated beats → cutsheet (U5) → stills (U6) → awaiting_review
 *   B. approvePaperExplainerStills — (user approved) → Seedance hero clips (U7) → generating_assets
 * Ready/failed resolution + the handover reuse the existing reel status route (the clips are stored
 * in broll_generation_ids, faceless-like). Reuses leaf fns; does NOT branch processReelGeneration.
 *
 * Plan: docs/plans/2026-07-03-002-feat-paper-explainer-url-to-video-plan.md (orchestration of U2–U8).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { ElevenLabsProvider, type CharAlignment } from '@/lib/ai/elevenlabs-tts'
import { withAdvisoryLock, hashLockKey } from '@/lib/api/advisory-lock'
import { REEL_VO_BUCKET } from '@/lib/reel/submit-reel'
import { estimateBeats } from '@/lib/ai/reel/estimate-beats'
import { beatsFromTimestamps, stripAudioTags } from '@/lib/ai/reel/beats-from-timestamps'
import { derivePaperCutSheet } from '@/lib/ai/reel/derive-paper-cutsheet'
import { generatePaperStills } from '@/lib/ai/reel/generate-paper-stills'
import { generatePaperClips } from '@/lib/ai/reel/generate-paper-clips'
import type { PaperCutSheet } from '@/lib/ai/reel/paper-cutsheet'

const REEL_ASPECT_RATIO = '9:16'

/** One paper-explainer job per user at a time (mirrors the reel in-flight guard, own set). */
const inFlight = new Set<string>()
export class PaperInFlightError extends Error {
  status = 409
  constructor() { super('A paper-explainer is already generating for this account. Please wait.') }
}

export interface StartPaperExplainerInput {
  userId: string
  script: string
  sourceUrl: string
  /** custom ElevenLabs voice id (our-account) — paper-explainer uses a pasted id, not a slug. */
  elevenlabsVoiceId: string
  /** article title for the cutsheet meta (best-effort). */
  title: string
  serviceClient: SupabaseClient
}

function kebab(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 60) || 'paper-explainer'
}

/** Insert the pending paper_explainer row (status 'deriving') + claim the in-flight guard. Fast. */
export async function createPaperExplainerPending(input: StartPaperExplainerInput): Promise<{ id: string }> {
  if (inFlight.has(input.userId)) throw new PaperInFlightError()
  inFlight.add(input.userId)

  const { data, error } = await input.serviceClient
    .from('ugc_reels')
    .insert({
      publisher_id: input.userId,
      reel_format: 'paper_explainer',
      script: input.script,
      source_url: input.sourceUrl,
      aspect_ratio: REEL_ASPECT_RATIO,
      status: 'deriving',
    })
    .select('id')
    .single()
  if (error || !data) {
    inFlight.delete(input.userId)
    throw new Error(`Could not start paper-explainer: ${error?.message ?? 'no row'}`)
  }
  return { id: data.id as string }
}

/**
 * ElevenLabs v3 VO (direct voice id) with per-character timestamps → upload WAV.
 * Returns the path, the TRUE fractional duration (last char end), the alignment, and the exact
 * string sent to TTS (needed to map beats offset-accurately). The script may carry v3 audio tags.
 */
async function synthPaperVoiceover(input: {
  serviceClient: SupabaseClient
  userId: string
  reelId: string
  script: string
  elevenlabsVoiceId: string
}): Promise<{ voiceAudioPath: string; durationS: number; alignment: CharAlignment; preparedText: string }> {
  const tts = new ElevenLabsProvider()
  const preparedText = tts.prepareText(input.script) // keeps [audio tags]; strips (paren) cues
  const { wav, alignment, durationS } = await tts.synthesizeWithTimestamps(preparedText, input.elevenlabsVoiceId)

  const voiceAudioPath = `${input.userId}/paper-vo/${input.reelId}.wav`
  const { error } = await input.serviceClient.storage
    .from(REEL_VO_BUCKET)
    .upload(voiceAudioPath, Buffer.from(wav), { contentType: 'audio/wav', upsert: true })
  if (error) throw new Error(`Voiceover upload failed: ${error.message}`)
  return { voiceAudioPath, durationS, alignment, preparedText }
}

/** Phase A — runs in after(): VO → beats → cutsheet → stills → awaiting_review. Never rethrows. */
export async function runPaperExplainerStills(reelId: string, input: StartPaperExplainerInput): Promise<void> {
  const { userId, script, elevenlabsVoiceId, title, serviceClient } = input
  try {
    const { voiceAudioPath, durationS, alignment, preparedText } = await synthPaperVoiceover({ serviceClient, userId, reelId, script, elevenlabsVoiceId })
    await serviceClient.from('ugc_reels').update({ voice_audio_path: voiceAudioPath, status: 'generating_assets' }).eq('id', reelId)

    // Real per-character timing → exact beats; estimate-beats is only the fallback if alignment is empty.
    let beats = beatsFromTimestamps(preparedText, alignment, durationS)
    if (beats.length === 0) beats = estimateBeats(stripAudioTags(script), durationS)
    // The cutsheet plans visuals from the SPOKEN words — strip audio tags so they never leak into overlays.
    const cutSheet = await derivePaperCutSheet({ script: stripAudioTags(script), beats, totalDurationS: durationS, title, slug: kebab(title), voFile: voiceAudioPath })

    const { stills, warnings } = await generatePaperStills({ cutSheet, publisherId: userId, serviceClient })
    const stillsByCutId: Record<string, string> = Object.fromEntries(stills.map((s) => [s.cutId, s.url]))
    // Stamp each cut's still (resolving reuseStill) and hold for the contact-sheet review.
    cutSheet.cuts = cutSheet.cuts.map((c) => ({ ...c, stillUrl: stillsByCutId[c.reuseStill ?? c.id] ?? null }))

    await serviceClient.from('ugc_reels').update({ reel_spec: cutSheet, warnings, status: 'awaiting_review' }).eq('id', reelId)
  } catch (err) {
    await markFailed(serviceClient, reelId, err)
  } finally {
    inFlight.delete(userId)
  }
}

/**
 * Phase B — after the user approves the contact sheet: Seedance hero clips → generating_assets.
 *
 * Serialized by a row-lease advisory lock keyed on the reel id: a double-click sends two approve
 * requests that both pass the route's `status==='awaiting_review'` check and both schedule this,
 * but only one acquires the lease and spends. The other gets `{acquired:false}` (a no-op — NOT a
 * failure, so it must never mark the reel failed) or, once serialized behind the first, re-reads
 * `status !== 'awaiting_review'` and returns. Without this, both submit a full Seedance batch =
 * double charge, and the second `broll_generation_ids` write orphans the first batch's clips.
 */
export async function approvePaperExplainerStills(reelId: string, userId: string, serviceClient: SupabaseClient): Promise<void> {
  await withAdvisoryLock(serviceClient, hashLockKey(`reel-approve:${reelId}`), async () => {
    try {
      const { data: reel } = await serviceClient
        .from('ugc_reels')
        .select('reel_spec, status, publisher_id')
        .eq('id', reelId)
        .maybeSingle()
      if (!reel || reel.publisher_id !== userId) throw new Error('Reel not found')
      if (reel.status !== 'awaiting_review') return // idempotent — already past the gate
      const cutSheet = reel.reel_spec as PaperCutSheet | null
      if (!cutSheet) throw new Error('No cutsheet to render')

      const stillsByCutId: Record<string, string> = Object.fromEntries(
        cutSheet.cuts.filter((c) => c.stillUrl).map((c) => [c.id, c.stillUrl as string]),
      )
      const { clips, warnings } = await generatePaperClips({ cutSheet, stillsByCutId, publisherId: userId, serviceClient })

      const clipByCutId = new Map(clips.map((c) => [c.cutId, c.generationId]))
      cutSheet.cuts = cutSheet.cuts.map((c) => ({ ...c, clipGenerationId: clipByCutId.get(c.id) ?? c.clipGenerationId ?? null }))

      await serviceClient
        .from('ugc_reels')
        .update({
          reel_spec: cutSheet,
          broll_generation_ids: clips.map((c) => c.generationId), // reuse the reel status resolver (faceless-like)
          warnings,
          status: 'generating_assets',
        })
        .eq('id', reelId)
    } catch (err) {
      await markFailed(serviceClient, reelId, err)
    }
  })
}

async function markFailed(serviceClient: SupabaseClient, reelId: string, err: unknown): Promise<void> {
  const message = err instanceof Error ? err.message : 'Paper-explainer generation failed'
  // This is the last line of defense — if it throws (transient Supabase/network blip), the
  // rejection would escape the unawaited after() as an unhandled rejection and leave the reel
  // stuck non-terminal. Swallow + log loudly so a failed status-write can never strand the row.
  try {
    await serviceClient.from('ugc_reels').update({ status: 'failed', error_message: message.slice(0, 300) }).eq('id', reelId)
  } catch (writeErr) {
    console.error('[reels/paper] FAILED to mark reel failed:', reelId, writeErr instanceof Error ? writeErr.message : writeErr)
  }
}
