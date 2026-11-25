import { describe, expect, it } from 'vitest'

import { calculateSeedanceCreditsFromCompletionTokens, seedance2ProviderUsdFromTokens } from '@/lib/ai/ai-video-models'
import { calculateSeedance25FinalCredits, seedance25ProviderUsd } from '@/lib/ai/seedance-2-5-pricing'
import { falSeedanceOverflowCredits, falSeedanceProviderUsd } from '@/lib/ai/seedance-face-route'

import {
  BYTEPLUS_TAX_MULTIPLIER,
  TAVILY_ADVANCED_SEARCH_USD,
  priceImages,
  priceSeedreamLayers,
  priceVideo,
  priceVoiceover,
  withTax,
} from '../vendor-rates'

/**
 * ENG-1141 — the rate table. Every recorded figure includes the vendor's tax, and a rate taken from
 * the price list ("Our cost", already tax-inclusive) must reproduce that list exactly.
 */
describe('tax', () => {
  it('adds 7.9% for BytePlus and 8% for Alibaba, Google and fal; nothing for the others', () => {
    expect(withTax('byteplus', 1)).toBe(1.079)
    expect(withTax('dashscope', 1)).toBe(1.08)
    expect(withTax('google', 1)).toBe(1.08)
    expect(withTax('fal', 1)).toBe(1.08)
    expect(withTax('higgsfield', 1)).toBe(1)
    expect(withTax('tavily', 1)).toBe(1)
    expect(BYTEPLUS_TAX_MULTIPLIER).toBe(1.079)
  })
})

describe('price-list rates come back as the list’s tax-inclusive figure', () => {
  it('images', () => {
    expect(priceImages('byteplus', 'seedream').costUsd).toBeCloseTo(0.038, 6)
    expect(priceImages('byteplus', 'seedreamPro').costUsd).toBeCloseTo(0.1, 6)
    expect(priceImages('byteplus', 'seedreamEdit').costUsd).toBeCloseTo(0.097, 6)
    expect(priceImages('google', 'nanoBananaPro').costUsd).toBeCloseTo(0.161, 6)
    expect(priceImages('google', 'nanoBananaFlash', 2).costUsd).toBeCloseTo(0.144, 6)
    expect(priceImages('google', 'nanoBananaPro').basis).toBe('rate_table')
  })

  it('voiceover per 1,000 characters', () => {
    expect(priceVoiceover('dashscope', 1000).costUsd).toBeCloseTo(0.021, 6)
    expect(priceVoiceover('dashscope', 2500).costUsd).toBeCloseTo(0.0525, 6)
    expect(priceVoiceover('ilmu', 1000).costUsd).toBeCloseTo(0.021, 6)
  })

  it('a Seedream layer split is the existing layer price plus BytePlus tax', () => {
    const priced = priceSeedreamLayers(['1024x1024', '1024x1024', '2048x2048'])
    expect(priced?.costUsd).toBeCloseTo((0.0225 + 0.0225 + 0.045) * 1.079, 6)
    expect(priceSeedreamLayers(['nonsense'])).toBeNull()
  })

  it('Tavily advanced search is two credits at $0.008', () => {
    expect(TAVILY_ADVANCED_SEARCH_USD).toBe(0.016)
  })
})

