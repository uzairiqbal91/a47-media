/**
 * TTS Provider abstraction layer.
 *
 * Defines a common interface for TTS providers (DashScope, ElevenLabs)
 * and provides a factory function to route VoiceConfig to the correct provider.
 */

import type { VoiceConfig } from './dashscope-tts'

// ============================================
// PROVIDER INTERFACE
// ============================================

export interface TTSOptions {
  instructions?: string
  model?: string
}

export interface TTSProvider {
  name: string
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
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { ElevenLabsProvider } = require('./elevenlabs-tts')
      elevenLabsProviderInstance = new ElevenLabsProvider() as TTSProvider
    }
    return elevenLabsProviderInstance
  }

  // DashScope handles both 'stock' and 'clone' types
  if (!dashScopeProviderInstance) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DashScopeProvider } = require('./dashscope-tts')
    dashScopeProviderInstance = new DashScopeProvider() as TTSProvider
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
    case 'clone':
      return `clone:${config.dashscopeVoiceId}`
    case 'elevenlabs':
      return config.voiceId
  }
}

/**
 * Determine the provider name from a VoiceConfig.
 */
export function getProviderName(config: VoiceConfig): 'dashscope' | 'elevenlabs' {
  return config.type === 'elevenlabs' ? 'elevenlabs' : 'dashscope'
}
