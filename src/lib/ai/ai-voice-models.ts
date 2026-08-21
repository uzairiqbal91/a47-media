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
/** Exact Singapore-compatible Qwen model used for every curated DashScope stock voice. */
export const DASHSCOPE_FLASH_TTS_MODEL = 'qwen3-tts-flash'

/** Private storage bucket for generated voiceovers (signed-URL access only). */
export const AI_VOICE_BUCKET = 'ai-voice'
/** Mirrors the bucket's 25 MiB hard limit so oversized provider output never reaches upload. */
export const AI_VOICE_MAX_OUTPUT_BYTES = 25 * 1_024 * 1_024

/** Shared by the route's pre-debit validation and the synthesis adapter's defense in depth. */
export const STUDIO_CLONE_LIMITS = {
  maxInputChars: 6_000,
  chunkChars: 500,
  maxChunks: 10,
  // One MiB below the bucket limit so WAV assembly/upload retains headroom.
  maxOutputBytes: 24 * 1_024 * 1_024,
} as const

/**
 * Wall-clock the route may spend INSIDE the provider call, and the reason it is
 * smaller than the route's own ceiling.
 *
 * `/api/ai-voice` declares `maxDuration = 300`. Credits are deducted BEFORE the
 * provider call and returned only by the `catch` in that same handler — so if the
 * platform kills the invocation, the refund never runs and the charge is stranded
 * with nothing to reclaim it. The provider call must therefore end early enough
 * that the refund still fits, which is the repo convention in
 * `docs/solutions/conventions/a-budget-checked-between-awaits-does-not-bound-the-call.md`.
 *
 * 60s of headroom covers, generously: auth + validation + row insert + deduct
 * (~2s), the upload of up to ~10MB (~5s), the finalize UPDATE + signed URL (~2s),
 * and on the error path the refund RPC + failed-row write (~3s).
 */
export const ROUTE_MAX_DURATION_S = 300
export const SYNTHESIS_BUDGET_MS = 240_000

/**
 * Minimum time that must remain after the provider call for the refund to land.
 *
 * This is the number the whole design turns on, so it is named rather than left
 * implicit in the gap between the two constants above — a test asserts the gap is
 * at least this, which is what stops someone raising the budget to 295s and
 * quietly re-opening the stranded-charge window.
 */
export const REFUND_HEADROOM_MS = 45_000

/**
 * Safety margin on the speed measurement below.
 *
 * `realtimeFactor` is ONE measurement of ONE clip. Treating it as exact would put
 * the advertised input cap right on the deadline, where ordinary variance turns a
 * valid script into a timeout. The margin buys the cap back off that edge.
 */
const SYNTHESIS_SAFETY_MARGIN = 1.45

/**
 * Anti-abuse floor for billing: the fewest characters that may count as one word.
 *
 * Deliberately NOT `charsPerWord`. That constant is a timing measurement (English,
 * ~6) and reusing it as a billing floor silently repriced every language whose
 * words are longer than English's: measured on Bahasa Melayu prose — this model's
 * headline language — a 605-word script billed 1,036 words, a 40% overcharge, on a
 * page whose own header promises "1 credit ≈ 1 minute of speech (150 words)".
 *
 * 12 is chosen to sit above the longest real prose we measured (BM ~10.3 chars per
 * word including the space, English news register ~11) so the floor NEVER binds on
 * genuine writing, while still catching the case it exists for: a script with no
 * whitespace at all, which would otherwise be one word for a full-length synthesis.
 */
const MIN_CHARS_PER_BILLABLE_WORD = 12

export type StockVoiceProvider = 'ilmu' | 'dashscope'

export type VoiceGroup =
  | 'malaysian-local'
  | 'news-documentary'
  | 'warm-conversational'
  | 'international-character'

