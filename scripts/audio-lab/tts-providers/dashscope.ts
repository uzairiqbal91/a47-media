/**
 * DashScope TTS provider — wraps existing synthesizeSpeechWithConfig.
 *
 * Voice ID conventions:
 *   Stock: "Neil", "Cherry", etc. (see QWEN_TTS_VOICES)
 *   Clone: "clone:<dashscope_voice_id>" (e.g. "clone:cosyvoice_abc123")
 */

import { synthesizeSpeechWithConfig, QWEN_TTS_VOICES } from '@/lib/ai/dashscope-tts'
import type { VoiceConfig, QwenTTSVoice } from '@/lib/ai/dashscope-tts'
import type { TTSProvider, TTSOptions } from './types'

const CLONE_PREFIX = 'clone:'
const CLONE_TTS_MODEL = 'qwen3-tts-vc-2026-01-22'

export class DashScopeProvider implements TTSProvider {
  name = 'dashscope'
  defaultChunkSize = 500

  async synthesize(text: string, voiceId: string, options?: TTSOptions): Promise<ArrayBuffer> {
    const config = parseVoiceConfig(voiceId)
    const result = await synthesizeSpeechWithConfig(text, config, {
      instructions: options?.instructions,
    })
    return result.audioBuffer
  }

  async listVoices(): Promise<{ id: string; name: string }[]> {
    return QWEN_TTS_VOICES.map(v => ({ id: v.id, name: `${v.label} — ${v.description}` }))
  }
}

function parseVoiceConfig(voiceId: string): VoiceConfig {
  if (voiceId.startsWith(CLONE_PREFIX)) {
    return {
      type: 'clone',
      dashscopeVoiceId: voiceId.slice(CLONE_PREFIX.length),
      model: CLONE_TTS_MODEL,
      providerAdapter: 'qwen_tts_legacy',
    }
  }

  // Validate stock voice name
  const valid = QWEN_TTS_VOICES.some(v => v.id === voiceId)
  if (!valid) {
    const names = QWEN_TTS_VOICES.map(v => v.id).join(', ')
    throw new Error(`Unknown DashScope voice "${voiceId}". Valid stock voices: ${names}. For cloned voices use "clone:<dashscope_voice_id>".`)
  }

  return { type: 'stock', voiceId: voiceId as QwenTTSVoice }
}
