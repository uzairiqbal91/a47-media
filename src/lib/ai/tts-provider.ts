/**
 * TTS Provider abstraction layer.
 *
 * Defines a common interface for TTS providers (DashScope, ElevenLabs),
 * the VoiceConfig discriminated union, and a factory function to route
 * VoiceConfig to the correct provider.
 */

import type { QwenTTSVoice } from './dashscope-tts'
import { DashScopeProvider, getDashScopeVoiceCloneAdapter } from './dashscope-tts'
import { ElevenLabsProvider } from './elevenlabs-tts'
import { IlmuProvider } from './ilmu-tts'
import { isValidVoiceForModel, ILMU_TTS_MODEL } from './ai-voice-models'
import {
  isVoiceCloneProviderBinding,
  type VoiceCloneProviderAdapter,
} from './voice-clones'

// ============================================
// VOICE CONFIG (provider-neutral)
// ============================================

export type VoiceCloneConfig = {
  type: 'clone'
  dashscopeVoiceId: string
  model: string
  providerAdapter: VoiceCloneProviderAdapter
}

export type VoiceConfig =
  | { type: 'stock'; voiceId: QwenTTSVoice }
  | { type: 'design'; dashscopeVoiceId: string; model?: string }
  | VoiceCloneConfig
  | { type: 'elevenlabs'; voiceId: string }
  | { type: 'ilmu'; voiceId: string }

/**
 * Returning null here is SILENT everywhere it is called: the caller falls back to a stock voice and
 * the piece narrates in the wrong voice with no error. A row that has a provider voice id but whose
 * (adapter, model) pair does not bind is therefore not "no clone" — it is a clone we can no longer
 * address, and the operator has to be told. `registerVoiceClone` stores `data.output.target_model`
 * verbatim, so a provider-side model rename lands here rather than at enrollment.
 */
export function voiceCloneConfigFromStoredRow(row: {
  dashscope_voice_id?: unknown
  dashscope_model?: unknown
  provider_adapter?: unknown
} | null): VoiceCloneConfig | null {
  if (typeof row?.dashscope_voice_id !== 'string' || row.dashscope_voice_id.length === 0) return null

  if (
    typeof row.dashscope_model !== 'string'
    || !isVoiceCloneProviderBinding(row.provider_adapter, row.dashscope_model)
  ) {
    console.error(
      '[tts-provider] cloned voice has an unbindable provider pairing — falling back to a stock voice:',
      { providerAdapter: row.provider_adapter, dashscopeModel: row.dashscope_model },
    )
    return null
  }

  return {
    type: 'clone',
    dashscopeVoiceId: row.dashscope_voice_id,
    model: row.dashscope_model,
    providerAdapter: row.provider_adapter,
  }
}

// ============================================
// PROVIDER INTERFACE
// ============================================

export interface TTSOptions {
  instructions?: string
  model?: string
}

export interface TTSProvider {
  name: string
  modelName: string
  defaultChunkSize: number
  synthesize(text: string, voiceId: string, options?: TTSOptions): Promise<ArrayBuffer>
  prepareText(text: string): string
}

// ============================================
// PROVIDER FACTORY
// ============================================

let dashScopeProviderInstance: TTSProvider | undefined
let elevenLabsProviderInstance: TTSProvider | undefined
let ilmuProviderInstance: TTSProvider | undefined

/**
 * Get the appropriate TTSProvider for a given VoiceConfig.
 * Lazily instantiates providers on first use.
 */
export function getProvider(config: VoiceConfig): TTSProvider {
  if (config.type === 'elevenlabs') {
    if (!elevenLabsProviderInstance) {
      elevenLabsProviderInstance = new ElevenLabsProvider()
    }
    return elevenLabsProviderInstance
  }

  if (config.type === 'ilmu') {
    // Refused HERE, before any vendor spend. `getProviderName` also refuses an
    // 'ilmu' config, but it is called at the END of the shared audio pipeline —
    // after every chunk has been synthesised and paid for. A gate that fires after
    // the money is not a gate.
    throw new Error(
      'ilmu voices are not wired into the shared audio pipeline yet — widen AudioFileMetadata.provider and getProviderName together before routing ILMU through it.'
    )
  }

  // A clone provider captures the complete server-resolved row binding. The
  // public voice-id string remains an identifier only; adapter and model are
  // never encoded into it or reconstructed from it later.
  if (config.type === 'clone') {
    if (!isVoiceCloneProviderBinding(config.providerAdapter, config.model)) {
      throw new Error('Unsupported cloned voice adapter/model binding')
    }
    const provider = getDashScopeVoiceCloneAdapter(config.providerAdapter)
    const dashScopeProvider = getDashScopeProvider()
    return {
      name: 'dashscope',
      modelName: config.model,
      defaultChunkSize: dashScopeProvider.defaultChunkSize,
      prepareText: (text) => dashScopeProvider.prepareText(text),
      synthesize: async (text, voiceId) => {
        if (voiceId !== getVoiceIdFromConfig(config)) {
          throw new Error('Clone provider received a different voice ID')
        }
        return (await provider.synthesize({
          text,
          voiceId: config.dashscopeVoiceId,
          deadlineMs: undefined,
        })).audioBuffer
      },
    }
  }

  // DashScope handles stock and design types.
  return getDashScopeProvider()
}