export interface VoiceModelVoice {
  /** Provider-native voice id — what the TTS API receives (e.g. 'voice_1'). */
  id: string
  /** Human-readable handle, provider-prefixed; matches voice_samples.slug. */
  slug: string
  label: string
  gender: 'male' | 'female'
  provider: StockVoiceProvider
  providerLabel: string
  languageOrCharacter: string
  characteristics: string
  group: VoiceGroup
  bestFor: readonly [string, string]
}

export interface VoiceModelConfig {
  id: string
  name: string
  provider: StockVoiceProvider
  /** Only available models may reach the Studio picker, API, billing, or synthesis. */
  available: boolean
  /** Words per 1 credit. Charge = max(1, ceil(words / wordsPerCredit)). */
  wordsPerCredit: number | null
  /** Provider model sent to synthesis; it is intentionally independent of legacy routing. */
  providerModel: string
  outputFormat: 'mp3' | 'wav'
  supportsInstructions: boolean
  /**
   * Provider's OWN hard input cap in characters. This is the vendor's limit, not
   * ours — the cap the route enforces is `maxCharsFor()`, which is the smaller of
   * this and what the synthesis budget can actually finish.
   */
  providerMaxChars: number
  /** Measured: audio seconds produced per wall-clock second of generation. */
  realtimeFactor: number
  /** Measured speaking rate of the synthesised audio. */
  wordsPerMinute: number
  /** Measured average characters per word, including the trailing space. */
  charsPerWord: number
  voices: VoiceModelVoice[]
}

