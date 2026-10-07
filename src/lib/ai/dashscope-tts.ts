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

import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import { recordVendorCost } from '@/lib/costs/record-vendor-cost'
import { priceVoiceover } from '@/lib/costs/vendor-rates'

const DASHSCOPE_ENDPOINT = 'https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'
const DASHSCOPE_CUSTOMIZATION_ENDPOINT = 'https://dashscope-intl.aliyuncs.com/api/v1/services/audio/tts/customization'
const MAX_RETRIES = 3
const RETRY_BASE_DELAY_MS = 1000

export interface DashScopeTtsDiagnostic {
  stage: 'synthesis' | 'synthesis-response' | 'audio-download' | 'transport'
  status: number | null
  code: string | null
  requestId: string | null
  host?: string | null
  transportCode?: string | null
}

export class DashScopeTtsRequestError extends Error {
  constructor(message: string, public readonly diagnostic: DashScopeTtsDiagnostic) {
    super(message)
  }
}

function safeProviderIdentifier(value: unknown): string | null {
  if (typeof value !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(value)) return null
  return value
}

function safeUrlHost(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const hostname = new URL(value).hostname
    return /^[A-Za-z0-9.-]{1,253}$/.test(hostname) ? hostname : null
  } catch {
    return null
  }
}

function safeTransportCode(error: unknown): string | null {
  const record = typeof error === 'object' && error !== null ? error as Record<string, unknown> : null
  const cause = typeof record?.cause === 'object' && record.cause !== null ? record.cause as Record<string, unknown> : null
  return safeProviderIdentifier(cause?.code) ?? safeProviderIdentifier(record?.code)
}

function rejectionMetadata(stage: DashScopeTtsDiagnostic['stage'], status: number, body?: string): DashScopeTtsDiagnostic {
  let payload: unknown = null
  if (body) {
    try { payload = JSON.parse(body) } catch { /* non-JSON error bodies have no safe structured fields */ }
  }
  const record = typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : null

  return {
    stage,
    status,
    code: safeProviderIdentifier(record?.code),
    requestId: safeProviderIdentifier(record?.request_id),
  }
}

/**
 * Rewrite the two length fields of a canonical 44-byte-header WAV to match the bytes we actually
 * received. DashScope's streaming synthesis cannot know the total length when it writes the header,
 * so it emits a sentinel — but the sentinel has no single shape (some responses set RIFF and data to
 * the same max value, others differ by the header's 36 bytes), and pattern-matching one shape leaves
 * the rest with a header that lies about its own size. The guard below is the only thing that has to
 * be exact: the layout must be RIFF/WAVE + a 16-byte `fmt ` + `data` at offset 36, and within THAT
 * layout the correct sizes are arithmetic, not a guess. Anything else is returned untouched.
 */
function normalizeDashScopeStreamingWav(buffer: ArrayBuffer): ArrayBuffer {
  if (buffer.byteLength < 44) return buffer

  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  if (
    String.fromCharCode(...bytes.subarray(0, 4)) !== 'RIFF'
    || String.fromCharCode(...bytes.subarray(8, 12)) !== 'WAVE'
    || String.fromCharCode(...bytes.subarray(12, 16)) !== 'fmt '
    || view.getUint32(16, true) !== 16
    || String.fromCharCode(...bytes.subarray(36, 40)) !== 'data'
  ) {
    return buffer
  }

  const expectedRiffSize = buffer.byteLength - 8
  const expectedDataSize = buffer.byteLength - 44
  if (view.getUint32(4, true) === expectedRiffSize && view.getUint32(40, true) === expectedDataSize) {
    return buffer
  }

  const normalized = buffer.slice(0)
  const normalizedView = new DataView(normalized)
  normalizedView.setUint32(4, normalized.byteLength - 8, true)
  normalizedView.setUint32(40, normalized.byteLength - 44, true)
  return normalized
}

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

// VoiceConfig is now defined in tts-provider.ts (canonical location).
// Re-exported here for backward compatibility with existing imports.
export type { VoiceConfig } from './tts-provider'

