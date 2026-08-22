import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  mockGenericDashScopeSynthesis,
  mockLegacyCloneSynthesis,
  mockQwenAudioCloneSynthesis,
} = vi.hoisted(() => ({
  mockGenericDashScopeSynthesis: vi.fn(),
  mockLegacyCloneSynthesis: vi.fn(),
  mockQwenAudioCloneSynthesis: vi.fn(),
}))

vi.mock('../dashscope-tts', () => ({
  DashScopeProvider: class {
    name = 'dashscope'
    modelName = 'qwen3-tts-instruct-flash'
    defaultChunkSize = 500
    synthesize = mockGenericDashScopeSynthesis
    prepareText = (text: string) => text
  },
  getDashScopeVoiceCloneAdapter: (providerAdapter: 'qwen_tts_legacy' | 'qwen_audio') => ({
    deleteVoice: vi.fn(),
    synthesize: providerAdapter === 'qwen_tts_legacy'
      ? mockLegacyCloneSynthesis
      : mockQwenAudioCloneSynthesis,
  }),
}))
vi.mock('../elevenlabs-tts', () => ({ ElevenLabsProvider: class {} }))
vi.mock('../ilmu-tts', () => ({ IlmuProvider: class {} }))

import { getProvider, getVoiceIdFromConfig } from '../tts-provider'

describe('stored clone adapter dispatch through the shared TTS provider', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockLegacyCloneSynthesis.mockResolvedValue({ audioBuffer: new ArrayBuffer(8), requestId: 'legacy' })
    mockQwenAudioCloneSynthesis.mockResolvedValue({ audioBuffer: new ArrayBuffer(8), requestId: 'audio' })
  })

  it.each([
    ['qwen_tts_legacy', 'qwen3-tts-vc-2026-01-22', mockLegacyCloneSynthesis, mockQwenAudioCloneSynthesis],
    ['qwen_audio', 'qwen-audio-3.0-tts-flash', mockQwenAudioCloneSynthesis, mockLegacyCloneSynthesis],
  ] as const)('keeps the %s adapter and model out of the flattened voice ID', async (
    providerAdapter,
    model,
    expectedSynthesis,
    otherSynthesis,
  ) => {
    const config = {
      type: 'clone' as const,
      dashscopeVoiceId: 'stored-voice-1',
      model,
      providerAdapter,
    }
    const provider = getProvider(config)

    expect(getVoiceIdFromConfig(config)).toBe('clone:stored-voice-1')
    expect(provider.modelName).toBe(model)
    await provider.synthesize('Shared audio text', getVoiceIdFromConfig(config))

    expect(expectedSynthesis).toHaveBeenCalledWith({
      text: 'Shared audio text',
      voiceId: 'stored-voice-1',
      deadlineMs: undefined,
    })
    expect(otherSynthesis).not.toHaveBeenCalled()
    expect(mockGenericDashScopeSynthesis).not.toHaveBeenCalled()
  })

  it('rejects an adapter/model mismatch before creating a shared clone provider', () => {
    expect(() => getProvider({
      type: 'clone',
      dashscopeVoiceId: 'stored-voice-1',
      model: 'qwen3-tts-vc-2026-01-22',
      providerAdapter: 'qwen_audio',
    })).toThrow('Unsupported cloned voice adapter/model binding')
  })
})