export const AI_VOICE_MODELS: Record<string, VoiceModelConfig> = {
  [ILMU_TTS_MODEL]: {
    id: ILMU_TTS_MODEL,
    name: 'ILMU TTS v2',
    provider: 'ilmu',
    available: true,
    wordsPerCredit: 150,
    providerModel: ILMU_TTS_MODEL,
    outputFormat: 'mp3',
    supportsInstructions: false,
    providerMaxChars: 10_000,
    // Measured on ilmu-tts-v2 2026-08-03: a 7.2s clip generated in ~3s.
    realtimeFactor: 2.4,
    wordsPerMinute: 153,
    charsPerWord: 6,
    voices: [
      {
        id: 'voice_1', slug: 'ilmu-female-1', label: 'Malaysian Female', gender: 'female',
        provider: 'ilmu', providerLabel: 'ILMU',
        languageOrCharacter: 'Bahasa Melayu, English, and code-switched Manglish',
        characteristics: 'A natural Malaysian female voice.',
        group: 'malaysian-local', bestFor: ['News', 'Explainers'],
      },
      {
        id: 'voice_2', slug: 'ilmu-male-1', label: 'Malaysian Male', gender: 'male',
        provider: 'ilmu', providerLabel: 'ILMU',
        languageOrCharacter: 'Bahasa Melayu, English, and code-switched Manglish',
        characteristics: 'A natural Malaysian male voice.',
        group: 'malaysian-local', bestFor: ['News', 'Explainers'],
      },
      {
        id: 'voice_3', slug: 'ilmu-male-2', label: 'Malaysian Male — Light', gender: 'male',
        provider: 'ilmu', providerLabel: 'ILMU',
        languageOrCharacter: 'Bahasa Melayu, English, and code-switched Manglish',
        characteristics: 'A lighter-tone Malaysian male voice.',
        group: 'malaysian-local', bestFor: ['Explainers', 'Conversational'],
      },
    ],
  },
  [DASHSCOPE_FLASH_TTS_MODEL]: {
    id: DASHSCOPE_FLASH_TTS_MODEL,
    name: 'DashScope Qwen Flash',
    provider: 'dashscope',
    // The account-linked billing measurement is still pending. Keep this model
    // discoverable for administrative catalogue checks, but unavailable everywhere
    // that could bill or synthesize until a measured rate is approved.
    available: false,
    wordsPerCredit: null,
    providerModel: DASHSCOPE_FLASH_TTS_MODEL,
    outputFormat: 'wav',
    supportsInstructions: false,
    providerMaxChars: 600,
    // These timing values are unused while unavailable and must not be treated as calibration.
    realtimeFactor: 1,
    wordsPerMinute: 150,
    charsPerWord: 6,
    voices: [
      {
        id: 'Neil', slug: 'dashscope-neil', label: 'Neil', gender: 'male',
        provider: 'dashscope', providerLabel: 'DashScope Qwen', languageOrCharacter: 'English',
        characteristics: 'Professional news anchor.', group: 'news-documentary', bestFor: ['News', 'Explainers'],
      },
      {
        id: 'Arthur', slug: 'dashscope-arthur', label: 'Arthur', gender: 'male',
        provider: 'dashscope', providerLabel: 'DashScope Qwen', languageOrCharacter: 'English',
        characteristics: 'Earthy, time-worn storyteller.', group: 'news-documentary', bestFor: ['Storytelling', 'Documentaries'],
      },
      {
        id: 'Eldric Sage', slug: 'dashscope-eldric-sage', label: 'Eldric Sage', gender: 'male',
        provider: 'dashscope', providerLabel: 'DashScope Qwen', languageOrCharacter: 'English',
        characteristics: 'Calm, wise elder.', group: 'news-documentary', bestFor: ['Documentaries', 'Storytelling'],
      },
      {
        id: 'Kai', slug: 'dashscope-kai', label: 'Kai', gender: 'male',
        provider: 'dashscope', providerLabel: 'DashScope Qwen', languageOrCharacter: 'English',
        characteristics: 'Soothing and measured.', group: 'news-documentary', bestFor: ['Explainers', 'Documentaries'],
      },
      {
        id: 'Cherry', slug: 'dashscope-cherry', label: 'Cherry', gender: 'female',
        provider: 'dashscope', providerLabel: 'DashScope Qwen', languageOrCharacter: 'English',
        characteristics: 'Sunny, friendly, and natural.', group: 'warm-conversational', bestFor: ['Conversational', 'Explainers'],
      },
      {
        id: 'Ethan', slug: 'dashscope-ethan', label: 'Ethan', gender: 'male',
        provider: 'dashscope', providerLabel: 'DashScope Qwen', languageOrCharacter: 'English',
        characteristics: 'Warm and energetic.', group: 'warm-conversational', bestFor: ['Conversational', 'Explainers'],
      },
      {
        id: 'Serena', slug: 'dashscope-serena', label: 'Serena', gender: 'female',
        provider: 'dashscope', providerLabel: 'DashScope Qwen', languageOrCharacter: 'English',
        characteristics: 'Gentle young woman.', group: 'warm-conversational', bestFor: ['Conversational', 'Storytelling'],
      },
      {
        id: 'Maia', slug: 'dashscope-maia', label: 'Maia', gender: 'female',
        provider: 'dashscope', providerLabel: 'DashScope Qwen', languageOrCharacter: 'English',
        characteristics: 'Intellect and gentleness.', group: 'warm-conversational', bestFor: ['Explainers', 'Storytelling'],
      },
      {
        id: 'Aiden', slug: 'dashscope-aiden', label: 'Aiden', gender: 'male',
        provider: 'dashscope', providerLabel: 'DashScope Qwen', languageOrCharacter: 'American English character',
        characteristics: 'An American-English young man.', group: 'international-character', bestFor: ['Storytelling', 'Conversational'],
      },
      {
        id: 'Andre', slug: 'dashscope-andre', label: 'Andre', gender: 'male',
        provider: 'dashscope', providerLabel: 'DashScope Qwen', languageOrCharacter: 'English character',
        characteristics: 'Magnetic, natural, and steady.', group: 'international-character', bestFor: ['Storytelling', 'Conversational'],
      },
      {
        id: 'Jennifer', slug: 'dashscope-jennifer', label: 'Jennifer', gender: 'female',
        provider: 'dashscope', providerLabel: 'DashScope Qwen', languageOrCharacter: 'American English character',
        characteristics: 'Premium cinematic American English.', group: 'international-character', bestFor: ['Storytelling', 'Explainers'],
      },
      {
        id: 'Bodega', slug: 'dashscope-bodega', label: 'Bodega', gender: 'male',
        provider: 'dashscope', providerLabel: 'DashScope Qwen', languageOrCharacter: 'Spanish character',
        characteristics: 'Passionate Spanish man.', group: 'international-character', bestFor: ['Storytelling', 'Conversational'],
      },
      {
        id: 'Sohee', slug: 'dashscope-sohee', label: 'Sohee', gender: 'female',
        provider: 'dashscope', providerLabel: 'DashScope Qwen', languageOrCharacter: 'Korean character',
        characteristics: 'Warm and cheerful Korean character.', group: 'international-character', bestFor: ['Conversational', 'Storytelling'],
      },
    ],
  },
}

