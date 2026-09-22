import { beforeEach, describe, expect, it, vi } from 'vitest'

const { hostSynthesis, guestSynthesis, getProvider } = vi.hoisted(() => ({
  hostSynthesis: vi.fn(),
  guestSynthesis: vi.fn(),
  getProvider: vi.fn(),
}))

vi.mock('@/lib/ai/tts-provider', () => ({
  getProvider: (...args: unknown[]) => getProvider(...args),
  getVoiceIdFromConfig: (config: { dashscopeVoiceId?: string; voiceId?: string }) =>
    config.dashscopeVoiceId ? `clone:${config.dashscopeVoiceId}` : config.voiceId,
  getProviderName: () => 'dashscope',
}))
vi.mock('@/lib/ai/dashscope-tts', () => ({
  chunkTextForTTS: (text: string) => [text],
  concatenateWavBuffers: (buffers: ArrayBuffer[]) => buffers[0],
  interleaveWithSilence: (buffers: ArrayBuffer[]) => buffers,
}))
vi.mock('@/lib/ai', () => ({ getTTSInstructions: () => '' }))

import { synthesizeAudio } from './synthesize-audio'
import type { PodcastScriptOutput } from '@/types/audio-content'

const PODCAST_SCRIPT: PodcastScriptOutput = {
  generation_meta: {
    format: 'Podcast', total_duration: '1m', word_count: 4, segment_count: 1,
    speakers: [
      { role: 'HOST', name: 'Host', personality: 'calm' },
      { role: 'GUEST', name: 'Guest', personality: 'clear' },
    ],
  },
  script: {
    segments: [{
      segment_name: 'Opening', timing: '0:00', duration_minutes: 1,
      dialogue: [
        { speaker: 'HOST', text: 'Host text' },
        { speaker: 'GUEST', text: 'Guest text' },
      ],
    }],
    sound_design: [],
  },
  quality_checks: {
    angle_fidelity: 'ok', lens_alignment: 'ok', pacing_naturalness: 'ok', word_count_check: 'ok',
  },
}

describe('shared podcast synthesis voice routing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    hostSynthesis.mockResolvedValue(new ArrayBuffer(8))
    guestSynthesis.mockResolvedValue(new ArrayBuffer(8))
    getProvider.mockImplementation((config: { dashscopeVoiceId: string }) => ({
      name: 'dashscope',
      modelName: config.dashscopeVoiceId === 'host-voice'
        ? 'qwen3-tts-vc-2026-01-22'
        : 'qwen-audio-3.0-tts-flash',
      defaultChunkSize: 500,
      prepareText: (text: string) => text,
      synthesize: config.dashscopeVoiceId === 'host-voice' ? hostSynthesis : guestSynthesis,
    }))
  })

  it('uses each speaker config instead of flattening both through the host provider', async () => {
    await synthesizeAudio({
      generation_meta: {
        format: 'Podcast', total_duration: '1m', word_count: 4, segment_count: 1,
        speakers: [
          { role: 'HOST', name: 'Host', personality: 'calm' },
          { role: 'GUEST', name: 'Guest', personality: 'clear' },
        ],
      },
      script: {
        segments: [{
          segment_name: 'Opening', timing: '0:00', duration_minutes: 1,
          dialogue: [
            { speaker: 'HOST', text: 'Host text' },
            { speaker: 'GUEST', text: 'Guest text' },
          ],
        }],
        sound_design: [],
      },
      quality_checks: {
        angle_fidelity: 'ok', lens_alignment: 'ok', pacing_naturalness: 'ok', word_count_check: 'ok',
      },
    }, {
      hostVoice: {
        type: 'clone', dashscopeVoiceId: 'host-voice',
        model: 'qwen3-tts-vc-2026-01-22', providerAdapter: 'qwen_tts_legacy',
      },
      guestVoice: {
        type: 'clone', dashscopeVoiceId: 'guest-voice',
        model: 'qwen-audio-3.0-tts-flash', providerAdapter: 'qwen_audio',
      },
    })

    expect(hostSynthesis).toHaveBeenCalledWith('Host text', 'clone:host-voice', { instructions: '' })
    expect(guestSynthesis).toHaveBeenCalledWith('Guest text', 'clone:guest-voice', { instructions: '' })
  })

})
