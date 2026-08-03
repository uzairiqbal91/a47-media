import { describe, it, expect } from 'vitest'
import {
  AI_VOICE_MODELS,
  ILMU_TTS_MODEL,
  calculateVoiceCreditCost,
  countWords,
  isValidVoiceForModel,
  isValidVoiceModelId,
  maxCharsFor,
} from '../ai-voice-models'

describe('countWords', () => {
  it('counts whitespace-delimited tokens', () => {
    expect(countWords('Selamat pagi semua')).toBe(3)
  })

  it('collapses runs of spaces, newlines, and tabs so formatting never inflates the charge', () => {
    expect(countWords('  satu   dua\n\ntiga\t\tempat  ')).toBe(4)
  })

  it('returns 0 for empty and whitespace-only input', () => {
    expect(countWords('')).toBe(0)
    expect(countWords('   \n\t ')).toBe(0)
  })
})

describe('calculateVoiceCreditCost', () => {
  // AE1: floor of 1 — a short generation is never free
  it('charges 1 credit for a 12-word input, never 0', () => {
    expect(calculateVoiceCreditCost(ILMU_TTS_MODEL, 12)).toBe(1)
  })

  // AE2: rate boundary at 150 words/credit
  it('charges 1 at 150 words, 2 at 151, 2 at 300', () => {
    expect(calculateVoiceCreditCost(ILMU_TTS_MODEL, 150)).toBe(1)
    expect(calculateVoiceCreditCost(ILMU_TTS_MODEL, 151)).toBe(2)
    expect(calculateVoiceCreditCost(ILMU_TTS_MODEL, 300)).toBe(2)
  })

  it('reads the rate from per-model config, not a hardcoded constant', () => {
    const rate = AI_VOICE_MODELS[ILMU_TTS_MODEL].wordsPerCredit
    expect(calculateVoiceCreditCost(ILMU_TTS_MODEL, rate * 7)).toBe(7)
  })

  it('rejects an unknown model rather than defaulting a rate', () => {
    expect(() => calculateVoiceCreditCost('made-up-tts', 100)).toThrow(/unknown voice model/i)
  })
})

describe('maxCharsFor', () => {
  it('returns 10000 for ilmu-tts-v2, read from config', () => {
    expect(maxCharsFor(ILMU_TTS_MODEL)).toBe(10_000)
    expect(maxCharsFor(ILMU_TTS_MODEL)).toBe(AI_VOICE_MODELS[ILMU_TTS_MODEL].maxChars)
  })

  it('throws on an unknown model', () => {
    expect(() => maxCharsFor('made-up-tts')).toThrow(/unknown voice model/i)
  })
})

describe('model + voice validation', () => {
  it('accepts the registered model and its three voices', () => {
    expect(isValidVoiceModelId(ILMU_TTS_MODEL)).toBe(true)
    for (const v of ['voice_1', 'voice_2', 'voice_3']) {
      expect(isValidVoiceForModel(ILMU_TTS_MODEL, v)).toBe(true)
    }
  })

  it('rejects unknown models and unknown voices', () => {
    expect(isValidVoiceModelId('elevenlabs-v3')).toBe(false)
    expect(isValidVoiceForModel(ILMU_TTS_MODEL, 'voice_4')).toBe(false)
    expect(isValidVoiceForModel('made-up-tts', 'voice_1')).toBe(false)
  })
})
