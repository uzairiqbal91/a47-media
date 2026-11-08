import { describe, expect, it } from 'vitest'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { selectCarouselSlideArchetype } from '@/lib/content/render-html-carousel'
import {
  carouselBodyFallbackCandidates,
  carouselSlideKindForPosition,
  compileCarouselGenerationCopyContracts,
  holdsQuotation,
  normalizeCarouselCopyForSlots,
} from '@/lib/content/carousel-copy-fit'

/**
 * ENG-1972 (production, 8 Nov, andre-trungphan, Ronaldo retirement carousel, variant 884fe8dc).
 * Slide 4 shipped "Ronaldo said." (its quote cut away) and slide 5 shipped with no words at all.
 */

describe('slide 4 — a body quoting mid-sentence is never cut to its attribution', () => {
  const QUOTED = 'Ronaldo said it was time to “pass it on to the future.”'

  it('counts as a quotation', () => {
    expect(holdsQuotation(QUOTED)).toBe(true)
    expect(holdsQuotation('“It\'s not about what you do.” — Kenn Ricci')).toBe(true)
    // A two-word scare quote is not a speaker's words; plain text is not either.
    expect(holdsQuotation('The so-called “golden visa” scheme grew again.')).toBe(false)
    expect(holdsQuotation('Ronaldo said it was time to move on.')).toBe(false)
  })

  it('offers the body whole, never "Ronaldo said."', () => {
    const candidates = carouselBodyFallbackCandidates({
      current: { headline: 'Three titles', body: QUOTED },
      planned: [
        { headline: 'Three titles', body: QUOTED },
        { headline: 'Three titles', body: 'Ronaldo said.' },
      ],
      slot: { maxWords: 16, maxCharacters: 90 },
      completeProse: true,
    })
    expect(candidates).toEqual([{ text: QUOTED, fallback: 'smaller_type' }])
    expect(candidates.some((candidate) => candidate.text === 'Ronaldo said.')).toBe(false)
  })

  it('a plain body still gets its shortened candidates', () => {
    const candidates = carouselBodyFallbackCandidates({
      current: { headline: 'Three titles', body: 'He won Euro 2016. He won two Nations Leagues. He retires now.' },
      planned: [],
      slot: { maxWords: 6, maxCharacters: 60 },
      completeProse: true,
    })
    expect(candidates.some((candidate) => candidate.fallback === 'shortened')).toBe(true)
  })
})

describe('slide 5 — a slide with words keeps the text layout the deck pass wrote them for', () => {
  const forbidden = {
    box: { x: 0, y: 0, width: 0.02, height: 0.02 }, align: 'center', maxLines: 0, maxWords: 0, minLines: 0, minWords: 0,
    overflow: 'fit', presence: 'forbidden', targetLines: 0, verticalAlign: 'top',
  }
  const base = DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0]
  const imageOnly = {
    source: 'reconciled_component_analysis',
    mediaBox: { x: 0, y: 0, width: 1, height: 1 },
    warnings: [],
    confidence: 0.98,
    photoSpots: [{ box: { x: 0, y: 0, width: 1, height: 1 }, overlayRoles: [] }],
    semanticElements: [],
    overlayTreatments: [],
  }
  // The copied look (@trans.paperitem): five content slides, the last three photo-only, no closer.
  const profile = {
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceKind: 'reference_set',
    referenceCount: 5,
    slideArchetypes: [
      {
        ...base, id: 'catalog-overview', role: 'text_editorial', mediaMode: 'inset_card', slots: {
          body: { box: { x: 0.15, y: 0.38, width: 0.7, height: 0.08 }, align: 'center', maxLines: 2, maxWords: 6, minLines: 1, minWords: 2, overflow: 'fit', presence: 'optional', targetLines: 1, verticalAlign: 'top' },
          headline: { box: { x: 0.1, y: 0.24, width: 0.8, height: 0.14 }, align: 'center', maxLines: 2, maxWords: 4, minLines: 1, minWords: 1, overflow: 'fit', presence: 'required', targetLines: 1, verticalAlign: 'center' },
        },
      },
      { ...base, id: 'arch-mockup-showcase', role: 'photo_explainer', mediaMode: 'full_bleed', slots: { body: forbidden, headline: forbidden } },
      ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.filter((archetype) => ['cover', 'close_cta', 'screenshot_card'].includes(archetype.role)),
    ],
    referenceSequence: [1, 2, 3, 4, 5].map((position) => ({
      position,
      slideClass: 'content',
      archetypeId: position === 1 ? 'catalog-overview' : 'arch-mockup-showcase',
      layout: imageOnly,
    })),
  } as never
  const kind = carouselSlideKindForPosition(5, 5)
  const words = { position: 5, kind, headline: 'One last match', body: 'His Portugal farewell was a win.', resolvedImageUrl: 'https://example.com/ronaldo.jpg' }

  it('the deck pass wrote slide 5 for a text layout with a required headline', () => {
    const contract = compileCarouselGenerationCopyContracts(profile, 5, {})[4]
    expect(contract.archetypeId).toBe('catalog-overview')
    expect(contract.headline.presence).toBe('required')
  })

  it('before: the position match picked the photo-only layout, and the slot rules blanked both lines', () => {
    const pick = selectCarouselSlideArchetype(profile, words as never, 5)
    expect(pick.id).toBe('arch-mockup-showcase')
    const normalized = normalizeCarouselCopyForSlots({ ...words, styleArchetypeId: pick.id, styleArchetypeRole: pick.role } as never, profile)
    expect([normalized.headline, normalized.body]).toEqual(['', ''])
  })

  it('after: the deck pass\'s layout is kept, and the words survive', () => {
    const pick = selectCarouselSlideArchetype(profile, words as never, 5, 'catalog-overview')
    expect(pick).toEqual({ id: 'catalog-overview', role: 'text_editorial', reason: 'deck_pass_text_layout' })
    const normalized = normalizeCarouselCopyForSlots({ ...words, styleArchetypeId: pick.id, styleArchetypeRole: pick.role } as never, profile)
    expect(normalized.headline).toBe('One last match')
    expect(normalized.body).toBe('His Portugal farewell was a win.')
  })

  it('unchanged when the deck pass chose the same layout, or the slide has no words', () => {
    expect(selectCarouselSlideArchetype(profile, { ...words, position: 4 } as never, 5, 'arch-mockup-showcase').id).toBe('arch-mockup-showcase')
    expect(selectCarouselSlideArchetype(profile, { ...words, headline: '', body: '' } as never, 5, 'catalog-overview').id).toBe('arch-mockup-showcase')
  })
})
