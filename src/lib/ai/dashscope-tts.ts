/**
 * DashScope Qwen3-TTS REST API client
 *
 * Supports four voice types:
 * - Stock voices (instruct): qwen3-tts-instruct-flash — supports instruction prompts for tone control
 * - Stock voices (flash): qwen3-tts-flash — more voices but no instruction support
 * - Voice Design voices: qwen3-tts-vd-2026-01-26 — custom-designed voices with baked-in personality (no instructions)
 * - Cloned voices: qwen3-tts-vc-2026-01-22 (user-registered voices via DashScope)
 *
 * All use the same synthesis endpoint and response format.
 * Voice cloning management uses a separate customization endpoint.
 *
 * Synthesis endpoint: POST /api/v1/services/aigc/multimodal-generation/generation
 * Customization endpoint: POST /api/v1/services/audio/tts/customization
 */

const DASHSCOPE_ENDPOINT = 'https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'
const DASHSCOPE_CUSTOMIZATION_ENDPOINT = 'https://dashscope-intl.aliyuncs.com/api/v1/services/audio/tts/customization'
const MAX_RETRIES = 3
const RETRY_BASE_DELAY_MS = 1000

// Default models
const STOCK_TTS_MODEL_INSTRUCT = 'qwen3-tts-instruct-flash'
const STOCK_TTS_MODEL_FLASH = 'qwen3-tts-flash'
const VOICE_DESIGN_TTS_MODEL = 'qwen3-tts-vd-2026-01-26'
const CLONE_TTS_MODEL = 'qwen3-tts-vc-2026-01-22'
const VOICE_ENROLLMENT_MODEL = 'qwen-voice-enrollment'