interface SynthesizeOptions {
  text: string
  voice?: QwenTTSVoice
  /** Override the model (e.g. from DB). Falls back to hardcoded lookup if omitted. */
  model?: string
  language?: string
  instructions?: string
  optimizeInstructions?: boolean
  /** Optional absolute deadline. Omitted by legacy callers to preserve their behavior. */
  deadlineMs?: number
  /** ENG-1141 — the run / workspace / user this voiceover is for, on its cost row. */
  attribution?: CostAttribution
}

export interface SynthesizeResult {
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
  assertLiveVendorCallsAllowed('dashscope')
  const {
    text,
    voice = 'Cherry',
    model: modelOverride,
    language = 'English',
    instructions,
    optimizeInstructions = true,
    deadlineMs,
    attribution,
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

  return synthesizeTTS(requestBody, apiKey, deadlineMs, undefined, undefined, attribution)
}

/**
 * Synthesize speech using a cloned voice.
 * Uses the same DashScope endpoint but with the voice clone model and a DashScope voice ID.
 */
export async function synthesizeCloneSpeech(options: {
  text: string
  dashscopeVoiceId: string
  model?: string
  /** Optional absolute deadline shared by every fetch and caller-owned chunk. */
  deadlineMs?: number
  /** Adapter-specific transport overrides. Omitted by legacy callers to preserve their behavior. */
  endpoint?: string
  format?: 'wav'
  sampleRate?: number
  prepareAudioUrl?: (url: string) => string | null
}): Promise<SynthesizeResult> {
  assertLiveVendorCallsAllowed('dashscope')
  const {
    text,
    dashscopeVoiceId,
    model = CLONE_TTS_MODEL,
    deadlineMs,
    endpoint,
    format,
    sampleRate,
    prepareAudioUrl,
  } = options

  const apiKey = process.env.DASHSCOPE_API_KEY
  if (!apiKey) {
    throw new Error('DASHSCOPE_API_KEY is not configured')
  }

  const requestBody: Record<string, unknown> = {
    model,
    input: {
      text,
      voice: dashscopeVoiceId,
      ...(format ? { format } : {}),
      ...(sampleRate ? { sample_rate: sampleRate } : {}),
    },
  }

  return synthesizeTTS(requestBody, apiKey, deadlineMs, prepareAudioUrl, endpoint)
}

/**
 * Route synthesis to stock, design, or clone model based on VoiceConfig.
 * Note: 'elevenlabs' type should be routed via the TTSProvider abstraction
 * in tts-provider.ts, not through this function.
 */
export async function synthesizeSpeechWithConfig(
  text: string,
  config: VoiceConfig,
  options?: { language?: string; instructions?: string; attribution?: CostAttribution }
): Promise<SynthesizeResult> {
  if (config.type === 'ilmu') {
    throw new Error(`${config.type} voices should be routed via getProvider() from tts-provider.ts`)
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
      attribution: options?.attribution,
    })
  } else {
    return getDashScopeVoiceCloneAdapter(config.providerAdapter).synthesize({
      text,
      voiceId: config.dashscopeVoiceId,
    })
  }
}

/**
 * Shared TTS synthesis with retry logic.
 * Both stock and clone models use the same endpoint and response format.
 */
