import type { SupabaseClient } from '@supabase/supabase-js'
import { synthesizeSpeech, type QwenTTSVoice } from '@/lib/ai/dashscope-tts'
import { chunkTextForTTS, concatenateWavBuffers } from '@/lib/ai/audio-utils'
import { callOpenRouter, HAIKU_MODEL } from '@/lib/ai/openrouter'
import { deliveryInstruction } from '@/lib/story-studio/emotion'
import { createFilterBudget, filterAtSeam } from '@/lib/content/slop/seam'
import { ceilingFor } from '@/lib/content/slop/seam-ceilings'
import {
  LANGUAGE_LABELS, DEFAULT_NARRATION_VOICE, beatSheetSchema,
  type DramaSubgenre, type StoryGenre, type StoryLanguage, type NarrationVoice, type StoryValence,
} from '@/types/story-studio'

// Voiceover narration: TTS each scene's spoken script (Qwen3-TTS instruct via
// DashScope), host the WAV in Supabase, and stamp the URL on the scene. This is
// the continuous-audio "connective tissue" that makes the assembled cut flow; its
// URL is later referenced by the agent-handover assembly prompt. Runs on Vercel
// (no VPS) — only cheap TTS + a storage upload.

const BUCKET = 'ai_videos' // public; same bucket the shot clips live in
// Qwen3-TTS rejects very long text in a single request — scenes over ~500 chars
// were failing. Split on sentence boundaries and concatenate the WAV chunks.
const TTS_CHUNK_SIZE = 500

// Fit enforcement: narration must fit WITHIN the scene's video length — we NEVER
// speed up / slow down the audio (or the video). If the spoken take overruns, we
// shorten the SCRIPT (same meaning) and re-voice, up to a few times.
const FIT_TOLERANCE_SEC = 0.4      // grace before we consider it "over"
const FIT_MAX_ATTEMPTS = 2         // re-voice attempts after shortening
const TTS_WORDS_PER_SEC = 2.3      // measured spoken rate (with dramatic pauses)

/** Duration (seconds) of a WAV buffer, read from its fmt byteRate + data size. */
function wavDurationSec(buf: ArrayBuffer): number {
  const dv = new DataView(buf)
  let off = 12, byteRate = 0, dataSize = 0
  while (off + 8 <= buf.byteLength) {
    const id = String.fromCharCode(dv.getUint8(off), dv.getUint8(off + 1), dv.getUint8(off + 2), dv.getUint8(off + 3))
    const sz = dv.getUint32(off + 4, true)
    // ByteRate is at fmt-data offset 8 → off+16 (off+8 AudioFormat, off+10
    // NumChannels, off+12 SampleRate, off+16 ByteRate). Reading off+12
    // (SampleRate) inflated duration by blockAlign (~2x mono 16-bit), so the
    // fit loop almost never accepted a take and every scene needlessly re-voiced.
    if (id === 'fmt ') byteRate = dv.getUint32(off + 16, true)
    if (id === 'data') { dataSize = sz; break }
    off += 8 + sz + (sz % 2)
  }
  return byteRate > 0 ? dataSize / byteRate : 0
}

/** TTS one scene's full script (chunked for the length limit) → one WAV buffer. */
async function synthesizeScene(script: string, voice: QwenTTSVoice, language: string, instructions: string): Promise<ArrayBuffer> {
  const chunks = chunkTextForTTS(script, TTS_CHUNK_SIZE)
  const parts: ArrayBuffer[] = []
  for (const chunk of chunks) {
    const { audioBuffer } = await synthesizeSpeech({ text: chunk, voice, language, instructions })
    parts.push(audioBuffer)
  }
  return parts.length > 1 ? concatenateWavBuffers(parts) : parts[0]
}