function getDashScopeProvider(): TTSProvider {
  if (!dashScopeProviderInstance) {
    dashScopeProviderInstance = new DashScopeProvider()
  }
  return dashScopeProviderInstance
}

/**
 * Extract the voice ID string to pass to a TTSProvider.synthesize() call.
 * Maps from the VoiceConfig discriminated union to a flat voice ID string.
 */
export function getVoiceIdFromConfig(config: VoiceConfig): string {
  switch (config.type) {
    case 'stock':
      return config.voiceId
    case 'design':
      return config.dashscopeVoiceId
    case 'clone':
      return `clone:${config.dashscopeVoiceId}`
    case 'elevenlabs':
      return config.voiceId
    case 'ilmu':
      return config.voiceId
    default:
      return (config as VoiceConfig).type
  }
}

/**
 * Determine the provider name from a VoiceConfig.
 *
 * Only the podcast/wizard audio pipeline calls this, and its metadata type
 * persists 'dashscope' | 'elevenlabs' — an 'ilmu' config does not flow there
 * today. It used to fall through to 'dashscope' for anything non-ElevenLabs,
 * which meant the day an ILMU voice IS wired into reels or Story Studio
 * narration, this would silently persist the wrong provider against the audio
 * rather than fail. Throwing matches what `synthesizeSpeechWithConfig` already
 * does for the same config, and turns a future silent mislabel into an obvious
 * one-line fix (widen this union and `AudioFileMetadata.provider` together).
 */
export function getProviderName(config: VoiceConfig): 'dashscope' | 'elevenlabs' {
  switch (config.type) {
    case 'elevenlabs':
      return 'elevenlabs'
    case 'stock':
    case 'design':
    case 'clone':
      return 'dashscope'
    case 'ilmu':
      throw new Error(
        'ilmu voices have no provider name in AudioFileMetadata yet — widen that union before routing ILMU through the shared audio pipeline.'
      )
  }
}

// ============================================
// VOICE CONFIG VALIDATION
// ============================================

const VALID_VOICE_CONFIG_TYPES = ['stock', 'design', 'clone', 'elevenlabs', 'ilmu'] as const
// ElevenLabs voice IDs are 20-char alphanumeric strings
const ELEVENLABS_VOICE_ID_PATTERN = /^[a-zA-Z0-9]{15,30}$/

/**
 * Validate a VoiceConfig from an untrusted source (request body).
 * Returns null if valid, or an error message string if invalid.
 */
export function validateVoiceConfig(config: unknown): string | null {
  if (!config || typeof config !== 'object') {
    return 'Voice config must be an object'
  }

  const c = config as Record<string, unknown>

  if (!c.type || !VALID_VOICE_CONFIG_TYPES.includes(c.type as typeof VALID_VOICE_CONFIG_TYPES[number])) {
    return `Invalid voice config type: ${String(c.type)}. Must be one of: ${VALID_VOICE_CONFIG_TYPES.join(', ')}`
  }

  if (c.type === 'elevenlabs') {
    if (!c.voiceId || typeof c.voiceId !== 'string') {
      return 'ElevenLabs voice config must include a voiceId string'
    }
    if (!ELEVENLABS_VOICE_ID_PATTERN.test(c.voiceId)) {
      return 'Invalid ElevenLabs voice ID format'
    }
  }

  if (c.type === 'stock') {
    if (!c.voiceId || typeof c.voiceId !== 'string') {
      return 'Stock voice config must include a voiceId string'
    }
  }

  if (c.type === 'design') {
    if (!c.dashscopeVoiceId || typeof c.dashscopeVoiceId !== 'string') {
      return 'Design voice config must include a dashscopeVoiceId string'
    }
  }

  if (c.type === 'clone') {
    if (!c.dashscopeVoiceId || typeof c.dashscopeVoiceId !== 'string') {
      return 'Clone voice config must include a dashscopeVoiceId string'
    }
    if (!isVoiceCloneProviderBinding(c.providerAdapter, c.model)) {
      return 'Clone voice config must include a supported providerAdapter and model binding'
    }
  }

  if (c.type === 'ilmu') {
    if (!c.voiceId || typeof c.voiceId !== 'string') {
      return 'ILMU voice config must include a voiceId string'
    }
    // Closed roster (voice_1/voice_2/voice_3) — validated against the model registry.
    if (!isValidVoiceForModel(ILMU_TTS_MODEL, c.voiceId)) {
      return 'Invalid ILMU voice ID'
    }
  }

  return null
}