async function synthesizeTTS(
  requestBody: Record<string, unknown>,
  apiKey: string,
  deadlineMs?: number,
  prepareAudioUrl?: (url: string) => string | null,
  endpoint = DASHSCOPE_ENDPOINT,
  attribution?: CostAttribution,
): Promise<SynthesizeResult> {
  let lastError: Error | null = null

  const deadlineSignal = (): AbortSignal | undefined => {
    if (deadlineMs === undefined) return undefined
    const remainingMs = deadlineMs - Date.now()
    if (remainingMs <= 0) throw new Error('[dashscope-timeout] Voice synthesis timed out.')
    return AbortSignal.timeout(remainingMs)
  }

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const requestSignal = deadlineSignal()
      let response: Response
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`,
          },
          body: JSON.stringify(requestBody),
          ...(requestSignal ? { signal: requestSignal } : {}),
        })
      } catch (error) {
        const name = typeof error === 'object' && error !== null && 'name' in error ? String(error.name) : ''
        if (name === 'AbortError' || name === 'TimeoutError') throw error
        throw new DashScopeTtsRequestError('DashScope synthesis connection failed.', {
          stage: 'transport', status: null, code: null, requestId: null, transportCode: safeTransportCode(error),
        })
      }

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '')
        console.error(
          `[DashScope TTS] Attempt ${attempt + 1}/${MAX_RETRIES} failed.`,
          rejectionMetadata('synthesis', response.status, errorBody),
        )
        throw new DashScopeTtsRequestError(`DashScope API error ${response.status}`, rejectionMetadata('synthesis', response.status, errorBody))
      }

      const data = await response.json()
      const audioUrl = data?.output?.audio?.url

      if (!audioUrl) {
        // A 200 with no audio URL is still a provider failure. The response can
        // contain user-controlled text, so extract only its structured request ID.
        console.error(
          `[DashScope TTS] Attempt ${attempt + 1}/${MAX_RETRIES} failed.`,
          rejectionMetadata('synthesis-response', response.status, JSON.stringify(data)),
        )
        throw new DashScopeTtsRequestError('DashScope response missing audio URL', rejectionMetadata('synthesis-response', response.status, JSON.stringify(data)))
      }

      // ENG-1141 — DashScope bills the characters once it returns audio, whatever happens next.
      const input = (requestBody.input ?? {}) as { text?: unknown }
      const characters = typeof input.text === 'string' ? input.text.length : 0
      recordVendorCost({
        provider: 'dashscope',
        operation: 'voiceover',
        ...priceVoiceover('dashscope', characters),
        externalId: safeProviderIdentifier(data?.request_id) ? `tts:${data.request_id}` : null,
        units: { model: requestBody.model ?? null, characters },
        attribution,
      })

      const preparedAudioUrl = prepareAudioUrl ? prepareAudioUrl(audioUrl) : audioUrl
      if (!preparedAudioUrl) {
        throw new DashScopeVoiceCloneError(
          'PROVIDER',
          'DashScope returned an unapproved voice audio URL.',
        )
      }

      // Download the WAV binary immediately before URL expires
      const downloadSignal = deadlineSignal()
      let audioResponse: Response
      try {
        audioResponse = downloadSignal
          ? await fetch(preparedAudioUrl, { signal: downloadSignal })
          : await fetch(preparedAudioUrl)
      } catch (error) {
        const name = typeof error === 'object' && error !== null && 'name' in error ? String(error.name) : ''
        if (name === 'AbortError' || name === 'TimeoutError') throw error
        throw new DashScopeTtsRequestError('DashScope audio download connection failed.', {
          stage: 'audio-download', status: null, code: null,
          requestId: safeProviderIdentifier(data?.request_id), host: safeUrlHost(audioUrl), transportCode: safeTransportCode(error),
        })
      }
      if (!audioResponse.ok) {
        console.error(
          `[DashScope TTS] Attempt ${attempt + 1}/${MAX_RETRIES} failed.`,
          rejectionMetadata('audio-download', audioResponse.status),
        )
        throw new DashScopeTtsRequestError(`Failed to download audio WAV: ${audioResponse.status}`, rejectionMetadata('audio-download', audioResponse.status))
      }

      const audioBuffer = normalizeDashScopeStreamingWav(await audioResponse.arrayBuffer())

      return {
        audioBuffer,
        requestId: data.request_id || '',
      }
    } catch (error) {
      if (error instanceof DashScopeVoiceCloneError) throw error
      const errorName = typeof error === 'object' && error !== null && 'name' in error
        ? String(error.name)
        : ''
      lastError = error instanceof Error ? error : new Error(String(error))
      if (
        deadlineMs !== undefined
        && (
          errorName === 'TimeoutError'
          || errorName === 'AbortError'
          || lastError.message.includes('[dashscope-timeout]')
          || Date.now() >= deadlineMs
        )
      ) {
        throw new Error('[dashscope-timeout] Voice synthesis timed out.')
      }
      // Provider payloads may echo input or identifiers. Keep logs classifiable
      // without copying their text into a consumer-adjacent server log.
      if (error instanceof DashScopeTtsRequestError && error.diagnostic.status === null) {
        console.error(`[DashScope TTS] Attempt ${attempt + 1}/${MAX_RETRIES} failed.`, error.diagnostic)
      } else if (!(error instanceof DashScopeTtsRequestError)) {
        console.error(`[DashScope TTS] Attempt ${attempt + 1}/${MAX_RETRIES} failed.`)
      }

      if (attempt < MAX_RETRIES - 1) {
        const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt)
        if (deadlineMs !== undefined && deadlineMs - Date.now() <= delay) {
          throw new Error('[dashscope-timeout] Voice synthesis timed out.')
        }
        await new Promise(resolve => setTimeout(resolve, delay))
      }
    }
  }

  throw lastError || new Error('DashScope TTS synthesis failed after retries')
}

// ============================================
// DASHSCOPE PROVIDER (TTSProvider implementation)
// ============================================

import type { TTSProvider, TTSOptions, VoiceConfig } from './tts-provider'

const CLONE_PREFIX = 'clone:'

/**
 * DashScope TTSProvider wrapper — routes voice IDs to the correct synthesis function.
 * Voice ID conventions:
 *   Stock: "Neil", "Cherry", etc. (from QWEN_TTS_VOICES)
 *   Clone: "clone:<dashscope_voice_id>" (e.g. "clone:cosyvoice_abc123")
 */
export class DashScopeProvider implements TTSProvider {
  name = 'dashscope'
  modelName = 'qwen3-tts-instruct-flash'
  defaultChunkSize = 500

  async synthesize(text: string, voiceId: string, options?: TTSOptions): Promise<ArrayBuffer> {
    const config = this.parseVoiceId(voiceId)
    const result = await synthesizeSpeechWithConfig(text, config, {
      instructions: options?.instructions,
      ...(options?.attribution ? { attribution: options.attribution } : {}),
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
        providerAdapter: 'qwen_tts_legacy',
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

export type DashScopeVoiceErrorCode =
  | 'VOICE_NOT_FOUND'
  | 'AUTH'
  | 'CONFIG'
  | 'VALIDATION'
  | 'TIMEOUT'
  | 'PROVIDER'

export class DashScopeVoiceCloneError extends Error {
  public readonly providerCode: string | undefined
  public readonly requestId: string | undefined

  constructor(
    public readonly code: DashScopeVoiceErrorCode,
    message: string,
    public readonly status?: number,
    public readonly providerRequestStarted = true,
    options?: ErrorOptions,
    diagnostics?: { providerCode?: string; requestId?: string },
  ) {
    super(message, options)
    this.name = 'DashScopeVoiceCloneError'
    this.providerCode = diagnostics?.providerCode
    this.requestId = diagnostics?.requestId
  }
}

export function isDashScopeVoiceNotFound(error: unknown): boolean {
  return error instanceof DashScopeVoiceCloneError && error.code === 'VOICE_NOT_FOUND'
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
  /** Absolute caller deadline; enrollment is intentionally one-shot, never retried. */
  deadlineMs?: number
}): Promise<RegisterVoiceResult> {
  const {
    audioBuffer,
    mimeType,
    preferredName,
    refText,
    language = 'en',
    targetModel = CLONE_TTS_MODEL,
    deadlineMs = Date.now() + 90_000,
  } = options

  const apiKey = process.env.DASHSCOPE_API_KEY
  if (!apiKey) {
    throw new DashScopeVoiceCloneError('CONFIG', 'DASHSCOPE_API_KEY is not configured', undefined, false)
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

  const remainingMs = deadlineMs - Date.now()
  if (remainingMs <= 0) {
    throw new DashScopeVoiceCloneError('TIMEOUT', 'Voice enrollment deadline exhausted.', undefined, false)
  }

  let response: Response
  try {
    // Enrollment is NOT retried: a lost success response could otherwise create a
    // second provider voice. The route durably records the attempt before this call.
    response = await fetch(DASHSCOPE_CUSTOMIZATION_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(remainingMs),
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      throw new DashScopeVoiceCloneError('TIMEOUT', 'Voice enrollment timed out.', undefined, true, { cause: error })
    }
    throw new DashScopeVoiceCloneError('PROVIDER', 'Voice enrollment request failed.', undefined, true, { cause: error })
  }

  if (!response.ok) {
    const errorBody = await response.text().catch(() => '')
    const code: DashScopeVoiceErrorCode = response.status === 401 || response.status === 403
      ? 'AUTH'
      : response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429
        ? 'VALIDATION'
        : response.status === 408 || response.status === 504
          ? 'TIMEOUT'
          : 'PROVIDER'
    throw new DashScopeVoiceCloneError(code, `DashScope voice registration error ${response.status}: ${errorBody}`, response.status)
  }

  const data = await response.json()
  const voiceId = data?.output?.voice

  if (!voiceId) {
    throw new DashScopeVoiceCloneError('PROVIDER', `DashScope voice registration returned no voice: ${JSON.stringify(data)}`)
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
export async function deleteDashScopeVoice(
  voiceId: string,
  options: { signal?: AbortSignal } = {},
): Promise<string> {
  const apiKey = process.env.DASHSCOPE_API_KEY
  if (!apiKey) {
    throw new DashScopeVoiceCloneError('CONFIG', 'DASHSCOPE_API_KEY is not configured')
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
    signal: options.signal,
  })

  if (!response.ok) {
    const errorBody = await response.text().catch(() => '')
    let providerCode: unknown
    try { providerCode = JSON.parse(errorBody)?.code } catch { /* non-JSON gateway/proxy body */ }
    // DashScope documents a missing/deleted voice as this exact structured 400 code. HTTP 404 alone
    // can mean a bad endpoint, proxy, or regional route and must remain a fatal provider error.
    if (response.status === 400 && providerCode === 'BadRequest.VoiceNotFound') {
      throw new DashScopeVoiceCloneError('VOICE_NOT_FOUND', 'DashScope voice does not exist.', response.status)
    }
    const code: DashScopeVoiceErrorCode = response.status === 401 || response.status === 403 ? 'AUTH' : 'PROVIDER'
    throw new DashScopeVoiceCloneError(code, `DashScope delete voice error ${response.status}: ${errorBody}`, response.status)
  }

  const data = await response.json()
  return data.request_id || ''
}

export interface DashScopeVoiceCloneAdapter {
  deleteVoice(voiceId: string, options?: { signal?: AbortSignal }): Promise<string>
  synthesize(options: { text: string; voiceId: string; deadlineMs?: number }): Promise<SynthesizeResult>
}

/** Selects clone management/synthesis behavior from the adapter persisted on the clone row. */
export function getDashScopeVoiceCloneAdapter(
  providerAdapter: import('./voice-clones').VoiceCloneProviderAdapter,
): DashScopeVoiceCloneAdapter {
  if (providerAdapter === 'qwen_tts_legacy') {
    return {
      deleteVoice: deleteDashScopeVoice,
      synthesize: ({ text, voiceId, deadlineMs }) => synthesizeCloneSpeech({
        text,
        dashscopeVoiceId: voiceId,
        deadlineMs,
      }),
    }
  }

  return {
    deleteVoice: async (voiceId, options) => {
      const { deleteQwenAudioVoice } = await import('./dashscope-qwen-audio-voice-clones')
      return deleteQwenAudioVoice(voiceId, options)
    },
    synthesize: async (options) => {
      const { synthesizeQwenAudioCloneSpeech } = await import('./dashscope-qwen-audio-voice-clones')
      return synthesizeQwenAudioCloneSpeech(options)
    },
  }
}

// Provider-agnostic WAV utilities — canonical source is audio-utils.ts.
// Re-exported here for backward compatibility with existing imports.
export { concatenateWavBuffers, generateSilence, interleaveWithSilence } from './audio-utils'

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

export { chunkTextForTTS } from './audio-utils'