/** Rewrite a narration line shorter so it fits `targetSec`, preserving meaning. */
async function shortenNarration(script: string, targetSec: number, currentSec: number, language: string): Promise<string | null> {
  const targetWords = Math.max(6, Math.round(targetSec * TTS_WORDS_PER_SEC * 0.9))
  const system = `You tighten voiceover narration so it fits a fixed time slot. The line below is spoken aloud; it currently runs about ${currentSec.toFixed(1)} seconds but MUST be speakable within ${targetSec.toFixed(1)} seconds. Rewrite it to about ${targetWords} words or fewer. PRESERVE the exact meaning, facts, names, and emotional tone — do NOT add, remove, or change what is said; only make it more concise (shorter phrasing, cut filler and redundancy). Keep it in ${language}. The audio is never sped up to compensate, so brevity is the only lever. Return ONLY the rewritten narration text — no quotes, labels, or commentary.`
  try {
    const out = (await callOpenRouter(system, script, { model: HAIKU_MODEL, temperature: 0.4, maxTokens: 600 })).trim()
    return out.length > 0 ? out : null
  } catch (e) {
    console.error('[story-studio] narration shorten failed:', e)
    return null
  }
}

/**
 * Tone instruction for the instruct TTS model. The genre/sub-genre set the base
 * register; an optional per-scene `emotion` (mood + intensity, from the beat)
 * appends an explicit delivery instruction so a grief scene is voiced slow and
 * heavy while a panic scene is fast and clipped (Phase 2).
 */
export function narrationTone(
  genre: StoryGenre | undefined,
  subGenre: DramaSubgenre | null,
  emotion?: { mood?: string | null; intensity?: number | null; valence?: StoryValence | null },
): string {
  const base = baseTone(genre, subGenre)
  const delivery = deliveryInstruction(emotion?.mood, emotion?.intensity, emotion?.valence)
  return delivery ? `${base} Delivery for THIS scene: ${delivery}` : base
}

function baseTone(genre: StoryGenre | undefined, subGenre: DramaSubgenre | null): string {
  if (genre === 'fictional_drama') {
    const map: Partial<Record<DramaSubgenre, string>> = {
      revenge: 'tense, gritty, simmering — building to triumph',
      ceo_romance: 'warm, charged, intimate',
      contract_marriage: 'wry, guarded, slow-thawing',
      rebirth: 'knowing, urgent, dramatic-irony weight',
      hidden_identity: 'restrained, with quiet power underneath',
      supernatural: 'mysterious, fated, atmospheric',
      werewolf_fated: 'primal, possessive, fated intensity',
      secret_baby: 'aching, secret-laden, tender',
      second_chance: 'rueful, hopeful, earned warmth',
      enemies_to_lovers: 'sharp, combative, crackling tension',
      transmigration: 'wide-eyed, scheming, fish-out-of-water',
      thriller: 'taut, dread-soaked, ticking-clock',
    }
    const mood = (subGenre && map[subGenre]) || 'dramatic, emotionally engaged'
    return `Cinematic short-drama voiceover narration. Mood: ${mood}. Trailer pacing with deliberate pauses; first-person where the script is first-person.`
  }
  if (genre === 'ugc_ad') return 'Upbeat, authentic, conversational creator voiceover — natural and energetic.'
  return 'Clear, confident, polished brand-story narration.'
}

export interface NarrationResult { sceneId: string; status: 'ready' | 'failed'; audioUrl?: string }

