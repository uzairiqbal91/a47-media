import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  AI_VOICE_MODELS,
  ILMU_TTS_MODEL,
  REFUND_HEADROOM_MS,
  ROUTE_MAX_DURATION_S,
  SYNTHESIS_BUDGET_MS,
  billableWords,
  calculateVoiceCreditCost,
  countWords,
  deriveMaxChars,
  estimateSynthesisMs,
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

/**
 * The spaceless-script hole, and why `countWords` alone cannot be the billing unit.
 *
 * ILMU bills us per input CHARACTER from a shared prepaid pool. A script with no
 * whitespace is one whitespace-delimited word, so at the character cap it was one
 * credit for a full-length synthesis — and because such a script also overruns the
 * time budget, the request aborted and the single credit was refunded. Repeatable,
 * free, and paid for out of the pool every other user draws on.
 */
describe('billableWords', () => {
  it('matches the plain word count for ordinary prose', () => {
    const text = 'Selamat pagi semua, ini ujian suara kami hari ini.'
    expect(billableWords(ILMU_TTS_MODEL, text)).toBe(Math.max(countWords(text), Math.ceil(text.trim().length / 6)))
  })

  it('does not let a script without spaces bill as one word', () => {
    const spaceless = 'x'.repeat(6_000)
    expect(countWords(spaceless)).toBe(1)
    expect(billableWords(ILMU_TTS_MODEL, spaceless)).toBe(1_000)
  })

  it('bills CJK text, which legitimately has no spaces, on its length', () => {
    const cjk = '这是一个测试'.repeat(200) // 1,200 chars, zero spaces
    expect(countWords(cjk)).toBe(1)
    expect(calculateVoiceCreditCost(ILMU_TTS_MODEL, billableWords(ILMU_TTS_MODEL, cjk))).toBeGreaterThan(1)
  })

  it('is never lower than the plain word count', () => {
    const many = Array.from({ length: 400 }, () => 'a').join(' ') // 400 one-letter words
    expect(billableWords(ILMU_TTS_MODEL, many)).toBeGreaterThanOrEqual(countWords(many))
  })

  it('throws on an unknown model', () => {
    expect(() => billableWords('made-up-tts', 'hi')).toThrow(/unknown voice model/i)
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