// Voices suitable for news/broadcast content
// Full list at: https://www.alibabacloud.com/help/en/model-studio/qwen-tts
const VOICE_SAMPLES_BASE = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/voice-samples/previews`

const I = STOCK_TTS_MODEL_INSTRUCT  // shorthand for the array below
const F = STOCK_TTS_MODEL_FLASH

export const QWEN_TTS_VOICES = [
  // --- Instruct model voices (25) — support instruction prompts ---
  { id: 'Neil', label: 'Neil', description: 'Professional news anchor', gender: 'male', model: I, preview_url: `${VOICE_SAMPLES_BASE}/neil.wav` },
  { id: 'Cherry', label: 'Cherry', description: 'Sunny, friendly, natural', gender: 'female', model: I, preview_url: `${VOICE_SAMPLES_BASE}/cherry.wav` },
  { id: 'Ethan', label: 'Ethan', description: 'Warm and energetic', gender: 'male', model: I, preview_url: `${VOICE_SAMPLES_BASE}/ethan.wav` },
  { id: 'Serena', label: 'Serena', description: 'Gentle young woman', gender: 'female', model: I, preview_url: `${VOICE_SAMPLES_BASE}/serena.wav` },
  { id: 'Elias', label: 'Elias', description: 'Academic storytelling style', gender: 'female', model: I, preview_url: `${VOICE_SAMPLES_BASE}/elias.wav` },
  { id: 'Arthur', label: 'Arthur', description: 'Earthy, time-worn storyteller', gender: 'male', model: I, preview_url: `${VOICE_SAMPLES_BASE}/arthur.wav` },
  { id: 'Eldric Sage', label: 'Eldric Sage', description: 'Calm, wise elder', gender: 'male', model: I, preview_url: `${VOICE_SAMPLES_BASE}/eldric-sage.wav` },
  { id: 'Kai', label: 'Kai', description: 'Soothing', gender: 'male', model: I, preview_url: `${VOICE_SAMPLES_BASE}/kai.wav` },
  { id: 'Maia', label: 'Maia', description: 'Intellect and gentleness', gender: 'female', model: I, preview_url: `${VOICE_SAMPLES_BASE}/maia.wav` },
  { id: 'Chelsie', label: 'Chelsie', description: 'Virtual girlfriend, broad range', gender: 'female', model: I, preview_url: `${VOICE_SAMPLES_BASE}/chelsie.wav` },
  { id: 'Momo', label: 'Momo', description: 'Playful and mischievous', gender: 'female', model: I, preview_url: `${VOICE_SAMPLES_BASE}/momo.wav` },
  { id: 'Vivian', label: 'Vivian', description: 'Confident, cute, slightly feisty', gender: 'female', model: I, preview_url: `${VOICE_SAMPLES_BASE}/vivian.wav` },
  { id: 'Moon', label: 'Moon', description: 'Bold and handsome', gender: 'male', model: I, preview_url: `${VOICE_SAMPLES_BASE}/moon.wav` },
  { id: 'Nofish', label: 'Nofish', description: 'Designer, casual style', gender: 'male', model: I, preview_url: `${VOICE_SAMPLES_BASE}/nofish.wav` },
  { id: 'Bella', label: 'Bella', description: 'Whimsical little girl', gender: 'female', model: I, preview_url: `${VOICE_SAMPLES_BASE}/bella.wav` },
  { id: 'Mia', label: 'Mia', description: 'Gentle as spring water', gender: 'female', model: I, preview_url: `${VOICE_SAMPLES_BASE}/mia.wav` },
  { id: 'Mochi', label: 'Mochi', description: 'Quick-witted, childlike innocence', gender: 'male', model: I, preview_url: `${VOICE_SAMPLES_BASE}/mochi.wav` },
  { id: 'Bellona', label: 'Bellona', description: 'Powerful, clear, heroic diction', gender: 'female', model: I, preview_url: `${VOICE_SAMPLES_BASE}/bellona.wav` },
  { id: 'Vincent', label: 'Vincent', description: 'Raspy, smoky, grand narratives', gender: 'male', model: I, preview_url: `${VOICE_SAMPLES_BASE}/vincent.wav` },
  { id: 'Bunny', label: 'Bunny', description: 'Cute little girl', gender: 'female', model: I, preview_url: `${VOICE_SAMPLES_BASE}/bunny.wav` },
  { id: 'Nini', label: 'Nini', description: 'Soft, sweet, endearing', gender: 'female', model: I, preview_url: `${VOICE_SAMPLES_BASE}/nini.wav` },
  { id: 'Ebona', label: 'Ebona', description: 'Mysterious, dark whisper', gender: 'female', model: I, preview_url: `${VOICE_SAMPLES_BASE}/ebona.wav` },
  { id: 'Seren', label: 'Seren', description: 'Gentle, soothing, relaxing', gender: 'female', model: I, preview_url: `${VOICE_SAMPLES_BASE}/seren.wav` },
  { id: 'Pip', label: 'Pip', description: 'Playful, mischievous boy', gender: 'male', model: I, preview_url: `${VOICE_SAMPLES_BASE}/pip.wav` },
  { id: 'Stella', label: 'Stella', description: 'Teenage, sweet to empowered', gender: 'female', model: I, preview_url: `${VOICE_SAMPLES_BASE}/stella.wav` },
  // --- Flash-only voices (14) — no instruction support, more international variety ---
  { id: 'Ryan', label: 'Ryan', description: 'Dramatic flair, rhythmic', gender: 'male', model: F, preview_url: `${VOICE_SAMPLES_BASE}/ryan.wav` },
  { id: 'Aiden', label: 'Aiden', description: 'American English young man', gender: 'male', model: F, preview_url: `${VOICE_SAMPLES_BASE}/aiden.wav` },
  { id: 'Andre', label: 'Andre', description: 'Magnetic, natural, steady', gender: 'male', model: F, preview_url: `${VOICE_SAMPLES_BASE}/andre.wav` },
  { id: 'Bodega', label: 'Bodega', description: 'Passionate Spanish man', gender: 'male', model: F, preview_url: `${VOICE_SAMPLES_BASE}/bodega.wav` },
  { id: 'Alek', label: 'Alek', description: 'Cold Russian spirit, warm heart', gender: 'male', model: F, preview_url: `${VOICE_SAMPLES_BASE}/alek.wav` },
  { id: 'Dolce', label: 'Dolce', description: 'Laid-back Italian man', gender: 'male', model: F, preview_url: `${VOICE_SAMPLES_BASE}/dolce.wav` },
  { id: 'Lenn', label: 'Lenn', description: 'German post-punk youth', gender: 'male', model: F, preview_url: `${VOICE_SAMPLES_BASE}/lenn.wav` },
  { id: 'Emilien', label: 'Emilien', description: 'Romantic French big brother', gender: 'male', model: F, preview_url: `${VOICE_SAMPLES_BASE}/emilien.wav` },
  { id: 'Radio Gol', label: 'Radio Gol', description: 'Football commentator style', gender: 'male', model: F, preview_url: `${VOICE_SAMPLES_BASE}/radio-gol.wav` },
  { id: 'Jennifer', label: 'Jennifer', description: 'Premium cinematic American English', gender: 'female', model: F, preview_url: `${VOICE_SAMPLES_BASE}/jennifer.wav` },
  { id: 'Katerina', label: 'Katerina', description: 'Mature woman, rich rhythm', gender: 'female', model: F, preview_url: `${VOICE_SAMPLES_BASE}/katerina.wav` },
  { id: 'Sonrisa', label: 'Sonrisa', description: 'Cheerful Latin American woman', gender: 'female', model: F, preview_url: `${VOICE_SAMPLES_BASE}/sonrisa.wav` },
  { id: 'Sohee', label: 'Sohee', description: 'Warm, cheerful Korean', gender: 'female', model: F, preview_url: `${VOICE_SAMPLES_BASE}/sohee.wav` },
  { id: 'Ono Anna', label: 'Ono Anna', description: 'Spirited Japanese childhood friend', gender: 'female', model: F, preview_url: `${VOICE_SAMPLES_BASE}/ono-anna.wav` },
] as const

export type QwenTTSVoice = typeof QWEN_TTS_VOICES[number]['id']

/** Whether the voice ID is a Voice Design custom voice. */
export function isVoiceDesignVoice(voiceId: string): boolean {
  return voiceId.startsWith('qwen-tts-vd-')
}

/** Look up the model for a given voice ID. */
export function getModelForVoice(voiceId: string): string {
  if (isVoiceDesignVoice(voiceId)) return VOICE_DESIGN_TTS_MODEL
  const entry = QWEN_TTS_VOICES.find(v => v.id === voiceId)
  return entry?.model ?? STOCK_TTS_MODEL_INSTRUCT
}

/** Whether a voice supports the instructions parameter. */
export function voiceSupportsInstructions(voiceId: string): boolean {
  if (isVoiceDesignVoice(voiceId)) return false
  return getModelForVoice(voiceId) === STOCK_TTS_MODEL_INSTRUCT
}

// ============================================
// VOICE CONFIG (stock vs cloned voice routing)
// ============================================

export type VoiceConfig =
  | { type: 'stock'; voiceId: QwenTTSVoice }
  | { type: 'design'; dashscopeVoiceId: string; model?: string }
  | { type: 'clone'; dashscopeVoiceId: string; model?: string }
  | { type: 'elevenlabs'; voiceId: string }

interface SynthesizeOptions {
  text: string
  voice?: QwenTTSVoice
  /** Override the model (e.g. from DB). Falls back to hardcoded lookup if omitted. */
  model?: string
  language?: string
  instructions?: string
  optimizeInstructions?: boolean
}

interface SynthesizeResult {
  audioBuffer: ArrayBuffer
  requestId: string
}

/**
 * Synthesize speech using DashScope TTS.
 * Automatically selects the correct model (instruct vs flash) based on the voice.
 * Instructions are only sent for instruct-model voices.
 * Downloads the WAV binary immediately (URL has 24h TTL).
 */
export async function synthesizeSpeech(options: SynthesizeOptions): Promise<SynthesizeResult> {
  const {
    text,
    voice = 'Cherry',
    model: modelOverride,
    language = 'English',
    instructions,
    optimizeInstructions = true,
  } = options

  const apiKey = process.env.DASHSCOPE_API_KEY
  if (!apiKey) {
    throw new Error('DASHSCOPE_API_KEY is not configured')
  }

  const model = modelOverride ?? getModelForVoice(voice)
  const supportsInstructions = model === STOCK_TTS_MODEL_INSTRUCT

  const requestBody: Record<string, unknown> = {
    model,
    input: {
      text,
      voice,
      language_type: language,
      ...(supportsInstructions && instructions ? { instructions, optimize_instructions: optimizeInstructions } : {}),
    },
  }

  return synthesizeTTS(requestBody, apiKey)
}

/**
 * Synthesize speech using a cloned voice.
 * Uses the same DashScope endpoint but with the voice clone model and a DashScope voice ID.
 */
export async function synthesizeCloneSpeech(options: {
  text: string
  dashscopeVoiceId: string
  model?: string
}): Promise<SynthesizeResult> {
  const { text, dashscopeVoiceId, model = CLONE_TTS_MODEL } = options

  const apiKey = process.env.DASHSCOPE_API_KEY
  if (!apiKey) {
    throw new Error('DASHSCOPE_API_KEY is not configured')
  }

  const requestBody: Record<string, unknown> = {
    model,
    input: {
      text,
      voice: dashscopeVoiceId,
    },
  }

  return synthesizeTTS(requestBody, apiKey)
}

/**
 * Route synthesis to stock, design, or clone model based on VoiceConfig.
 * Note: 'elevenlabs' type should be routed via the TTSProvider abstraction
 * in tts-provider.ts, not through this function.
 */
export async function synthesizeSpeechWithConfig(
  text: string,
  config: VoiceConfig,
  options?: { language?: string; instructions?: string }
): Promise<SynthesizeResult> {
  if (config.type === 'elevenlabs') {
    throw new Error('ElevenLabs voices should be routed via getProvider() from tts-provider.ts')
  }
  if (config.type === 'stock') {
    return synthesizeSpeech({ text, voice: config.voiceId, ...options })
  } else if (config.type === 'design') {
    // Voice Design voices: personality baked in, no instructions supported
    return synthesizeSpeech({
      text,
      voice: config.dashscopeVoiceId as QwenTTSVoice,
      model: config.model || VOICE_DESIGN_TTS_MODEL,
      language: options?.language,
      // instructions intentionally omitted — not supported by Voice Design model
    })
  } else {
    return synthesizeCloneSpeech({
      text,
      dashscopeVoiceId: config.dashscopeVoiceId,
      model: config.model,
    })
  }
}

/**
 * Shared TTS synthesis with retry logic.
 * Both stock and clone models use the same endpoint and response format.
 */
async function synthesizeTTS(
  requestBody: Record<string, unknown>,
  apiKey: string
): Promise<SynthesizeResult> {
  let lastError: Error | null = null

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const response = await fetch(DASHSCOPE_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify(requestBody),
      })

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '')
        throw new Error(`DashScope API error ${response.status}: ${errorBody}`)
      }

      const data = await response.json()
      const audioUrl = data?.output?.audio?.url

      if (!audioUrl) {
        throw new Error('DashScope response missing audio URL')
      }

      // Download the WAV binary immediately before URL expires
      const audioResponse = await fetch(audioUrl)
      if (!audioResponse.ok) {
        throw new Error(`Failed to download audio WAV: ${audioResponse.status}`)
      }

      const audioBuffer = await audioResponse.arrayBuffer()

      return {
        audioBuffer,
        requestId: data.request_id || '',
      }
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      console.error(`[DashScope TTS] Attempt ${attempt + 1}/${MAX_RETRIES} failed:`, lastError.message)

      if (attempt < MAX_RETRIES - 1) {
        const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt)
        await new Promise(resolve => setTimeout(resolve, delay))
      }
    }
  }

  throw lastError || new Error('DashScope TTS synthesis failed after retries')
}

// ============================================
// DASHSCOPE PROVIDER (TTSProvider implementation)
// ============================================

import type { TTSProvider, TTSOptions } from './tts-provider'

const CLONE_PREFIX = 'clone:'

/**
 * DashScope TTSProvider wrapper — routes voice IDs to the correct synthesis function.
 * Voice ID conventions:
 *   Stock: "Neil", "Cherry", etc. (from QWEN_TTS_VOICES)
 *   Clone: "clone:<dashscope_voice_id>" (e.g. "clone:cosyvoice_abc123")
 */
export class DashScopeProvider implements TTSProvider {
  name = 'dashscope'
  defaultChunkSize = 500

  async synthesize(text: string, voiceId: string, options?: TTSOptions): Promise<ArrayBuffer> {
    const config = this.parseVoiceId(voiceId)
    const result = await synthesizeSpeechWithConfig(text, config, {
      instructions: options?.instructions,
    })
    return result.audioBuffer
  }

  prepareText(text: string): string {
    return prepareTTSText(text)
  }

  private parseVoiceId(voiceId: string): VoiceConfig {
    if (voiceId.startsWith(CLONE_PREFIX)) {
      return {
        type: 'clone',
        dashscopeVoiceId: voiceId.slice(CLONE_PREFIX.length),
        model: CLONE_TTS_MODEL,
      }
    }
    return { type: 'stock', voiceId: voiceId as QwenTTSVoice }
  }
}

// ============================================
// VOICE CLONE MANAGEMENT (create, list, delete)
// ============================================

export interface DashScopeVoiceInfo {
  voice: string
  target_model: string
  language: string
  gmt_create: string
  gmt_modified: string
}

interface RegisterVoiceResult {
  voiceId: string
  targetModel: string
  requestId: string
}

interface ListVoicesResult {
  voices: DashScopeVoiceInfo[]
  totalCount: number
  requestId: string
}

/**
 * Register a cloned voice with DashScope.
 * Audio is sent as a base64 data URI. Returns a reusable voice ID.
 *
 * Constraints:
 * - preferredName: max 16 chars, letters/digits/underscores only
 * - audio: max 60s, >=24kHz sample rate, <10MB
 * - text (ref_text): optional, improves quality if provided
 */
export async function registerVoiceClone(options: {
  audioBuffer: Buffer | ArrayBuffer
  mimeType: string
  preferredName: string
  refText?: string
  language?: string
  targetModel?: string
}): Promise<RegisterVoiceResult> {
  const {
    audioBuffer,
    mimeType,
    preferredName,
    refText,
    language = 'en',
    targetModel = CLONE_TTS_MODEL,
  } = options

  const apiKey = process.env.DASHSCOPE_API_KEY
  if (!apiKey) {
    throw new Error('DASHSCOPE_API_KEY is not configured')
  }

  // Convert to base64 data URI
  const buf = audioBuffer instanceof ArrayBuffer ? Buffer.from(new Uint8Array(audioBuffer)) : audioBuffer
  const base64 = buf.toString('base64')
  const dataUri = `data:${mimeType};base64,${base64}`

  const requestBody = {
    model: VOICE_ENROLLMENT_MODEL,
    input: {
      action: 'create',
      target_model: targetModel,
      preferred_name: preferredName,
      audio: { data: dataUri },
      language,
      ...(refText ? { text: refText } : {}),
    },
  }

  const response = await fetch(DASHSCOPE_CUSTOMIZATION_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify(requestBody),
  })

  if (!response.ok) {
    const errorBody = await response.text().catch(() => '')
    throw new Error(`DashScope voice registration error ${response.status}: ${errorBody}`)
  }

  const data = await response.json()
  const voiceId = data?.output?.voice

  if (!voiceId) {
    throw new Error(`DashScope voice registration failed: ${JSON.stringify(data)}`)
  }

  return {
    voiceId,
    targetModel: data.output.target_model || targetModel,
    requestId: data.request_id || '',
  }
}

/**
 * List cloned voices registered with DashScope for this API key.
 */
export async function listDashScopeVoices(options?: {
  pageSize?: number
  pageIndex?: number
}): Promise<ListVoicesResult> {
  const { pageSize = 20, pageIndex = 0 } = options || {}

  const apiKey = process.env.DASHSCOPE_API_KEY
  if (!apiKey) {
    throw new Error('DASHSCOPE_API_KEY is not configured')
  }

  const requestBody = {
    model: VOICE_ENROLLMENT_MODEL,
    input: {
      action: 'list',
      page_size: pageSize,
      page_index: pageIndex,
    },
  }

  const response = await fetch(DASHSCOPE_CUSTOMIZATION_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify(requestBody),
  })

  if (!response.ok) {
    const errorBody = await response.text().catch(() => '')
    throw new Error(`DashScope list voices error ${response.status}: ${errorBody}`)
  }

  const data = await response.json()

  return {
    voices: data?.output?.voice_list || [],
    totalCount: data?.output?.total_count || 0,
    requestId: data.request_id || '',
  }
}

/**
 * Delete a cloned voice from DashScope.
 */
export async function deleteDashScopeVoice(voiceId: string): Promise<string> {
  const apiKey = process.env.DASHSCOPE_API_KEY
  if (!apiKey) {
    throw new Error('DASHSCOPE_API_KEY is not configured')
  }

  const requestBody = {
    model: VOICE_ENROLLMENT_MODEL,
    input: {
      action: 'delete',
      voice: voiceId,
    },
  }

  const response = await fetch(DASHSCOPE_CUSTOMIZATION_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify(requestBody),
  })

  if (!response.ok) {
    const errorBody = await response.text().catch(() => '')
    throw new Error(`DashScope delete voice error ${response.status}: ${errorBody}`)
  }

  const data = await response.json()
  return data.request_id || ''
}

/**
 * Concatenate multiple WAV buffers into a single valid WAV file.
 * Strips headers from subsequent files and rewrites the combined header.
 * Assumes all WAV files share the same format (sample rate, bit depth, channels).
 */
export function concatenateWavBuffers(buffers: ArrayBuffer[]): ArrayBuffer {
  if (buffers.length === 0) throw new Error('No WAV buffers to concatenate')
  if (buffers.length === 1) return buffers[0]

  const WAV_HEADER_SIZE = 44

  // Extract raw audio data (skip 44-byte header) from each buffer
  const audioChunks = buffers.map(buf => {
    const view = new Uint8Array(buf)
    // Verify it's a WAV file (starts with "RIFF")
    if (view[0] !== 0x52 || view[1] !== 0x49 || view[2] !== 0x46 || view[3] !== 0x46) {
      // Not a standard WAV — return entire buffer as-is
      return view
    }
    return view.slice(WAV_HEADER_SIZE)
  })

  const totalDataSize = audioChunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)

  // Copy the header from the first WAV file and update sizes
  const firstHeader = new Uint8Array(buffers[0]).slice(0, WAV_HEADER_SIZE)
  const result = new Uint8Array(WAV_HEADER_SIZE + totalDataSize)

  // Copy header
  result.set(firstHeader, 0)

  // Update RIFF chunk size (bytes 4-7): total file size - 8
  const riffSize = WAV_HEADER_SIZE + totalDataSize - 8
  result[4] = riffSize & 0xff
  result[5] = (riffSize >> 8) & 0xff
  result[6] = (riffSize >> 16) & 0xff
  result[7] = (riffSize >> 24) & 0xff

  // Update data sub-chunk size (bytes 40-43): total audio data size
  result[40] = totalDataSize & 0xff
  result[41] = (totalDataSize >> 8) & 0xff
  result[42] = (totalDataSize >> 16) & 0xff
  result[43] = (totalDataSize >> 24) & 0xff

  // Copy all audio data chunks after the header
  let offset = WAV_HEADER_SIZE
  for (const chunk of audioChunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }

  return result.buffer
}

/**
 * Generate a WAV-compatible silence buffer of a given duration.
 * Reads format info (sample rate, channels, bit depth) from a reference WAV buffer
 * so the silence matches the TTS output format exactly.
 */
export function generateSilence(referenceWav: ArrayBuffer, durationSeconds: number): ArrayBuffer {
  const view = new DataView(referenceWav)

  // Read format from WAV header
  const numChannels = view.getUint16(22, true)
  const sampleRate = view.getUint32(24, true)
  const bitsPerSample = view.getUint16(34, true)

  const bytesPerSample = bitsPerSample / 8
  const dataSize = Math.round(sampleRate * numChannels * bytesPerSample * durationSeconds)

  // Build a minimal WAV file with silence (zero-filled data)
  const WAV_HEADER_SIZE = 44
  const buffer = new ArrayBuffer(WAV_HEADER_SIZE + dataSize)
  const out = new DataView(buffer)
  const bytes = new Uint8Array(buffer)

  // Copy the 44-byte header from the reference WAV (preserves format fields)
  bytes.set(new Uint8Array(referenceWav, 0, WAV_HEADER_SIZE))

  // Fix RIFF chunk size
  out.setUint32(4, WAV_HEADER_SIZE + dataSize - 8, true)
  // Fix data sub-chunk size
  out.setUint32(40, dataSize, true)

  // Data portion is already zero-filled (silence)
  return buffer
}

/**
 * Interleave silence buffers between segment buffers.
 * Returns a new array with silence inserted between each pair of segments.
 */
export function interleaveWithSilence(
  segmentBuffers: ArrayBuffer[],
  silenceDurationSeconds = 0.75
): ArrayBuffer[] {
  if (segmentBuffers.length <= 1) return segmentBuffers

  const silence = generateSilence(segmentBuffers[0], silenceDurationSeconds)
  const result: ArrayBuffer[] = []

  for (let i = 0; i < segmentBuffers.length; i++) {
    result.push(segmentBuffers[i])
    if (i < segmentBuffers.length - 1) {
      result.push(silence)
    }
  }

  return result
}

/**
 * Convert inline pacing cues to TTS-friendly text before synthesis.
 * - (PAUSE) / (LONGER PAUSE) / (BEAT) → "..." (ellipsis triggers natural TTS pause)
 * - (SLOWER), (FASTER), (SOFTER), (LOUDER), (EMPHASIZE: "...") → removed (no text-level equivalent)
 * Also collapses any resulting double spaces.
 */
export function stripPacingCues(text: string): string {
  return text
    // Convert pause cues to ellipsis (TTS engines naturally pause on "...")
    .replace(/\((?:PAUSE|LONGER\s+PAUSE|BEAT)\)/gi, '...')
    // Remove cues that have no text-level equivalent
    .replace(/\((?:SLOWER|FASTER|SOFTER|LOUDER|EMPHASIZE(?::\s*(?:"[^"]*"|'[^']*'))?)\)/gi, '')
    // Collapse multiple consecutive ellipses
    .replace(/(?:\.{3}\s*){2,}/g, '... ')
    // Collapse multiple spaces into one
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/**
 * Prepare script text for TTS synthesis — maximizes naturalness.
 * Instead of stripping pacing information, this function ADDS cues
 * that Qwen3-TTS interprets as natural pauses and breathing.
 *
 * Best practices applied:
 * 1. Convert parenthetical cues to punctuation (TTS reads cues as literal words)
 * 2. Add line breaks after sentences (natural breathing pauses)
 * 3. Add ellipsis before em dashes (mid-sentence beat)
 * 4. Insert commas before mid-sentence conjunctions for micro-pauses
 * 5. Expand common abbreviations TTS may stumble on
 * 6. Normalize excessive whitespace and punctuation
 */
export function prepareTTSText(text: string): string {
  return text
    // 1. Convert parenthetical pause cues to ellipsis
    .replace(/\((?:PAUSE|LONGER\s+PAUSE|BEAT)\)/gi, '...')
    // Remove unsupported delivery cues (TTS reads these as literal words)
    .replace(/\((?:SLOWER|FASTER|SOFTER|LOUDER|EMPHASIZE(?::\s*(?:"[^"]*"|'[^']*'))?)\)/gi, '')

    // 2. Add line break after sentence-ending punctuation for natural breathing
    .replace(/([.!?])\s+/g, '$1\n')

    // 3. Add ellipsis before em dashes for enhanced mid-sentence pauses
    .replace(/\s*—\s*/g, '... — ')

    // 4. Insert comma before mid-sentence conjunctions that lack one
    //    "the data is clear but nobody" → "the data is clear, but nobody"
    .replace(/(\w)\s+(but|yet|so|however|meanwhile)\s+/gi, '$1, $2 ')

    // 5. Expand abbreviations TTS engines commonly stumble on
    .replace(/\bGDP\b/g, 'G.D.P.')
    .replace(/\bCEO\b/g, 'C.E.O.')
    .replace(/\bIPO\b/g, 'I.P.O.')
    .replace(/\bIMF\b/g, 'I.M.F.')

    // 6. Collapse excessive ellipses (2+ consecutive)
    .replace(/(?:\.{3}\s*){2,}/g, '... ')
    // Collapse excessive newlines
    .replace(/\n{3,}/g, '\n\n')
    // Clean up spaces
    .replace(/ {2,}/g, ' ')
    .trim()
}

/**
 * Split text into chunks that fit within DashScope's character limit.
 * Splits at sentence boundaries when possible.
 */
export function chunkTextForTTS(text: string, maxChars = 500): string[] {
  if (text.length <= maxChars) return [text]

  const chunks: string[] = []
  let remaining = text

  while (remaining.length > 0) {
    if (remaining.length <= maxChars) {
      chunks.push(remaining)
      break
    }

    // Find the last sentence boundary within the limit
    const segment = remaining.slice(0, maxChars)
    const lastSentenceEnd = Math.max(
      segment.lastIndexOf('. '),
      segment.lastIndexOf('! '),
      segment.lastIndexOf('? '),
    )

    let splitAt: number
    if (lastSentenceEnd > maxChars * 0.3) {
      // Split at sentence boundary (add 2 to include the punctuation and space)
      splitAt = lastSentenceEnd + 2
    } else {
      // Fallback: split at last space
      const lastSpace = segment.lastIndexOf(' ')
      splitAt = lastSpace > 0 ? lastSpace + 1 : maxChars
    }

    chunks.push(remaining.slice(0, splitAt).trim())
    remaining = remaining.slice(splitAt).trim()
  }

  return chunks
}