/**
 * Generate (or regenerate) voiceover for an episode's scripted scenes. Pass
 * `sceneIds` to voice only a subset (e.g. only the un-voiced scenes, or one
 * re-scripted scene); omit to voice them all.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function generateEpisodeNarration(serviceClient: SupabaseClient<any>, userId: string, episodeId: string, sceneIds?: string[]): Promise<NarrationResult[]> {
  const { data: ep } = await serviceClient
    .from('story_episodes')
    .select('id, beat_sheet, story_projects(narration_voice, language, genre, sub_genre)')
    .eq('id', episodeId)
    .single()
  const proj = Array.isArray(ep?.story_projects) ? ep?.story_projects[0] : ep?.story_projects
  const genre = proj?.genre as StoryGenre | undefined
  const subGenre = (proj?.sub_genre as DramaSubgenre | null) ?? null
  // Per-scene emotion (mood + intensity) from the beat sheet — scene_number maps
  // 1:1 to beatNumber. Lets the TTS delivery match each scene's feeling.
  const parsedSheet = beatSheetSchema.safeParse(ep?.beat_sheet)
  const beatByNumber = new Map<number, { mood?: string | null; intensity?: number | null; valence?: StoryValence | null }>()
  if (parsedSheet.success) {
    for (const b of parsedSheet.data.beats) beatByNumber.set(b.beatNumber, { mood: b.mood ?? null, intensity: b.emotionalIntensity, valence: b.valence ?? null })
  }
  // narration_voice is unconstrained jsonb (service-role / direct writes bypass
  // the PATCH zod schema), so guard the voiceId rather than blindly trusting it —
  // a missing/empty id falls back to the default narrator.
  const rawVoiceId = (proj?.narration_voice as NarrationVoice | null)?.voiceId
  const voice = ((typeof rawVoiceId === 'string' && rawVoiceId.trim()) ? rawVoiceId : DEFAULT_NARRATION_VOICE.voiceId) as QwenTTSVoice
  const language = LANGUAGE_LABELS[(proj?.language as StoryLanguage) ?? 'en'] ?? 'English'

  // Recover from a prior run killed mid-loop (Vercel maxDuration): scenes left
  // in 'generating' would otherwise show in-progress forever. Reset them so this
  // run reprocesses them cleanly. (Concurrency is already serialized by the
  // route's advisory lock, so this can't clobber a live sibling run.)
  await serviceClient.from('story_scenes')
    .update({ narration_status: 'none' })
    .eq('episode_id', episodeId)
    .eq('narration_status', 'generating')

  let scenesQuery = serviceClient
    .from('story_scenes')
    .select('id, scene_number, script_text, slop_filter')
    .eq('episode_id', episodeId)
  if (sceneIds && sceneIds.length > 0) scenesQuery = scenesQuery.in('id', sceneIds)
  const { data: scenes, error: scenesError } = await scenesQuery.order('scene_number')
  // The error was destructured away. `slop_filter` is hand-run DDL (all `story_*` DDL is), so on any
  // environment where the migration has not landed PostgREST answers 42703 with `data: null` — the
  // loop below then iterated zero times and the function returned "narration generated, nothing to
  // do". A missing column has to be loud, or the manual-run deploy-order contract is unobservable.
  if (scenesError) {
    throw new Error(`story_scenes select failed (has 20260804_story_scenes_slop_filter_marker.sql been applied?): ${scenesError.message}`)
  }

  // Per-scene video budget = sum of that scene's shot durations. Narration must
  // fit within it (we never time-stretch audio). Null when a scene has no shots
  // yet → can't enforce a fit, so we just voice the script as written.
  const { data: shotRows } = await serviceClient
    .from('story_shots')
    .select('scene_id, duration_sec')
    .eq('episode_id', episodeId)
  const sceneBudgetSec = new Map<string, number>()
  for (const sh of shotRows ?? []) {
    sceneBudgetSec.set(sh.scene_id, (sceneBudgetSec.get(sh.scene_id) ?? 0) + (sh.duration_sec ?? 0))
  }

  // ENG-126 R26 — ONE rewrite allowance for the EPISODE, not one per scene.
  //
  // The cap is per PIECE and an episode is one piece with N scenes. Created per call, a 20-scene
  // episode re-armed 5 rewrites twenty times with no wall clock at all, inside a route whose 300s
  // `maxDuration` is a hard kill rather than a graceful stop — and the loop also runs TTS synthesis
  // and a shorten-to-fit loop per scene. Same fix already applied at the carousel, podcast and
  // agent-video seams; this loop was missed.
  const episodeFilterBudget = createFilterBudget(ceilingFor('story-studio-script').residualBudgetMs)

  const results: NarrationResult[] = []
  for (const scene of scenes ?? []) {
    if (!scene.script_text?.trim()) continue
    await serviceClient.from('story_scenes').update({ narration_status: 'generating' }).eq('id', scene.id)
    try {
      const budget = sceneBudgetSec.get(scene.id) ?? null
      // per-scene delivery from this scene's beat emotion (Phase 2)
      const instructions = narrationTone(genre, subGenre, beatByNumber.get(scene.scene_number))
      let script = scene.script_text

      // ENG-126 U8 — filter the scene script BEFORE synthesis and BEFORE the fit loop below.
      //
      // Order is load-bearing in both directions. Filtering AFTER synthesis would voice the
      // unfiltered line; filtering after the FIT LOOP can lengthen a line back past the shot budget
      // the loop just enforced, and R17 forbids re-running the filter to recover it. The fit loop's
      // own shortening is outside R9's scope — it is a production constraint, not a style edit.
      //
      // Spoken rule set: no reader-only rule is present to fire, so nothing here can change a line
      // in a way a listener could not hear.
      const filtered = await filterAtSeam(script, {
        seam: 'story-studio-script',
        surface: 'spoken',
        workspaceId: null,
        client: serviceClient as unknown as SupabaseClient,
        metadata: scene.slop_filter,
        disclaimerTexts: [],
        outletNames: [],
        budget: episodeFilterBudget,
      })
      if (filtered.changed) script = filtered.text

      let audioBuffer = await synthesizeScene(script, voice, language, instructions)

      // Fit loop: if the take overruns the scene, shorten the SCRIPT (preserving
      // meaning) and re-voice — never speed the audio. Bounded; uses the shortest.
      if (budget && budget > 0) {
        for (let attempt = 0; attempt < FIT_MAX_ATTEMPTS; attempt++) {
          const dur = wavDurationSec(audioBuffer)
          if (dur <= budget + FIT_TOLERANCE_SEC) break // fits
          const shorter = await shortenNarration(script, budget, dur, language)
          if (!shorter || shorter.length >= script.length) break // no usable improvement
          script = shorter
          audioBuffer = await synthesizeScene(script, voice, language, instructions)
        }
      }

      const storagePath = `${userId}/story-narration/${scene.id}.wav`
      const { error: upErr } = await serviceClient.storage
        .from(BUCKET)
        .upload(storagePath, Buffer.from(audioBuffer), { contentType: 'audio/wav', upsert: true })
      if (upErr) throw upErr
      const audioUrl = serviceClient.storage.from(BUCKET).getPublicUrl(storagePath).data.publicUrl

      // Persist the shortened script (direct update — no cascade restale; the
      // displayed script must match the audio we just produced).
      const sceneUpdate: Record<string, unknown> = {
        narration_audio_url: audioUrl, narration_storage_path: storagePath, narration_status: 'ready',
      }
      if (script !== scene.script_text) sceneUpdate.script_text = script
      // ENG-126 R17 — the marker goes in the SAME update as the text it certifies.
      //
      // It used to be written immediately after filtering, ~30 lines and three failure points
      // earlier: `synthesizeScene`, the shorten-to-fit loop, and the storage upload all throw, and
      // the catch below sets `narration_status: 'failed'` without clearing it. So a TTS timeout left
      // the row saying "this scene was filtered" about a `script_text` that was never filtered, and
      // the retry read the marker, returned 're-entry', and voiced the unfiltered line — permanently.
      // Marker and artifact are now atomic, and a failure before this point leaves the row unmarked
      // so the retry re-filters.
      if (filtered.skipped === null) sceneUpdate.slop_filter = filtered.metadata as Record<string, unknown>
      await serviceClient.from('story_scenes').update(sceneUpdate).eq('id', scene.id)
      results.push({ sceneId: scene.id, status: 'ready', audioUrl })
    } catch (err) {
      console.error('[story-studio] narration failed for scene', scene.id, err)
      await serviceClient.from('story_scenes').update({ narration_status: 'failed' }).eq('id', scene.id)
      results.push({ sceneId: scene.id, status: 'failed' })
    }
  }
  return results
}