describe('priceVideo', () => {
  it('prices a Seedance 2.0 job from its reported tokens with the credit maths’ own rate', () => {
    const priced = priceVideo({ provider: 'byteplus', model: 'seedance-2-0', resolution: '720p', outputSeconds: 5, tokens: 100_000 })
    expect(priced).toEqual({ costUsd: Number((100_000 * 7 / 1_000_000 * 1.079).toFixed(6)), basis: 'reported' })
    // The same helper the credit reconcile uses, so the two cannot disagree.
    expect(seedance2ProviderUsdFromTokens('seedance-2-0', '720p', 100_000, false)).toBeCloseTo(0.7, 9)
    // ENG-1142: usage cents = cost incl. tax × 225.
    expect(calculateSeedanceCreditsFromCompletionTokens('seedance-2-0', '720p', 100_000, false)).toBe(Math.ceil(0.7 * 1.079 * 225))
  })

  it('prices a Seedance 2.5 job from its total tokens and stored tier', () => {
    const priced = priceVideo({
      provider: 'byteplus', model: 'seedance-2-5', resolution: '1080p', outputSeconds: 5, tokens: 200_000, seedance25Tier: 'without-reference-video',
    })
    expect(priced?.basis).toBe('reported')
    expect(priced?.costUsd).toBeCloseTo(200_000 * 11.7 / 1_000_000 * 1.079, 6)
    expect(seedance25ProviderUsd(200_000, 'without-reference-video', '1080p')).toBeCloseTo(2.34, 9)
    expect(calculateSeedance25FinalCredits(200_000, 'without-reference-video', '1080p')).toBe(Math.ceil(2.34 * 1.079 * 225))
  })

  it('falls back to list price × seconds when BytePlus sent no tokens', () => {
    const priced = priceVideo({ provider: 'byteplus', model: 'seedance-2-0', resolution: '1080p', outputSeconds: 10 })
    expect(priced).toEqual({ costUsd: 4.04, basis: 'rate_table' })
  })

  it('charges a reference clip’s seconds plus the new seconds', () => {
    const priced = priceVideo({ provider: 'byteplus', model: 'seedance-2-0', resolution: '720p', outputSeconds: 5, inputSeconds: 5 })
    expect(priced?.costUsd).toBeCloseTo(0.09288 * 10 * 1.079, 6)
  })

  it('prices MiniMax H3 at fal list $0.05 / $0.08 / $0.16 a second plus fal tax (ENG-1390)', () => {
    expect(priceVideo({ provider: 'fal', model: 'minimax-h3-max', resolution: '480p', outputSeconds: 5 })?.costUsd).toBe(0.27)
    expect(priceVideo({ provider: 'fal', model: 'minimax-h3-max', resolution: '768p', outputSeconds: 1 })?.costUsd).toBe(0.0864)
    expect(priceVideo({ provider: 'fal', model: 'minimax-h3-max', resolution: '1080p', outputSeconds: 8 })?.costUsd).toBe(1.3824)
    expect(priceVideo({ provider: 'fal', model: 'minimax-h3-max-reference', resolution: '768p', outputSeconds: 5 })?.costUsd).toBe(0.432)
  })

  it('prices Kling by sound and resolution', () => {
    expect(priceVideo({ provider: 'fal', model: 'kling-3-0', resolution: '720p', outputSeconds: 10 })?.costUsd).toBeCloseTo(0.91, 6)
    expect(priceVideo({ provider: 'fal', model: 'kling-3-0', resolution: '720p', outputSeconds: 10, sound: true })?.costUsd).toBeCloseTo(1.36, 6)
    // Kling direct has no rate of its own: fal's list price, without fal's tax.
    expect(priceVideo({ provider: 'kling', model: 'kling-3-0', resolution: '1080p', outputSeconds: 10 })?.costUsd).toBeCloseTo(1.21 / 1.08, 6)
  })

  it('prices Wan 3.0 Prime at its per-second list rate plus Alibaba tax', () => {
    expect(priceVideo({ provider: 'dashscope', model: 'wan3.0-t2v', resolution: '720p', outputSeconds: 5 })?.costUsd).toBeCloseTo(0.756, 6)
  })

  it('prices a fal Seedance overflow with the overflow’s own rate', () => {
    expect(priceVideo({ provider: 'fal', model: 'seedance-2-0', resolution: '720p', outputSeconds: 5 })?.costUsd)
      .toBeCloseTo(5 * 0.3024 * 1.08, 6)
    expect(falSeedanceProviderUsd('seedance-2-0', 5, '720p')).toBeCloseTo(1.512, 9)
    // 2.5: (w × h × seconds × 24 / 1024) tokens; 1080p bills at fal's higher token rate.
    expect(falSeedanceProviderUsd('seedance-2-5', 5, '720p')).toBeCloseTo(108_000 / 1000 * 0.0214, 9)
    expect(falSeedanceProviderUsd('seedance-2-5', 5, '1080p')).toBeCloseTo(243_000 / 1000 * 0.0234, 9)
    // The usage price reads the same rate (cents = cost incl. tax × 225).
    expect(falSeedanceOverflowCredits('seedance-2-0', 5, '720p')).toBe(Math.ceil(1.512 * 1.08 * 225))
  })

  it('prices Gemini Omni at its one rate, even on a moderation fallback that kept the old model id', () => {
    expect(priceVideo({ provider: 'google', model: 'seedance-2-0', resolution: '720p', outputSeconds: 8 })?.costUsd).toBeCloseTo(0.60048, 6)
  })

  it('prices Genjutsu on the source clip’s seconds', () => {
    expect(priceVideo({ provider: 'higgsfield', model: 'genjutsu-restyle', resolution: '720p', outputSeconds: 5, inputSeconds: 10 })?.costUsd)
      .toBeCloseTo(6.81, 6)
    // Genjutsu Light bills output + input seconds at $0.10 a second at 720p (ENG-1532).
    expect(priceVideo({ provider: 'higgsfield', model: 'genjutsu-light-motion-transfer', resolution: '720p', outputSeconds: 10, inputSeconds: 10 })?.costUsd)
      .toBeCloseTo(2, 6)
  })

  it('records nothing for a model with no rate, rather than a guess', () => {
    expect(priceVideo({ provider: 'byteplus', model: 'seedance-1-5', resolution: '720p', outputSeconds: 5 })).toBeNull()
    expect(priceVideo({ provider: 'somebody-new', model: 'x', resolution: '720p', outputSeconds: 5 })).toBeNull()
  })
})
