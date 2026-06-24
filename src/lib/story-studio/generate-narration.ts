import type { SupabaseClient } from '@supabase/supabase-js'
import { synthesizeSpeech, type QwenTTSVoice } from '@/lib/ai/dashscope-tts'
import { chunkTextForTTS, concatenateWavBuffers } from '@/lib/ai/audio-utils'
import {
  LANGUAGE_LABELS, DEFAULT_NARRATION_VOICE,
  type DramaSubgenre, type StoryGenre, type StoryLanguage, type NarrationVoice,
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

/** Per-genre tone instruction for the instruct TTS model. */
export function narrationTone(genre: StoryGenre | undefined, subGenre: DramaSubgenre | null): string {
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

/** Generate (or regenerate) voiceover for every scene in an episode that has a script. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function generateEpisodeNarration(serviceClient: SupabaseClient<any>, userId: string, episodeId: string): Promise<NarrationResult[]> {
  const { data: ep } = await serviceClient
    .from('story_episodes')
    .select('id, story_projects(narration_voice, language, genre, sub_genre)')
    .eq('id', episodeId)
    .single()
  const proj = Array.isArray(ep?.story_projects) ? ep?.story_projects[0] : ep?.story_projects
  // narration_voice is unconstrained jsonb (service-role / direct writes bypass
  // the PATCH zod schema), so guard the voiceId rather than blindly trusting it —
  // a missing/empty id falls back to the default narrator.
  const rawVoiceId = (proj?.narration_voice as NarrationVoice | null)?.voiceId
  const voice = ((typeof rawVoiceId === 'string' && rawVoiceId.trim()) ? rawVoiceId : DEFAULT_NARRATION_VOICE.voiceId) as QwenTTSVoice
  const language = LANGUAGE_LABELS[(proj?.language as StoryLanguage) ?? 'en'] ?? 'English'
  const instructions = narrationTone(proj?.genre as StoryGenre | undefined, (proj?.sub_genre as DramaSubgenre | null) ?? null)

  // Recover from a prior run killed mid-loop (Vercel maxDuration): scenes left
  // in 'generating' would otherwise show in-progress forever. Reset them so this
  // run reprocesses them cleanly. (Concurrency is already serialized by the
  // route's advisory lock, so this can't clobber a live sibling run.)
  await serviceClient.from('story_scenes')
    .update({ narration_status: 'none' })
    .eq('episode_id', episodeId)
    .eq('narration_status', 'generating')

  const { data: scenes } = await serviceClient
    .from('story_scenes')
    .select('id, script_text')
    .eq('episode_id', episodeId)
    .order('scene_number')

  const results: NarrationResult[] = []
  for (const scene of scenes ?? []) {
    if (!scene.script_text?.trim()) continue
    await serviceClient.from('story_scenes').update({ narration_status: 'generating' }).eq('id', scene.id)
    try {
      // chunk long scripts so TTS never rejects an over-length request, then
      // concatenate the per-chunk WAVs into one continuous scene narration.
      const chunks = chunkTextForTTS(scene.script_text, TTS_CHUNK_SIZE)
      const parts: ArrayBuffer[] = []
      for (const chunk of chunks) {
        const { audioBuffer } = await synthesizeSpeech({ text: chunk, voice, language, instructions })
        parts.push(audioBuffer)
      }
      const audioBuffer = parts.length > 1 ? concatenateWavBuffers(parts) : parts[0]
      const storagePath = `${userId}/story-narration/${scene.id}.wav`
      const { error: upErr } = await serviceClient.storage
        .from(BUCKET)
        .upload(storagePath, Buffer.from(audioBuffer), { contentType: 'audio/wav', upsert: true })
      if (upErr) throw upErr
      const audioUrl = serviceClient.storage.from(BUCKET).getPublicUrl(storagePath).data.publicUrl
      await serviceClient.from('story_scenes')
        .update({ narration_audio_url: audioUrl, narration_storage_path: storagePath, narration_status: 'ready' })
        .eq('id', scene.id)
      results.push({ sceneId: scene.id, status: 'ready', audioUrl })
    } catch (err) {
      console.error('[story-studio] narration failed for scene', scene.id, err)
      await serviceClient.from('story_scenes').update({ narration_status: 'failed' }).eq('id', scene.id)
      results.push({ sceneId: scene.id, status: 'failed' })
    }
  }
  return results
}
