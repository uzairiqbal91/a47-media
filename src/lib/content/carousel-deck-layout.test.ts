// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  DECK_TYPE_LIMITS,
  deckHeadlineCapacity,
  deckSizeGroup,
  deckSizeSteps,
  deckSlideManifest,
  deckWordsReadable,
  fitDeckGroupScale,
  type DeckFitMeasure,
} from './carousel-deck-layout'
import { readDeckLayoutRecord, withoutDeckLayoutSlide, DECK_LAYOUT_VERSION } from './carousel-deck-layout-record'
import { parseEditableCarouselManifest } from './editable-carousel-manifest'

/** A measure where each slide fits up to its own largest sizes (a stand-in for the template measure). */
function measureUpTo(limits: Record<number, { headline: number; body: number }>): DeckFitMeasure {
  return (position, sizes) => ({ headline: sizes.headlinePx <= limits[position].headline, body: sizes.bodyPx <= limits[position].body })
}

describe('ENG-2229 — inside slides share one size, set by the tightest template box', () => {
  it('takes the largest step every slide of the group fits, headline and body', () => {
    const fit = fitDeckGroupScale([2, 3, 4], measureUpTo({ 2: { headline: 88, body: 40 }, 3: { headline: 70, body: 36 }, 4: { headline: 80, body: 40 } }), { headlinePx: 88, bodyPx: 40 })
    expect(fit.headlineOverflow).toEqual([])
    expect(fit.bodyOverflow).toEqual([])
    const steps = deckSizeSteps(88, 48)
    expect(steps).toContain(fit.scale.headlinePx)
    expect(fit.scale.headlinePx).toBeLessThanOrEqual(70)
    // One step larger, slide 3 no longer fits.
    expect(steps[steps.indexOf(fit.scale.headlinePx) - 1]).toBeGreaterThan(70)
    expect(fit.scale.bodyPx).toBeLessThanOrEqual(36)
    expect(fit.scale.bodyPx).toBeGreaterThanOrEqual(DECK_TYPE_LIMITS.bodyFloorPx)
  })

  it('never goes below the readable minimum (48 / 28): a slide that does not fit even there is named, and the group is set there', () => {
    const fit = fitDeckGroupScale([2, 3], measureUpTo({ 2: { headline: 88, body: 40 }, 3: { headline: 40, body: 20 } }), { headlinePx: 88, bodyPx: 40 })
    expect(fit.headlineOverflow).toEqual([3])
    expect(fit.bodyOverflow).toEqual([3])
    expect(fit.scale).toEqual({ headlinePx: 48, bodyPx: 40 })
    expect(fit.naturalHeadlinePx).toBe(88)
    expect([DECK_TYPE_LIMITS.headlineFloorPx, DECK_TYPE_LIMITS.bodyFloorPx]).toEqual([48, 28])
  })

  it('review — an empty group takes the floors, never a cap the search never measured', () => {
    expect(fitDeckGroupScale([], measureUpTo({}), { headlinePx: 88, bodyPx: 40 }).scale).toEqual({ headlinePx: 48, bodyPx: 28 })
  })

  it('the size steps run from the cap down to the floor, the floor last', () => {
    const steps = deckSizeSteps(88, 48)
    expect(steps[0]).toBe(88)
    expect(steps.at(-1)).toBe(48)
    expect(steps.every((size, index) => index === 0 || size < steps[index - 1])).toBe(true)
  })
})

describe('ENG-2229 — the cover sizes on its own, an end card keeps its own fit', () => {
  it('groups by the template the slide is drawn in', () => {
    expect(deckSizeGroup({ kind: 'news' }, 'cover')).toBe('cover')
    expect(deckSizeGroup({ kind: 'news' }, 'content')).toBe('inside')
    expect(deckSizeGroup({ kind: 'news' }, undefined)).toBe('inside')
    // Review — a story slide on a closing template sizes with the inside slides; only an end card keeps its own fit.
    expect(deckSizeGroup({ kind: 'close' }, 'closing')).toBe('inside')
    expect(deckSizeGroup({ kind: 'news', endCard: true }, 'content')).toBe('end_card')
  })
  it('staging — a style set that names no cover template: the copy\'s own cover is the cover', () => {
    expect(deckSizeGroup({ kind: 'cover' }, 'content')).toBe('cover')
    // Review — a set that does name one keeps its own routing.
    expect(deckSizeGroup({ kind: 'cover' }, 'content', { setHasCoverTemplate: true })).toBe('inside')
  })
})

describe('ENG-2229 — every word must read on what is behind it', () => {
  const base = {
    headlineRequested: '#ffffff', headlineBase: '#ffffff', headlineContrast: 9, headlineAdjusted: false,
    headlineEmphasis: '#f2c230', headlineEmphasisAdjusted: false, bodyRequested: '#ffffff', bodyBase: '#ffffff',
    bodyContrast: 8, bodyAdjusted: false, headlinePanel: false, bodyPanel: false,
  }
  it('headline at least 3, body and eyebrow at least 4.5, the highlight at least the headline\'s', () => {
    expect(deckWordsReadable(base)).toBe(true)
    expect(deckWordsReadable({ ...base, headlineContrast: 2.4 })).toBe(false)
    expect(deckWordsReadable({ ...base, bodyContrast: 3.9 })).toBe(false)
    expect(deckWordsReadable({ ...base, headlineEmphasisContrast: 1.8 })).toBe(false)
    expect(deckWordsReadable({ ...base, eyebrowContrast: 3 })).toBe(false)
    expect(deckWordsReadable({ ...base, bodyContrast: null })).toBe(true)
  })
})

