/**
 * AI Voice Studio model registry + credit math.
 *
 * Single source of truth for which TTS models the studio offers, their voices,
 * their per-model billing rate, and their input caps. Rates are PER MODEL by
 * design (KTD4 in the plan): ElevenLabs costs ~10x ILMU per character, so a
 * platform-wide constant would either gouge ILMU users or lose money later.
 *
 * Billing unit is WORDS, not seconds — TTS duration is an output, so words are
 * the only unit whose price is visible in the textarea before the user spends.
 * Measured on ilmu-tts-v2: ~153 words/min, so 150 words/credit ≈ 1 credit per
 * minute of audio.
 */

export const ILMU_TTS_MODEL = 'ilmu-tts-v2'

/** Private storage bucket for generated voiceovers (signed-URL access only). */
export const AI_VOICE_BUCKET = 'ai-voice'

export interface VoiceModelVoice {
  /** Provider-native voice id — what the TTS API receives (e.g. 'voice_1'). */
  id: string
  /** Human-readable handle, provider-prefixed; matches voice_samples.slug. */
  slug: string
  label: string
  gender: 'male' | 'female'
}

export interface VoiceModelConfig {
  id: string
  name: string
  provider: 'ilmu'
  /** Words per 1 credit. Charge = max(1, ceil(words / wordsPerCredit)). */
  wordsPerCredit: number
  /** Provider's hard input cap in characters, enforced server-side pre-spend. */
  maxChars: number
  voices: VoiceModelVoice[]
}

export const AI_VOICE_MODELS: Record<string, VoiceModelConfig> = {
  [ILMU_TTS_MODEL]: {
    id: ILMU_TTS_MODEL,
    name: 'ILMU TTS v2',
    provider: 'ilmu',
    wordsPerCredit: 150,
    maxChars: 10_000,
    voices: [
      { id: 'voice_1', slug: 'ilmu-female-1', label: 'Female 1', gender: 'female' },
      { id: 'voice_2', slug: 'ilmu-male-1', label: 'Male 1', gender: 'male' },
      { id: 'voice_3', slug: 'ilmu-male-2', label: 'Male 2', gender: 'male' },
    ],
  },
}

export type VoiceModelId = keyof typeof AI_VOICE_MODELS

/** Row shape of ai_voice_generations as the studio consumes it (API adds audioUrl). */
export interface AiVoiceGeneration {
  id: string
  model: string
  voice_id: string
  input_text: string
  word_count: number
  credits_charged: number
  status: 'pending' | 'processing' | 'completed' | 'failed'
  storage_path: string | null
  duration_sec: number | null
  error_message: string | null
  created_at: string
  completed_at: string | null
  /** Signed URL minted by the API — the bucket is private. */
  audioUrl?: string | null
}

/** A voice with its public preview URL (joined from voice_samples at page load). */
export interface VoiceWithSample extends VoiceModelVoice {
  sampleUrl: string | null
}

export function isValidVoiceModelId(id: string): boolean {
  return id in AI_VOICE_MODELS
}

export function isValidVoiceForModel(modelId: string, voiceId: string): boolean {
  const model = AI_VOICE_MODELS[modelId]
  if (!model) return false
  return model.voices.some((v) => v.id === voiceId)
}

/**
 * Count billable words: whitespace-delimited tokens. Runs of spaces, newlines,
 * and tabs collapse so formatting never inflates the charge.
 */
export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}

/**
 * Credit cost for a generation. Floor of 1 — without it a short generation is
 * free and the endpoint becomes an open TTS API.
 * Throws on an unknown model rather than defaulting a rate.
 */
export function calculateVoiceCreditCost(modelId: string, wordCount: number): number {
  const model = AI_VOICE_MODELS[modelId]
  if (!model) throw new Error(`Unknown voice model: ${modelId}`)
  return Math.max(1, Math.ceil(wordCount / model.wordsPerCredit))
}

/** Provider's input cap for a model. Throws on unknown model. */
export function maxCharsFor(modelId: string): number {
  const model = AI_VOICE_MODELS[modelId]
  if (!model) throw new Error(`Unknown voice model: ${modelId}`)
  return model.maxChars
}
