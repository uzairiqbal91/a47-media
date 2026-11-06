import { describe, expect, it } from 'vitest'

import {
  CLASSIFY_VERSION,
  classifyPrompt,
  estimateUsd,
  isClassified,
  mergeClassification,
  normaliseClassification,
  typeOf,
} from '../classify-labels.mjs'

describe('typeOf', () => {
  it('takes the type from the source, with no model call', () => {
    expect(typeOf('meta_ad_library')).toBe('paid_ad')
    expect(typeOf('tiktok_creative_center')).toBe('paid_ad')
    expect(typeOf('tiktok_competitor_profile')).toBe('brand_post')
    expect(typeOf('tiktok_trending_post')).toBe('trend_post')
    expect(typeOf('nope')).toBeNull()
  })
})

describe('normaliseClassification', () => {
  it('keeps a clear answer and drops blank or repeated names', () => {
    expect(
      normaliseClassification({
        isAd: false,
        isAdReason: '  An AI   cartoon loop with no product. ',
        famousPeople: true,
        famousNames: ['Greg Heffley', ' Greg Heffley', ''],
        confidence: 1.4,
      }),
    ).toEqual({
      isAd: false,
      isAdReason: 'An AI cartoon loop with no product.',
      famousPeople: true,
      famousNames: ['Greg Heffley'],
      classifyConfidence: 1,
    })
  })

  it('accepts "true"/"false" strings and clears names when nobody famous is shown', () => {
    expect(normaliseClassification({ isAd: 'true', famousPeople: 'false', famousNames: ['x'] })).toMatchObject({
      isAd: true,
      famousPeople: false,
      famousNames: [],
      isAdReason: 'Promotes a product or brand.',
    })
  })

  it('refuses an answer with no clear yes or no, so the row is retried', () => {
    expect(() => normaliseClassification(null)).toThrow(/no JSON/)
    expect(() => normaliseClassification({ famousPeople: false })).toThrow(/isAd/)
    expect(() => normaliseClassification({ isAd: true, famousPeople: 'maybe' })).toThrow(/famousPeople/)
  })
})

describe('isClassified and mergeClassification', () => {
  const result = { isAd: true, isAdReason: 'Shows the shoe.', famousPeople: false, famousNames: [], classifyConfidence: 0.9 }
  const meta = { analysedFrom: 'video', model: 'm', at: '2026-11-04T00:00:00Z' }

  it('keeps the detector labels and adds the new ones', () => {
    const merged = mergeClassification({ hook: { description: 'h' }, format: 'motion' }, 'meta_ad_library', result, meta)
    expect(merged).toMatchObject({
      hook: { description: 'h' },
      format: 'motion',
      type: 'paid_ad',
      isAd: true,
      famousPeople: false,
      classifyVersion: CLASSIFY_VERSION,
    })
    expect(isClassified(merged)).toBe(true)
  })

  it('redoes rows with no labels, half the labels, or an older version', () => {
    expect(isClassified(null)).toBe(false)
    expect(isClassified({ type: 'paid_ad', isAd: true })).toBe(false)
    expect(
      isClassified({ type: 'paid_ad', isAd: true, famousPeople: false, classifyVersion: CLASSIFY_VERSION - 1 }),
    ).toBe(false)
  })
})

describe('classifyPrompt and estimateUsd', () => {
  it('tells the model what the row is and what the detector saw', () => {
    const prompt = classifyPrompt(
      {
        source: 'tiktok_trending_post',
        advertiser: 'someone',
        text: 'Sneaker otoole #meme',
        searched_for: '#sneakertok',
        labels: { hook: { description: 'A 3D cartoon boy speaks' }, offer: 'none' },
      },
      { analysedFrom: 'video' },
    )
    expect(prompt).toContain('popular TikTok post found under a trend hashtag')
    expect(prompt).toContain('A 3D cartoon boy speaks')
    expect(prompt).toContain('You see the video.')
    expect(classifyPrompt({ source: 'meta_ad_library' }, { analysedFrom: 'text' })).toContain('no file')
  })

  it('caps video seconds and charges images only the fixed part', () => {
    const rates = { maxSeconds: 60, usdPerSecond: 0.001, usdPerCall: 0.01 }
    expect(estimateUsd({ length_seconds: 300 }, { ...rates, analysedFrom: 'video' })).toBeCloseTo(0.07)
    expect(estimateUsd({ length_seconds: null }, { ...rates, analysedFrom: 'video' })).toBeCloseTo(0.07)
    expect(estimateUsd({ length_seconds: 20 }, { ...rates, analysedFrom: 'video' })).toBeCloseTo(0.03)
    expect(estimateUsd({ length_seconds: 20 }, { ...rates, analysedFrom: 'image' })).toBeCloseTo(0.01)
  })
})