describe('ENG-2229 — every slide is saved as editable layers', () => {
  it('the background as drawn, each text block at its drawn size with its highlight colours, and the logo', () => {
    const manifest = parseEditableCarouselManifest(deckSlideManifest({
      position: 2, variantId: 'variant-1', backgroundUrl: 'https://example.test/slide-2-bg.png', logoUrl: 'https://example.test/logo.png',
      canvas: { width: 1080, height: 1350, background: '#101418' },
      composed: {
        textItems: [
          { slot: 'headline', text: 'Kohli retires from', x: 80, baseline: 900, fontSize: 64, fontWeight: 700, color: '#ffffff', fontFamily: 'Fraunces', align: 'left' },
          { slot: 'headline', text: 'international cricket', x: 80, baseline: 970, fontSize: 64, fontWeight: 700, color: '#ffffff', fontFamily: 'Fraunces', align: 'left', runs: [{ text: 'international cricket', color: '#f2c230' }] },
          { slot: 'body', text: 'He made his debut in 2011.', x: 80, baseline: 1060, fontSize: 32, fontWeight: 400, color: '#ffffff', fontFamily: 'Inter', align: 'left' },
        ],
        metrics: { fontsUsed: { headline: 'Fraunces', body: 'Inter' }, logo: { box: { x: 0.8, y: 0.04, width: 0.14, height: 0.06 }, alignX: 'right', alignY: 'top', source: 'workspace_logo_setting', movedOffText: false } } as never,
      },
    }))
    expect(manifest.provenance.sourceMethod).toBe('deck_layout')
    expect(manifest.elements[0]).toMatchObject({ type: 'image', src: 'https://example.test/slide-2-bg.png' })
    const headline = manifest.elements.find((element) => element.id === 'headline-2')
    if (headline?.type !== 'text') throw new Error('no headline layer')
    expect(headline).toMatchObject({ fontSizePx: 64, lineSpacingPx: 70, text: 'Kohli retires from\ninternational cricket' })
    expect(headline.spans.filter((span) => span.color === '#f2c230').map((span) => span.text)).toEqual(['international cricket'])
    expect(manifest.elements.find((element) => element.id === 'body-2')).toMatchObject({ type: 'text', fontSizePx: 32 })
    expect(manifest.elements.find((element) => element.id === 'slide-2-logo')).toMatchObject({ type: 'image', src: 'https://example.test/logo.png', fit: 'contain' })
  })

  it('a too-long headline\'s rewrite is asked for the room its own template box has', () => {
    const narrow = deckHeadlineCapacity(48, { boxWidthPx: 400, maxLines: 2 })
    const wide = deckHeadlineCapacity(48, { boxWidthPx: 900, maxLines: 2 })
    expect(wide.maxCharacters).toBeGreaterThan(narrow.maxCharacters)
    expect(deckHeadlineCapacity(48, { boxWidthPx: 900, maxLines: 3 }).maxCharacters).toBeGreaterThan(wide.maxCharacters)
    expect(deckHeadlineCapacity(48, { boxWidthPx: 900, maxLines: 2, uppercase: true }).maxCharacters).toBeLessThan(wide.maxCharacters)
  })
})

describe('ENG-2229 — the saved record', () => {
  const manifest = (position: number) => ({
    manifestVersion: 1, revision: 1, canvas: { width: 1080, height: 1350, background: '#000000' },
    provenance: { fixture: 'deck_layout', sourceVariantId: 'v', sourceMethod: 'deck_layout' },
    elements: [{ id: `background-${position}`, name: 'Background', type: 'rectangle', box: { x: 0, y: 0, width: 1, height: 1 }, zIndex: 0, locked: false, origin: 'inferred', warnings: [], fill: '#000000', borderRadiusPx: 0 }],
  })
  it('version 3 keeps the cover\'s own sizes; versions 1–3 read, others do not', () => {
    expect(DECK_LAYOUT_VERSION).toBe(3)
    const record = readDeckLayoutRecord({ deck_layout: { version: 3, headline_px: 64, body_px: 32, cover_headline_px: 96, cover_body_px: 36, slides: [{ position: 1, manifest: manifest(1) }] } })!
    expect(record).toMatchObject({ version: 3, headline_px: 64, cover_headline_px: 96, cover_body_px: 36 })
    for (const version of [1, 2]) expect(readDeckLayoutRecord({ deck_layout: { version, headline_px: 70, body_px: 40, slides: [] } })?.version).toBe(version)
    expect(readDeckLayoutRecord({ deck_layout: { version: 4, headline_px: 70, body_px: 40, slides: [] } })).toBeNull()
  })
  it('an edit that repaints one slide drops only that slide\'s saved layers', () => {
    const metadata = { deck_layout: { version: 3, headline_px: 64, body_px: 32, slides: [1, 2, 3].map((position) => ({ position, manifest: manifest(position) })) } }
    const kept = withoutDeckLayoutSlide(metadata, 2).deck_layout!
    expect(kept.slides.map((slide) => slide.position)).toEqual([1, 3])
    expect(withoutDeckLayoutSlide({ renderer: 'ai_reference' }, 2)).toEqual({})
  })
})
