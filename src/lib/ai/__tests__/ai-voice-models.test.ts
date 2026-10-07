import { describe, it, expect } from 'vitest'
import { voiceoverCents } from '@/lib/usage/prices'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  AI_VOICE_MODELS,
  DASHSCOPE_FLASH_TTS_MODEL,
  ILMU_TTS_MODEL,
  REFUND_HEADROOM_MS,
  ROUTE_MAX_DURATION_S,
  SYNTHESIS_BUDGET_MS,
  billableCharacters,
  calculateVoiceCreditCost,
  countWords,
  deriveMaxChars,
  estimateSynthesisMs,
  getStockVoice,
  getVoiceModel,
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

describe('billableCharacters', () => {
  it('counts trimmed input characters, including spaces within the script', () => {
    expect(billableCharacters('  Hello world!  ')).toBe(12)
  })

  it('counts non-BMP characters once, matching the user-visible character unit', () => {
    expect(billableCharacters('😀你好')).toBe(3)
  })

  it('returns zero for empty and whitespace-only input', () => {
    expect(billableCharacters('')).toBe(0)
    expect(billableCharacters('  \n\t ')).toBe(0)
  })
})

describe('calculateVoiceCreditCost', () => {
  // AE1: floor of 1 cent — a short generation is never free
  it('charges 1 cent for a short input, never 0', () => {
    expect(calculateVoiceCreditCost(ILMU_TTS_MODEL, 12)).toBe(1)
  })

  // ENG-1142: usage cents at 2.1¢ per 1,000 characters × 2.25, rounded up, any voice.
  // This fails if billing is changed back to the previous word approximation or per-credit rate.
  it('charges 2.1¢ per 1,000 billable characters × 2.25, rounded up', () => {
    expect(calculateVoiceCreditCost(ILMU_TTS_MODEL, 1_000)).toBe(5)
    expect(calculateVoiceCreditCost(ILMU_TTS_MODEL, 1_500)).toBe(8)
    expect(calculateVoiceCreditCost(ILMU_TTS_MODEL, 3_000)).toBe(15)
    expect(calculateVoiceCreditCost(ILMU_TTS_MODEL, 10_000)).toBe(48)
  })

  it('prices every available voice model from the one price module', () => {
    for (const n of [1, 999, 1_501, 4_321]) {
      expect(calculateVoiceCreditCost(ILMU_TTS_MODEL, n)).toBe(voiceoverCents(n))
      expect(calculateVoiceCreditCost(DASHSCOPE_FLASH_TTS_MODEL, n)).toBe(voiceoverCents(n))
    }
  })

  it('rejects an unknown model rather than defaulting a rate', () => {
    expect(() => calculateVoiceCreditCost('made-up-tts', 100)).toThrow(/unknown voice model/i)
  })
})

describe('maxCharsFor', () => {
  it('never exceeds the provider’s own hard cap', () => {
    expect(maxCharsFor(ILMU_TTS_MODEL)).toBeLessThanOrEqual(
      AI_VOICE_MODELS[ILMU_TTS_MODEL].providerMaxChars
    )
  })

  /**
   * NOT "the cap fits the budget" — that assertion is unfalsifiable.
   *
   * `maxCharsFor` and `estimateSynthesisMs` are exact inverses, so
   * `estimateSynthesisMs(maxCharsFor(m))` reduces algebraically to
   * `SYNTHESIS_BUDGET_MS / SYNTHESIS_SAFETY_MARGIN` — a constant ratio that holds
   * for ANY budget, ANY cap and ANY measured constant. A test shaped that way
   * passes while someone raises the cap to 999,999 or drops the budget to 20s.
   *
   * These three test the properties that are actually falsifiable instead.
   */
  it('actually derives from the budget — a bigger budget buys a longer script', () => {
    const model = AI_VOICE_MODELS[ILMU_TTS_MODEL]
    const small = deriveMaxChars(model, 60_000)
    const large = deriveMaxChars(model, 240_000)
    expect(large).toBeGreaterThan(small)
    // Linear in the budget: 4x the time buys ~4x the characters. Replacing the
    // derivation with a hardcoded number fails here.
    expect(large / small).toBeCloseTo(4, 1)
  })

  it('respects the provider cap when the budget would allow more', () => {
    const model = AI_VOICE_MODELS[ILMU_TTS_MODEL]
    // An enormous budget must still not exceed what the vendor accepts.
    expect(Math.min(model.providerMaxChars, deriveMaxChars(model, 60_000_000)))
      .toBe(model.providerMaxChars)
  })

  it('documents why the shipped cap is below the vendor’s: 10k does NOT fit', () => {
    // The regression in one line. If this ever stops being true (a faster model,
    // a bigger budget), the cap is free to rise to the vendor limit — and this
    // failing is the signal to reconsider it, not a nuisance.
    expect(estimateSynthesisMs(ILMU_TTS_MODEL, AI_VOICE_MODELS[ILMU_TTS_MODEL].providerMaxChars))
      .toBeGreaterThan(SYNTHESIS_BUDGET_MS)
  })

  it('throws on an unknown model', () => {
    expect(() => maxCharsFor('made-up-tts')).toThrow(/unknown voice model/i)
    expect(() => estimateSynthesisMs('made-up-tts', 100)).toThrow(/unknown voice model/i)
  })
})

