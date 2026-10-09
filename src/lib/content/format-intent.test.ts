import { describe, expect, it } from 'vitest'

import {
  carouselPhotoAsk,
  descriptionAsksForSingleCard,
  extractSlideCountFromDescription,
  photoPolicyAfterLatestAsk,
  readFormatIntent,
} from './format-intent'

describe('ENG-609 — a "single card" in the description', () => {
  it.each([
    'A single card for the daily_brief bucket',
    'a 2-slide single card on UAE weather',
    'Single-card quick update',
  ])('matches: %s', (description) => {
    expect(descriptionAsksForSingleCard(description)).toBe(true)
  })

  it.each([
    'a single-page carousel on the gold price',
    'one image on the gold price',
    'a single slide',
    'a 1-slide carousel',
    'a single cardholder story',
  ])('does NOT match a one-slide ask or a near miss: %s', (description) => {
    expect(descriptionAsksForSingleCard(description)).toBe(false)
  })

  it('is not a digit-count: "single card" contributes no slide number of its own', () => {
    expect(extractSlideCountFromDescription('a single card')).toBeUndefined()
    expect(extractSlideCountFromDescription('a 2-slide single card')).toBe(2)
  })
})

describe('ENG-609 — readFormatIntent keeps endCard only on a carousel, and only as true', () => {
  const intent = (raw: Record<string, unknown>) => readFormatIntent({ format_intent: raw })

  it('reads a carousel end card back', () => {
    expect(intent({ modality: 'carousel', description: 'A single card', slides: 2, endCard: true }))
      .toMatchObject({ modality: 'carousel', slides: 2, endCard: true })
  })

  it('drops it on every other modality, and drops anything that is not exactly true', () => {
    // runs.metadata is client-writable: a tampered "yes" string must not become an end card.
    expect(intent({ modality: 'text', description: 'x', textKind: 'non_article', endCard: true }))
      .not.toHaveProperty('endCard')
    expect(intent({ modality: 'carousel', description: 'x', endCard: 'yes' })).not.toHaveProperty('endCard')
    expect(intent({ modality: 'carousel', description: 'x', endCard: 1 })).not.toHaveProperty('endCard')
    expect(intent({ modality: 'carousel', description: 'x' })).not.toHaveProperty('endCard')
  })
})

describe('ENG-1138 — a stored painter choice', () => {
  const intent = (raw: Record<string, unknown>) => readFormatIntent({ format_intent: raw })

  it('reads a saved gpt-image-2 as GPT Image 2.5 Flare, and an unknown model as no choice', () => {
    expect(intent({ modality: 'carousel', description: 'x', carouselImageModel: 'gpt-image-2' }))
      .toMatchObject({ carouselImageModel: 'gpt-image-2.5-flare' })
    expect(intent({ modality: 'carousel', description: 'x', carouselImageModel: 'dall-e-3' }))
      .not.toHaveProperty('carouselImageModel')
  })
})

describe('ENG-891 — one reading of "the operator asked for real photos"', () => {
  it('is a policy that places photos, "no illustrations", or the operator\'s own photos', () => {
    expect(carouselPhotoAsk({ photoPolicy: 'real_photos' })).toBe(true)
    expect(carouselPhotoAsk({ photoPolicy: 'real_photos_with_people' })).toBe(true)
    expect(carouselPhotoAsk({ noIllustrations: true })).toBe(true)
    expect(carouselPhotoAsk({ operatorPhotoCount: 2 })).toBe(true)
    expect(carouselPhotoAsk({ photoPolicy: 'illustrations_only' })).toBe(false)
    expect(carouselPhotoAsk({})).toBe(false)
  })

  it('ENG-1162 — a later photo ask on this paint outranks a stored illustrations-only policy', () => {
    expect(photoPolicyAfterLatestAsk('illustrations_only', 3)).toBe('real_photos')
    expect(photoPolicyAfterLatestAsk('illustrations_only', 0)).toBe('illustrations_only')
    expect(photoPolicyAfterLatestAsk('real_photos_with_people', 2)).toBe('real_photos_with_people')
    expect(photoPolicyAfterLatestAsk(undefined, 1)).toBe('real_photos')
    expect(photoPolicyAfterLatestAsk(undefined, 0)).toBeUndefined()
  })
})