export type VoiceModelId = keyof typeof AI_VOICE_MODELS

/** Retrieves catalogue data, including models deliberately unavailable for launch. */
export function getVoiceModel(modelId: string): VoiceModelConfig | null {
  return AI_VOICE_MODELS[modelId] ?? null
}

/** Retrieves approved stock-voice metadata without making the voice selectable. */
export function getStockVoice(modelId: string, voiceId: string): VoiceModelVoice | null {
  return getVoiceModel(modelId)?.voices.find((voice) => voice.id === voiceId) ?? null
}

/** Row shape of ai_voice_generations as the studio consumes it (API adds audioUrl). */
export interface AiVoiceGeneration {
  id: string
  model: string
  voice_id: string
  /** Display-name snapshot; null only on generations created before snapshots shipped. */
  voice_label: string | null
  input_text: string
  word_count: number
  credits_charged: number
  /**
   * Whether the charge was actually returned. Rendered by the library, because a
   * failed generation whose refund ALSO failed must not read as "refunded" — the
   * user has no other way to learn the difference.
   */
  credits_refunded: boolean
  status: 'pending' | 'processing' | 'completed' | 'failed'
  /** Safe format hint supplied by the server; private storage keys never reach the browser. */
  audio_format: 'mp3' | 'wav' | null
  duration_sec: number | null
  /**
   * `'validation'` means the charge itself is UNKNOWN — the deduct returned an
   * error that may still have committed — so the library must not assert either
   * way about the money on those rows.
   */
  error_code: 'provider' | 'timeout' | 'quota' | 'validation' | null
  error_message: string | null
  created_at: string
  completed_at: string | null
  /** Signed URL minted by the API — the bucket is private. */
  audioUrl?: string | null
  /** Present only in the unified Creative archive. */
  sourceLabel?: string
}

/**
 * The columns every read path selects — ONE list, because there are three of them
 * (the page's server render, the GET handler, and the POST's completion select)
 * and they must return the same shape for the same resource. Independently
 * maintained lists had already drifted: POST returned every column while GET
 * narrowed, and neither returned `credits_refunded`, which the UI needs.
 */
export const AI_VOICE_SELECT_COLUMNS =
  'id, model, voice_id, voice_label, input_text, word_count, credits_charged, credits_refunded, status, storage_path, duration_sec, error_code, error_message, created_at, completed_at'

/** A voice with its public preview URL (joined from voice_samples at page load). */
export interface VoiceWithSample extends VoiceModelVoice {
  sampleUrl: string | null
}

export function isValidVoiceModelId(id: string): boolean {
  return getVoiceModel(id)?.available === true
}

export function isValidVoiceForModel(modelId: string, voiceId: string): boolean {
  const model = getVoiceModel(modelId)
  return model?.available === true && model.voices.some((voice) => voice.id === voiceId)
}

/**
 * Count billable words: whitespace-delimited tokens. Runs of spaces, newlines,
 * and tabs collapse so formatting never inflates the charge.
 */
export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}

