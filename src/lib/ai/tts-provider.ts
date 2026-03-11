/**
 * TTS Provider abstraction layer.
 *
 * Defines a common interface for TTS providers (DashScope, ElevenLabs),
 * the VoiceConfig discriminated union, and a factory function to route
 * VoiceConfig to the correct provider.
 */

import type { QwenTTSVoice } from './dashscope-tts'
import { DashScopeProvider } from './dashscope-tts'
import { ElevenLabsProvider } from './elevenlabs-tts'

// ============================================
// VOICE CONFIG (provider-neutral)
// ============================================

export type VoiceConfig =
  | { type: 'stock'; voiceId: QwenTTSVoice }
  | { type: 'design'; dashscopeVoiceId: string; model?: string }
  | { type: 'clone'; dashscopeVoiceId: string; model?: string }
  | { type: 'elevenlabs'; voiceId: string }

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

  // DashScope handles 'stock', 'design', and 'clone' types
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
    default:
      return (config as VoiceConfig).type
  }
}

/**
 * Determine the provider name from a VoiceConfig.
 */
export function getProviderName(config: VoiceConfig): 'dashscope' | 'elevenlabs' {
  return config.type === 'elevenlabs' ? 'elevenlabs' : 'dashscope'
}

// ============================================
// VOICE CONFIG VALIDATION
// ============================================

const VALID_VOICE_CONFIG_TYPES = ['stock', 'design', 'clone', 'elevenlabs'] as const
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
  }

  return null
}
