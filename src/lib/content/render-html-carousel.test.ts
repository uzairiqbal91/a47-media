import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildAiImagePrompt,
  buildAiReferencePayload,
  selectContentReferenceUrls,
  formatCarouselReferenceDate,
  selectCarouselSlideArchetype,
  unresolvedCarouselPhotoReason,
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

  it('refuses to approximate a named person when no verified photo survived the gate', () => {
    const prompt = buildAiImagePrompt({
      position: 1,
      total: 5,
      articleTitle: 'Anthony Loke opens Penang Sentral',
      headline: 'Anthony Loke opens the terminal',
      body: 'The minister cut the ribbon.',
      brandContext: 'Use a restrained teal and black editorial look.',
      protectedPersonNames: ['Anthony Loke'],
    })

    expect(prompt).toContain('Do NOT depict, approximate, reconstruct, or imply the likeness')
    expect(prompt).toContain('no discernible faces')
    expect(prompt).not.toContain('Anthony Loke')
    expect(prompt).toContain('Article: the subject opens Penang Sentral')
    expect(prompt).toContain('Slide headline: the subject opens the terminal')
  })

  it('redacts leftover surname tokens so the generator cannot see Loke after Anthony Loke is stripped', () => {
    const prompt = buildAiImagePrompt({
      position: 1,
      total: 5,
      articleTitle: 'Loke opens Penang Sentral',
      headline: 'Loke cuts the ribbon',
      body: 'Loke said the hub was ready.',
      brandContext: 'Editorial look.',
      protectedPersonNames: ['Anthony Loke'],
    })
    expect(prompt).not.toContain('Loke')
    expect(prompt).not.toContain('Anthony')
    expect(prompt).toContain('the subject said the hub was ready.')
  })

  it('still bars identifiable individuals on a story that names nobody', () => {
    const prompt = buildAiImagePrompt({
      position: 2,
      total: 5,
      articleTitle: 'Commuter rail funding keeps slipping',
      headline: 'Costs keep outrunning budgets',
      body: '',
      brandContext: 'Editorial look.',
    })
    expect(prompt).toContain('Do not depict any identifiable real individual.')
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

describe('buildAiReferencePayload', () => {
  it('keeps factual content references distinct from brand style references', () => {
    const payload = buildAiReferencePayload({
      contentReferenceUrls: ['https://cdn.example/photo.jpg'],
      brandReferenceUrls: ['https://brand.example/a.png', 'https://brand.example/b.png'],
    })

    expect(payload.referenceImageUrls).toEqual([
      'https://cdn.example/photo.jpg',
      'https://brand.example/a.png',
      'https://brand.example/b.png',
    ])
    expect(payload.referenceLabels).toEqual(['content', 'style', 'style'])
  })

  it('puts content first so a provider limit never drops the factual reference', () => {
    const payload = buildAiReferencePayload({
      contentReferenceUrls: ['https://cdn.example/photo.jpg'],
      brandReferenceUrls: Array.from({ length: 6 }, (_, i) => `https://brand.example/${i}.png`),
    })
    expect(payload.referenceImageUrls[0]).toBe('https://cdn.example/photo.jpg')
    expect(payload.referenceLabels[0]).toBe('content')
  })

  it('never labels the same image both content and style', () => {
    const payload = buildAiReferencePayload({
      contentReferenceUrls: ['https://cdn.example/photo.jpg'],
      brandReferenceUrls: ['https://cdn.example/photo.jpg', 'https://brand.example/a.png'],
    })
    expect(payload.referenceImageUrls).toEqual([
      'https://cdn.example/photo.jpg',
      'https://brand.example/a.png',
    ])
    expect(payload.referenceLabels).toEqual(['content', 'style'])
  })

  it('sends no references when the workspace has none', () => {
    expect(buildAiReferencePayload({ brandReferenceUrls: [] })).toEqual({
      referenceImageUrls: [],
      referenceLabels: [],
    })
  })
})

describe('selectContentReferenceUrls', () => {
  const candidates = [
    { id: 'building', imageUrl: 'https://cdn.example/building.jpg', sourceUrl: 'https://news.example/1' },
    { id: 'portrait', imageUrl: 'https://cdn.example/portrait.jpg', sourceUrl: 'https://news.example/2' },
  ]
  const analyses = [
    {
      candidateId: 'building',
      visualSummary: 'terminal exterior',
      subjects: ['building'],
      entities: ['Penang Sentral'],
      depictsIdentifiablePeople: false,
      textDensity: 0,
      editorialPhoto: true,
      cropSuitability: 0.9,
    },
    {
      candidateId: 'portrait',
      visualSummary: 'minister at a lectern',
      subjects: ['man'],
      entities: ['Anthony Loke'],
      depictsIdentifiablePeople: true,
      textDensity: 0,
      editorialPhoto: true,
      cropSuitability: 0.9,
    },
  ]
  const score = (candidateId: string, totalScore: number) => ({
    slidePosition: 1,
    candidateId,
    semanticRelevance: totalScore,
    entityMatch: 0.8,
    sameEvent: true,
    totalScore,
    rationale: 'fixture',
    reasonCodes: [],
  })
  const gate = (candidateId: string, passed: boolean) => ({
    slidePosition: 1,
    candidateId,
    kind: 'generic' as const,
    passed,
    reasonCodes: [],
  })

  it('never offers a photograph of a real person as a generation reference', () => {
    const selected = selectContentReferenceUrls({
      match: {
        analyses,
        // The portrait scores higher and passed its gate, and is still not eligible.
        scores: [score('portrait', 0.95), score('building', 0.7)],
        gateResults: [gate('portrait', true), gate('building', true)],
      },
      candidates,
    })
    expect(selected.get(1)).toEqual(['https://cdn.example/building.jpg'])
  })

  it('does not offer a candidate its subject gate refused', () => {
    const selected = selectContentReferenceUrls({
      match: {
        analyses,
        scores: [score('building', 0.9)],
        gateResults: [gate('building', false)],
      },
      candidates,
    })
    expect(selected.get(1)).toBeUndefined()
  })

  it('offers nothing when the only person-free candidate is not https', () => {
    const selected = selectContentReferenceUrls({
      match: {
        analyses,
        scores: [score('building', 0.9)],
        gateResults: [gate('building', true)],
      },
      candidates: [{ ...candidates[0], imageUrl: 'http://cdn.example/building.jpg' }],
    })
    expect(selected.get(1)).toBeUndefined()
  })

  it('does not treat a misflagged portrait as person-free just because the boolean is false', () => {
    const selected = selectContentReferenceUrls({
      match: {
        analyses: [{
          candidateId: 'misflagged-portrait',
          visualSummary: 'minister at a lectern',
          subjects: ['man'],
          entities: ['Anthony Loke'],
          depictsIdentifiablePeople: false,
          textDensity: 0,
          editorialPhoto: true,
          cropSuitability: 0.9,
        }],
        scores: [score('misflagged-portrait', 0.9)],
        gateResults: [{
          slidePosition: 1,
          candidateId: 'misflagged-portrait',
          kind: 'generic',
          passed: true,
          reasonCodes: ['depicts_story_participant'],
        }],
      },
      candidates: [{
        id: 'misflagged-portrait',
        imageUrl: 'https://cdn.example/loke.jpg',
        sourceUrl: 'https://news.example/loke',
      }],
    })
    expect(selected.get(1)).toBeUndefined()
  })
})

describe('unresolvedCarouselPhotoReason', () => {
  it('names an identity refusal even when there are fewer photos than slides', () => {
    expect(unresolvedCarouselPhotoReason({
      matcherStatus: 'matched',
      candidateCount: 2,
      assigned: false,
      gateResults: [{
        passed: false,
        reasonCodes: ['depicts_different_person_than_named'],
      }],
      requirementKind: 'named_person',
    })).toBe('exact_person_photo_unavailable')
  })

  it('does not call a scored miss a research-limit exhaustion', () => {
    expect(unresolvedCarouselPhotoReason({
      matcherStatus: 'matched',
      candidateCount: 2,
      assigned: false,
      gateResults: [{
        passed: true,
        reasonCodes: ['named_entity_confirmed'],
      }],
      requirementKind: 'named_person',
    })).toBe('no_semantic_image_match')
  })
})
