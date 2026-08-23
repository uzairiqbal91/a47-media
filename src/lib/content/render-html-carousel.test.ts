import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildAiImagePrompt,
  formatCarouselReferenceDate,
  selectCarouselSlideArchetype,
} from './render-html-carousel'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from './carousel-style-profile'

describe('buildAiImagePrompt', () => {
  it('uses the unmatched slide copy and reserves the HTML/CSS text region', () => {
    const prompt = buildAiImagePrompt({
      position: 3,
      total: 5,
      articleTitle: 'Court orders compensation',
      headline: 'Why the ruling matters',
      body: 'The judgment establishes compensation for thirteen activists.',
      brandContext: 'Use a restrained teal and black editorial look.',
    })

    expect(prompt).toContain('slide 3 of 5')
    expect(prompt).toContain('Slide headline: Why the ruling matters')
    expect(prompt).toContain('Slide meaning: The judgment establishes compensation')
    expect(prompt).toContain('lower HTML/CSS text panel')
    expect(prompt).toContain('Do not draw words')
  })
})

describe('formatCarouselReferenceDate', () => {
  it('formats the article date with the locale detected from the reference badge', () => {
    expect(formatCarouselReferenceDate('2026-08-04', {
      locale: 'ms-MY',
      format: 'day_month_year',
    })).toBe('4 Ogos 2026')
  })

  it('honours a detected month-first date format', () => {
    expect(formatCarouselReferenceDate('2026-08-04', {
      locale: 'en-US',
      format: 'month_day_year',
    })).toBe('August 4, 2026')
  })

  it('does not invent a date when the story has none', () => {
    expect(formatCarouselReferenceDate(undefined, {
      locale: 'ms-MY',
      format: 'day_month_year',
    })).toBeUndefined()
  })
})

describe('selectCarouselSlideArchetype', () => {
  it('maps slides by content role and media rather than carousel index', () => {
    expect(selectCarouselSlideArchetype(DEFAULT_CAROUSEL_STYLE_PROFILE, {
      position: 1,
      kind: 'cover',
      headline: 'Court orders compensation',
      resolvedImageUrl: 'https://example.com/cover.jpg',
    })).toEqual({
      id: 'cover',
      role: 'cover',
      reason: 'first_slide',
    })
    expect(selectCarouselSlideArchetype(DEFAULT_CAROUSEL_STYLE_PROFILE, {
      position: 2,
      kind: 'news',
      headline: 'What happened next',
      resolvedImageUrl: 'https://example.com/news.jpg',
    }).role).toBe('photo_explainer')
    expect(selectCarouselSlideArchetype(DEFAULT_CAROUSEL_STYLE_PROFILE, {
      position: 2,
      kind: 'news',
      headline: 'What happened next',
    }).role).toBe('text_editorial')
    expect(selectCarouselSlideArchetype(DEFAULT_CAROUSEL_STYLE_PROFILE, {
      position: 3,
      kind: 'receipt',
      headline: 'The documents',
      resolvedImageUrl: 'https://example.com/document.jpg',
    }).role).toBe('screenshot_card')
    expect(selectCarouselSlideArchetype(DEFAULT_CAROUSEL_STYLE_PROFILE, {
      position: 5,
      kind: 'close',
      headline: 'Follow us for more',
    }).role).toBe('close_cta')
  })

  it('uses positional reference styles and does not suppress final-slide media', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 2,
      referenceSequence: [
        { position: 1, archetypeId: 'cover' },
        { position: 2, archetypeId: 'screenshot-card' },
      ],
    }
    expect(selectCarouselSlideArchetype(profile, {
      position: 2,
      kind: 'news',
      headline: 'Government wins reprieve',
      body: 'The court upheld the payment freeze.',
      resolvedImageUrl: 'https://example.com/court.jpg',
    }, 2)).toEqual({
      id: 'screenshot-card',
      role: 'screenshot_card',
      reason: 'reference_position_match',
    })

    expect(selectCarouselSlideArchetype(DEFAULT_CAROUSEL_STYLE_PROFILE, {
      position: 2,
      kind: 'close',
      headline: 'Government wins reprieve',
      resolvedImageUrl: 'https://example.com/court.jpg',
    }, 2).role).toBe('photo_explainer')
  })
})

/**
 * The two url arrays have OPPOSITE contracts, and the bug was that both were compacted.
 *
 * `renderHtmlCarouselForRun` needs a browser, a run row, a style profile and a live Supabase
 * client, so its return value is not reachable from a unit test without mocking the very thing
 * under test. What IS checkable, and is the whole defect, is which of the two writes compacts.
 *
 * WHAT WENT WRONG. `urls` is `new Array(slides.length).fill('')` and a slide whose copy is
 * `blocked` never assigns `urls[index]`. Returning `urls.filter(Boolean)` closed that hole, so
 * every later slide shifted down one: `regenerate-slide` returns `imageUrls[slideIndex]` and the
 * panel maps `imageUrls[index]` onto its items, while the per-slide `content.image_url` stayed
 * correct — the screen and the database disagreeing about which picture is slide 3.
 *
 * WHY THE DB COLUMN STAYS COMPACTED. `generated_image_urls` is iterated by the publish surfaces to
 * upload files; an '' there is a broken upload, not a gap. `render-native-graphic.ts` documents the
 * same split.
 */
describe('slide url contracts — position-aligned out, compacted to the DB', () => {
  const SOURCE = readFileSync(resolve(__dirname, './render-html-carousel.ts'), 'utf8')

  it('the RETURNED imageUrls is position-aligned, never compacted', () => {
    expect(SOURCE).toContain('imageUrls: urls,')
    expect(SOURCE).not.toContain('imageUrls: urls.filter(Boolean)')
  })

  it('the DB column generated_image_urls IS compacted', () => {
    expect(SOURCE).toContain('generated_image_urls: urls.filter(Boolean)')
  })

  it('the array is allocated per slide, so an index means a position', () => {
    expect(SOURCE).toContain("new Array<string>(context.input.slides.length).fill('')")
  })

  it('keeps the layered renderer on GPT Image 2 with Seedream as its background-only fallback', () => {
    expect(SOURCE).toContain("contentAssetModel: 'gpt-image-2'")
    expect(SOURCE).toContain("contentAssetFallbackModels: ['seedream']")
    expect(SOURCE).toContain('fallbackModels: options.contentAssetFallbackModels')
  })
})