/**
 * The budget-vs-ceiling invariant, with INDEPENDENT numbers on each side.
 *
 * This is the one that guards the P0. Credits are deducted before the provider
 * call and returned only by the route's own catch, so the provider budget must end
 * far enough before the platform ceiling that the refund still runs.
 */
describe('synthesis budget vs the route ceiling', () => {
  it('leaves at least the declared refund headroom', () => {
    expect(ROUTE_MAX_DURATION_S * 1000 - SYNTHESIS_BUDGET_MS).toBeGreaterThanOrEqual(REFUND_HEADROOM_MS)
  })

  /**
   * Anti-drift, and the only test here that reads production source.
   *
   * `maxDuration` must be a literal for Next.js to statically read it, so it can
   * never import `ROUTE_MAX_DURATION_S`. Two independent literals with nothing
   * tying them together is exactly the drift this whole fix was about, so the tie
   * is asserted instead.
   */
  it('route.ts declares the same ceiling this module budgets against', () => {
    // cwd-relative, not import.meta.url — under vitest's jsdom transform that is
    // not a file: URL and readFileSync rejects it.
    const src = readFileSync(resolve(process.cwd(), 'src/app/api/ai-voice/route.ts'), 'utf8')
    const declared = src.match(/export const maxDuration\s*=\s*(\d+)/)
    expect(declared).not.toBeNull()
    expect(Number(declared![1])).toBe(ROUTE_MAX_DURATION_S)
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

describe('curated stock voice registry', () => {
  it('returns approved provider metadata for DashScope and ILMU voices', () => {
    expect(getStockVoice(DASHSCOPE_FLASH_TTS_MODEL, 'Neil')).toMatchObject({
      provider: 'dashscope',
      providerLabel: 'DashScope Qwen',
      gender: 'male',
      languageOrCharacter: expect.stringContaining('English'),
      group: 'news-documentary',
    })
    expect(getStockVoice(ILMU_TTS_MODEL, 'voice_1')).toMatchObject({
      provider: 'ilmu',
      languageOrCharacter: expect.stringContaining('Bahasa Melayu'),
    })
  })

  it('enables DashScope Flash at the approved 1,500-character credit rate', () => {
    expect(getVoiceModel(DASHSCOPE_FLASH_TTS_MODEL)).toMatchObject({
      available: true,
      provider: 'dashscope',
      providerModel: DASHSCOPE_FLASH_TTS_MODEL,
      outputFormat: 'wav',
      providerMaxChars: 600,
      charsPerCredit: 1_500,
    })
    expect(isValidVoiceModelId(DASHSCOPE_FLASH_TTS_MODEL)).toBe(true)
    expect(isValidVoiceForModel(DASHSCOPE_FLASH_TTS_MODEL, 'Neil')).toBe(true)
    expect(isValidVoiceForModel(DASHSCOPE_FLASH_TTS_MODEL, 'not-in-catalogue')).toBe(false)
    expect(calculateVoiceCreditCost(DASHSCOPE_FLASH_TTS_MODEL, 1_500)).toBe(8)
    expect(calculateVoiceCreditCost(DASHSCOPE_FLASH_TTS_MODEL, 1_501)).toBe(8)
  })

  it('contains exactly the 13 approved DashScope Flash voices', () => {
    const model = getVoiceModel(DASHSCOPE_FLASH_TTS_MODEL)
    if (!model) throw new Error('DashScope Flash model must remain in the catalogue')

    expect(model.voices.map((voice) => voice.id)).toEqual([
      'Neil', 'Arthur', 'Eldric Sage', 'Kai',
      'Cherry', 'Ethan', 'Serena', 'Maia',
      'Aiden', 'Andre', 'Jennifer', 'Bodega', 'Sohee',
    ])
    for (const voice of model.voices) {
      expect(voice.provider).toBe('dashscope')
      expect(voice.providerLabel).toBe('DashScope Qwen')
    }
  })

  it('gives every catalogue voice complete, unique metadata and every enabled model a positive rate', () => {
    const ids = new Set<string>()
    const slugs = new Set<string>()

    for (const model of Object.values(AI_VOICE_MODELS)) {
      if (model.available) expect(model.charsPerCredit).toBeGreaterThan(0)
      for (const voice of model.voices) {
        expect(voice.provider).toBe(model.provider)
        expect(voice.providerLabel).not.toHaveLength(0)
        expect(voice.languageOrCharacter).not.toHaveLength(0)
        expect(voice.characteristics).not.toHaveLength(0)
        expect(voice.bestFor).toHaveLength(2)
        expect(ids.has(voice.id)).toBe(false)
        expect(slugs.has(voice.slug)).toBe(false)
        ids.add(voice.id)
        slugs.add(voice.slug)
      }
    }
  })
})
