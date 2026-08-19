import { describe, it, expect } from 'vitest'
import {
  isContentModality,
  presetSpecNameForMediaModality,
  categoryForModality,
  CONTENT_MODALITIES,
  INTENT_BOUNDS,
  clampIntentInt,
  clampSlideCount,
  extractSlideCountFromDescription,
  readFormatIntent,
} from '@/lib/content/format-intent'

describe('format-intent (#369)', () => {
  it('recognizes exactly the five modalities', () => {
    expect(CONTENT_MODALITIES).toEqual(['text', 'carousel', 'video', 'audio', 'image'])
    for (const m of CONTENT_MODALITIES) expect(isContentModality(m)).toBe(true)
    expect(isContentModality('infographic')).toBe(false)
    expect(isContentModality('hologram')).toBe(false)
    expect(isContentModality(undefined)).toBe(false)
  })

  it('maps modality to the format_specs category', () => {
    expect(categoryForModality('text')).toBe('text')
    expect(categoryForModality('audio')).toBe('audio')
    expect(categoryForModality('video')).toBe('video')
    expect(categoryForModality('carousel')).toBe('graphic')
    expect(categoryForModality('image')).toBe('graphic')
  })

  it('resolves carousel presets by slide count', () => {
    expect(presetSpecNameForMediaModality('carousel', { slides: 1 })).toBe('Single-page carousel')
    expect(presetSpecNameForMediaModality('carousel', { slides: 5 })).toBe('Carousel 5')
    expect(presetSpecNameForMediaModality('carousel', { slides: 7 })).toBe('Carousel 7')
    expect(presetSpecNameForMediaModality('carousel', { slides: 10 })).toBe('Carousel 10')
    // No hint → sensible default.
    expect(presetSpecNameForMediaModality('carousel', {})).toBe('Carousel 7')
  })

  it('resolves video presets by duration', () => {
    expect(presetSpecNameForMediaModality('video', { seconds: 30 })).toBe('30-second video')
    expect(presetSpecNameForMediaModality('video', { seconds: 45 })).toBe('30-60 second video')
    expect(presetSpecNameForMediaModality('video', { seconds: 75 })).toBe('60-90 second video')
    expect(presetSpecNameForMediaModality('video', { seconds: 120 })).toBe('1-3 minute video')
    expect(presetSpecNameForMediaModality('video', { seconds: 200 })).toBe('Long-form video (> 3 min)')
    expect(presetSpecNameForMediaModality('video', {})).toBe('30-60 second video')
  })

  it('resolves audio presets by duration — long requests anchor Audio Essay', () => {
    // 'Audio Short' hard-locks 1-3 minutes / 4096 tokens; anything longer must
    // anchor the long-form preset or the system prompt contradicts the hint.
    expect(presetSpecNameForMediaModality('audio', {})).toBe('Audio Short')
    expect(presetSpecNameForMediaModality('audio', { seconds: 90 })).toBe('Audio Short')
    expect(presetSpecNameForMediaModality('audio', { seconds: 180 })).toBe('Audio Short')
    expect(presetSpecNameForMediaModality('audio', { seconds: 181 })).toBe('Audio Essay')
    expect(presetSpecNameForMediaModality('audio', { seconds: 600 })).toBe('Audio Essay')
  })

  it('resolves image to its preset', () => {
    expect(presetSpecNameForMediaModality('image', {})).toBe('Infographic')
  })

  it('clampIntentInt: positive ints within bounds; garbage and overshoot handled', () => {
    expect(clampIntentInt(120, INTENT_BOUNDS.maxWords)).toBe(120)
    expect(clampIntentInt('7', INTENT_BOUNDS.maxSlides)).toBe(7)
    expect(clampIntentInt(7.9, INTENT_BOUNDS.maxSlides)).toBe(8)
    expect(clampIntentInt(50_000, INTENT_BOUNDS.maxWords)).toBe(INTENT_BOUNDS.maxWords)
    expect(clampIntentInt(0, INTENT_BOUNDS.maxWords)).toBeUndefined()
    expect(clampIntentInt(-5, INTENT_BOUNDS.maxWords)).toBeUndefined()
    expect(clampIntentInt(NaN, INTENT_BOUNDS.maxWords)).toBeUndefined()
    expect(clampIntentInt('lots', INTENT_BOUNDS.maxWords)).toBeUndefined()
    expect(clampIntentInt(undefined, INTENT_BOUNDS.maxWords)).toBeUndefined()
  })

  it('clampSlideCount: hard 1-20 render band', () => {
    expect(clampSlideCount(undefined)).toBe(7)
    expect(clampSlideCount(0)).toBe(1)
    expect(clampSlideCount(1)).toBe(1)
    expect(clampSlideCount(6)).toBe(6)
    expect(clampSlideCount(20)).toBe(20)
    expect(clampSlideCount(21)).toBe(20)
    expect(clampSlideCount(50)).toBe(20)
  })

  it('readFormatIntent: valid intent passes through with clamped numbers', () => {
    expect(
      readFormatIntent({
        format_intent: {
          modality: 'text',
          description: '  an article about Python scripts  ',
          textKind: 'article',
          words: 120,
        },
      }),
    ).toEqual({
      modality: 'text',
      description: 'an article about Python scripts',
      textKind: 'article',
      words: 120,
    })
    expect(
      readFormatIntent({ format_intent: { modality: 'carousel', description: 'bold', slides: 99 } }),
    ).toEqual({ modality: 'carousel', description: 'bold', slides: INTENT_BOUNDS.maxSlides })
  })

  it('readFormatIntent: preserves only supported text kinds for text modality', () => {
    expect(readFormatIntent({
      format_intent: {
        modality: 'text',
        description: 'a video script',
        textKind: 'non_article',
      },
    })).toMatchObject({ textKind: 'non_article' })
    expect(readFormatIntent({
      format_intent: {
        modality: 'text',
        description: 'an essay',
        textKind: 'essay',
      },
    })).not.toHaveProperty('textKind')
    expect(readFormatIntent({
      format_intent: {
        modality: 'carousel',
        description: 'a graphic',
        textKind: 'article',
      },
    })).not.toHaveProperty('textKind')
  })

  it('readFormatIntent: malformed or tampered metadata degrades to undefined, never into prompts', () => {
    expect(readFormatIntent(null)).toBeUndefined()
    expect(readFormatIntent({})).toBeUndefined()
    expect(readFormatIntent({ format_intent: { modality: 'hologram', description: 'x' } })).toBeUndefined()
    expect(readFormatIntent({ format_intent: { modality: 'text' } })).toBeUndefined()
    expect(readFormatIntent({ format_intent: { modality: 'text', description: '   ' } })).toBeUndefined()
    expect(readFormatIntent({ format_intent: { modality: 'text', description: 42 } })).toBeUndefined()
    const long = readFormatIntent({
      format_intent: { modality: 'text', description: 'x'.repeat(5000), words: -3, seconds: 'soon' },
    })
    expect(long?.description).toHaveLength(INTENT_BOUNDS.descriptionMaxChars)
    expect(long?.words).toBeUndefined()
    expect(long?.seconds).toBeUndefined()
  })

  it('extractSlideCountFromDescription recovers a stated count and ignores outline headings', () => {
    // The verbatim QA-021/022 description shape: count in prose plus "Slide N:" outline lines.
    expect(extractSlideCountFromDescription(
      '5-slide Instagram carousel. Slide 1: hook. Slide 2: explain. Slide 5: CTA.',
    )).toBe(5)
    expect(extractSlideCountFromDescription('a carousel with 10 slides about gold')).toBe(10)
    expect(extractSlideCountFromDescription('Slide 1: hook. Slide 2: body.')).toBeUndefined()
    expect(extractSlideCountFromDescription('an Instagram carousel about gold')).toBeUndefined()
    expect(extractSlideCountFromDescription('99-slide carousel')).toBe(INTENT_BOUNDS.maxSlides)
    expect(extractSlideCountFromDescription(undefined)).toBeUndefined()
  })
})
