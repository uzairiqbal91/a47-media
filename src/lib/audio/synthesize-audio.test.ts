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

describe('ENG-1642 — an ILMU narrator', () => {
  const ilmuProvider = (config: { type: string }) => ({
    name: config.type === 'ilmu' ? 'ilmu' : 'dashscope',
    modelName: 'ilmu-tts-v2',
    defaultChunkSize: 2000,
    prepareText: (text: string) => text,
    synthesize: vi.fn(async () => new ArrayBuffer(8)),
  })

  beforeEach(() => vi.clearAllMocks())

  it('gets an ILMU guest of a different voice by default (one provider per piece)', async () => {
    getProvider.mockImplementation(ilmuProvider)
    const result = await synthesizeAudio(PODCAST_SCRIPT, { hostVoice: { type: 'ilmu', voiceId: 'voice_1' } })
    expect(getProvider.mock.calls.map((call) => call[0])).toEqual([
      { type: 'ilmu', voiceId: 'voice_1' },
      { type: 'ilmu', voiceId: 'voice_2' },
    ])
    expect(result.metadata.guestVoiceId).toBe('voice_2')
  })

  it('an ILMU host with a DashScope guest is refused before any voice is paid for', async () => {
    const providers: Array<ReturnType<typeof ilmuProvider>> = []
    getProvider.mockImplementation((config: { type: string }) => { const p = ilmuProvider(config); providers.push(p); return p })
    await expect(synthesizeAudio(PODCAST_SCRIPT, {
      hostVoice: { type: 'ilmu', voiceId: 'voice_2' },
      guestVoice: { type: 'stock', voiceId: 'Jennifer' },
    })).rejects.toThrow(/both voices from one provider/)
    for (const p of providers) expect(p.synthesize).not.toHaveBeenCalled()
  })
})

describe('ENG-1642 review — an ILMU piece too long for its time is refused before any spend', () => {
  beforeEach(() => vi.clearAllMocks())

  it('a 20-minute script is refused with a plain reason, and no voice is made', async () => {
    const long = { ...PODCAST_SCRIPT, script: { ...PODCAST_SCRIPT.script, segments: [{ ...PODCAST_SCRIPT.script.segments[0], dialogue: [{ speaker: 'HOST' as const, text: 'kata '.repeat(3_000) }] }] } }
    await expect(synthesizeAudio(long, { hostVoice: { type: 'ilmu', voiceId: 'voice_1' } }))
      .rejects.toThrow(/too long for the ILMU voice/)
    expect(getProvider).not.toHaveBeenCalled()
  })

  it('a short piece gets the caller\'s deadline on both voices', async () => {
    getProvider.mockImplementation((config: { type: string }) => ({
      name: config.type, modelName: 'ilmu-tts-v2', defaultChunkSize: 2000,
      prepareText: (text: string) => text, synthesize: vi.fn(async () => new ArrayBuffer(8)),
    }))
    const deadlineMs = Date.now() + 600_000
    await synthesizeAudio(PODCAST_SCRIPT, { hostVoice: { type: 'ilmu', voiceId: 'voice_3' }, deadlineMs })
    expect(getProvider.mock.calls.map((call) => call[1])).toEqual([{ deadlineMs }, { deadlineMs }])
  })
})