/**
 * The word count BILLING and the time estimate both use — never `countWords` alone.
 *
 * `countWords` splits on whitespace, so a script with no spaces is one word. That
 * is not a curiosity: Chinese, Japanese and Thai are written without them, and any
 * Latin script survives having its spaces stripped. At the character cap such a
 * script counted as ONE word — one credit — while still asking the vendor for a
 * full-length synthesis. Since ILMU bills us per input CHARACTER out of a shared
 * prepaid pool, and the over-budget request is aborted and refunded, the caller got
 * a free, repeatable way to spend the pool everyone else draws on.
 *
 * Taking the larger of the two measures keeps the honest "1 credit / 150 words"
 * story for ordinary prose (where chars/6 ≈ words) and closes the spaceless case.
 */
export function billableWords(modelId: string, text: string): number {
  const model = AI_VOICE_MODELS[modelId]
  if (!model) throw new Error(`Unknown voice model: ${modelId}`)
  return Math.max(countWords(text), Math.ceil(text.trim().length / MIN_CHARS_PER_BILLABLE_WORD))
}

/**
 * Credit cost for a generation. Floor of 1 — without it a short generation is
 * free and the endpoint becomes an open TTS API.
 * Throws on an unknown model rather than defaulting a rate.
 */
export function calculateVoiceCreditCost(modelId: string, wordCount: number): number {
  const model = AI_VOICE_MODELS[modelId]
  if (!model) throw new Error(`Unknown voice model: ${modelId}`)
  const rate = model.wordsPerCredit
  if (!model.available || rate === null || !Number.isFinite(rate) || rate <= 0) {
    throw new Error(`Voice model is unavailable for billing: ${modelId}`)
  }
  return Math.max(1, Math.ceil(wordCount / rate))
}

/**
 * Estimated wall-clock the provider needs to synthesise `charCount` characters.
 *
 * chars → words → audio seconds → generation seconds, all from the per-model
 * measurements. Used to derive the input cap and to size each attempt's timeout,
 * so the two can never disagree.
 */
export function estimateSynthesisMs(modelId: string, charCount: number): number {
  const model = AI_VOICE_MODELS[modelId]
  if (!model) throw new Error(`Unknown voice model: ${modelId}`)
  const words = charCount / model.charsPerWord
  const audioSeconds = (words / model.wordsPerMinute) * 60
  return (audioSeconds / model.realtimeFactor) * 1000
}

/**
 * Longest script the given budget can synthesise, before the provider's own cap.
 *
 * Split out and parameterised on `budgetMs` ON PURPOSE. `maxCharsFor` and
 * `estimateSynthesisMs` are exact inverses, so "the cap fits the budget" is true
 * by construction and a test asserting it passes no matter what anyone changes.
 * Taking the budget as an argument is what makes the derivation observable: a test
 * can hand it two different budgets and prove the cap actually moved, which fails
 * the moment someone replaces this with a hardcoded number.
 */
export function deriveMaxChars(model: VoiceModelConfig, budgetMs: number): number {
  const affordableSeconds = budgetMs / 1000 / SYNTHESIS_SAFETY_MARGIN
  const affordableWords = (affordableSeconds * model.realtimeFactor / 60) * model.wordsPerMinute
  return Math.floor(affordableWords * model.charsPerWord)
}

/**
 * The input cap the route enforces — DERIVED, never a literal.
 *
 * The smaller of the vendor's own limit and the longest script the synthesis
 * budget can actually finish. Deriving it is the point: a hardcoded cap silently
 * stopped matching the budget, and because the overrun lands AFTER the credit
 * deduction, the failure mode was "the maximum length the UI advertises always
 * charges the user and always returns nothing". Raise `SYNTHESIS_BUDGET_MS` (or
 * the route's `maxDuration`) and this cap follows on its own.
 *
 * At the shipped numbers this yields 6,077 chars (~1,013 words, ~6.6 min of audio),
 * against ILMU's own 10k limit.
 */
export function maxCharsFor(modelId: string): number {
  const model = AI_VOICE_MODELS[modelId]
  if (!model) throw new Error(`Unknown voice model: ${modelId}`)
  return Math.min(model.providerMaxChars, deriveMaxChars(model, SYNTHESIS_BUDGET_MS))
}
