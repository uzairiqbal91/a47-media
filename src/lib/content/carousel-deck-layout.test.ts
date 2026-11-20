// @vitest-environment node
// jsdom is a separate realm: the typed array @vercel/og hands to sharp fails sharp's input check.
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import {
  DECK_BODY_MAX_LINES,
  DECK_HEADLINE_MAX_LINES,
  DECK_HEADLINE_OVERFLOW_LINES,
  DECK_TYPE_LIMITS,
  deckSlideComposeParams,
  deckSlideManifest,
  deckTextColor,
  fitDeckSlide,
  fitDeckTypeScale,
  withDeckTextStyle,
  type DeckLayoutContext,
  type DeckSlideInput,
} from './carousel-deck-layout'
import { composeSatoriCarouselSlide } from './carousel-satori-compositor'
import type { CarouselRenderTheme } from './carousel-render-contract'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from './carousel-style-profile'
import { parseEditableCarouselManifest } from './editable-carousel-manifest'

const theme = {
  background: '#101418', surface: '#1b2026', foreground: '#ffffff', muted: '#9aa3ad', accent: '#f2c230',
  headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Example',
} as CarouselRenderTheme
const context: DeckLayoutContext = { styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE, theme, width: 1080, height: 1350 }

const slide = (position: number, headline: string, body?: string, extra: Partial<DeckSlideInput['slide']> = {}): DeckSlideInput => ({
  slide: { position, kind: position === 1 ? 'cover' : 'news', headline, ...(body ? { body } : {}), ...extra },
})

const SHORT = [
  slide(1, 'Kohli retires from Test cricket'),
  slide(2, 'Eighteen seasons at the top', 'He made his debut in 2011 and captained India in 68 Tests.'),
  slide(3, 'What comes next for India', 'Selectors meet on Monday to name a new number four.'),
]

describe('ENG-2229 — the deck takes one headline size and one body size', () => {
  it('short words get the largest sizes, the same on every slide', () => {
    const { scale, headlineOverflow, bodyOverflow } = fitDeckTypeScale(SHORT, context)
    expect(headlineOverflow).toEqual([])
    expect(bodyOverflow).toEqual([])
    expect(scale.headlinePx).toBeGreaterThanOrEqual(80)
    expect(scale.bodyPx).toBe(DECK_TYPE_LIMITS.bodyCapPx)
    for (const input of SHORT) expect(fitDeckSlide(input, scale, context)).not.toBeNull()
    if (scale.headlinePx < DECK_TYPE_LIMITS.headlineCapPx) {
      expect(SHORT.some((input) => fitDeckSlide(input, { ...scale, headlinePx: scale.headlinePx + 2 }, context) === null)).toBe(true)
    }
  })

  it('one long headline settles the whole deck lower, still inside 2 lines, never below the floor', () => {
    const deck = [...SHORT, slide(4, 'Selectors weigh younger batters for England')]
    const { scale, headlineOverflow } = fitDeckTypeScale(deck, context)
    expect(headlineOverflow).toEqual([])
    expect(scale.headlinePx).toBeLessThan(fitDeckTypeScale(SHORT, context).scale.headlinePx)
    expect(scale.headlinePx).toBeGreaterThanOrEqual(DECK_TYPE_LIMITS.headlineFloorPx)
    for (const input of deck) {
      const fit = fitDeckSlide(input, scale, context)
      expect(fit).not.toBeNull()
      expect(fit!.headline).toBeLessThanOrEqual(DECK_HEADLINE_MAX_LINES)
    }
    // The largest that fits: one step up, some slide no longer does.
    const larger = { ...scale, headlinePx: scale.headlinePx + 2 }
    expect(deck.some((input) => fitDeckSlide(input, larger, context) === null)).toBe(true)
  })

  it('a headline too long for 2 lines even at the floor is named, and sets the whole deck at the floor, where it fits its extra lines uncut', () => {
    const tooLong = slide(5, 'Kohli retires from Test cricket after eighteen seasons at the very top of the game')
    const { scale, headlineOverflow } = fitDeckTypeScale([...SHORT, tooLong], context)
    expect(headlineOverflow).toEqual([5])
    expect(scale.headlinePx).toBe(DECK_TYPE_LIMITS.headlineFloorPx)
    expect(fitDeckSlide(tooLong, scale, context)).toBeNull()
    expect(fitDeckSlide(tooLong, scale, context, { headlineMaxLines: DECK_HEADLINE_OVERFLOW_LINES })).not.toBeNull()
  })

  it('review — the size the other slides would take is kept, so a too-long headline\'s rewrite aims there, not at the floor', () => {
    const tooLong = slide(5, 'Kohli retires from Test cricket after eighteen seasons at the very top of the game')
    const withIt = fitDeckTypeScale([...SHORT, tooLong], context)
    expect(withIt.naturalHeadlinePx).toBe(fitDeckTypeScale(SHORT, context).scale.headlinePx)
    expect(withIt.naturalHeadlinePx).toBeGreaterThan(withIt.scale.headlinePx)
    // Every headline too long: the floor is the only size there is, never the cap.
    const allLong = fitDeckTypeScale([tooLong, { slide: { ...tooLong.slide, position: 6 } }], context)
    expect(allLong.naturalHeadlinePx).toBe(DECK_TYPE_LIMITS.headlineFloorPx)
  })

  it('a body gets at most 4 lines; one longer is named', () => {
    const longBody = slide(6, 'The numbers', Array.from({ length: 12 }, () => 'He scored runs in every condition the game could offer.').join(' '))
    const { scale, bodyOverflow } = fitDeckTypeScale([...SHORT, longBody], context)
    expect(bodyOverflow).toEqual([6])
    for (const input of SHORT) expect(fitDeckSlide(input, scale, context)!.body).toBeLessThanOrEqual(DECK_BODY_MAX_LINES)
  })

  it('an end card is not part of the size search', () => {
    const endCard = slide(9, 'Follow A47 News for every match, every story, every day of the season', undefined, { endCard: true, styleArchetypeRole: 'close_cta' })
    expect(fitDeckTypeScale([...SHORT, endCard], context).scale).toEqual(fitDeckTypeScale(SHORT, context).scale)
  })
})

describe('ENG-2229 — the deck layout stacks the words from the foot over one fade', () => {
  it('the body sits on the bottom margin, the headline right above it, the picture full-bleed with a bottom fade', () => {
    const params = deckSlideComposeParams(SHORT[1], { headlinePx: 80, bodyPx: 36 }, context, { lines: { headline: 1, body: 2 } })
    const bodyBottom = (params.bodySlot.box.y + params.bodySlot.box.height) * 1350
    expect(Math.round(bodyBottom)).toBe(1350 - 96)
    expect(params.headlineSlot.box.y + params.headlineSlot.box.height).toBeLessThan(params.bodySlot.box.y)
    expect(params.referenceLayout).toBeUndefined()
    expect(params.fitFloorPx).toEqual({ headline: 80, body: 36 })
    expect(params.headlineSlot.maxLines).toBe(DECK_HEADLINE_MAX_LINES)
    expect(params.bodySlot.maxLines).toBe(DECK_BODY_MAX_LINES)
    const withPicture = deckSlideComposeParams({ ...SHORT[1], picture: Buffer.from('x') }, { headlinePx: 80, bodyPx: 36 }, context)
    expect(withPicture.underCopyGradient?.scrims).toEqual([expect.objectContaining({ side: 'bottom', extent: 1 })])
  })

  it('words over the dark fade are set in a colour that reads on it', () => {
    expect(deckTextColor('#ffffff')).toBe('#ffffff')
    expect(deckTextColor('#f2c230')).toBe('#f2c230')
    expect(deckTextColor('#111111')).toBe('#ffffff')
    expect(deckTextColor(undefined)).toBe('#ffffff')
  })
})

describe('ENG-2229 — every slide is saved as editable layers', () => {
  it('the composed slide gives its background, its text blocks at the drawn sizes and its highlight colours', async () => {
    const picture = await sharp({ create: { width: 1600, height: 1000, channels: 3, background: '#4a6b8a' } }).png().toBuffer()
    const input: DeckSlideInput = {
      ...slide(2, 'Kohli retires from international cricket', 'He made his debut in 2011 and captained India in 68 Tests.', { highlightPhrase: 'international cricket' }),
      picture,
    }
    const scale = { headlinePx: 72, bodyPx: 34 }
    const lines = fitDeckSlide(input, scale, context)!
    const composeParams = deckSlideComposeParams(input, scale, context, { lines })
    const composed = await composeSatoriCarouselSlide(composeParams)
    expect(composed.picture).toBeInstanceOf(Buffer)
    expect(composed.metrics.headline!.fontSizePx).toBe(72)
    expect(composed.metrics.body!.fontSizePx).toBe(34)
    expect(composed.metrics.headline!.truncated).toBe(false)

    const manifest = parseEditableCarouselManifest(deckSlideManifest({
      position: 2, variantId: 'variant-1', backgroundUrl: 'https://example.test/slide-2-bg.png', composed, composeParams,
    }))
    expect(manifest.provenance.sourceMethod).toBe('deck_layout')
    const background = manifest.elements.find((element) => element.type === 'image')
    expect(background).toMatchObject({ src: 'https://example.test/slide-2-bg.png', box: { x: 0, y: 0, width: 1, height: 1 } })
    const headline = manifest.elements.find((element) => element.id === 'headline-2')
    const body = manifest.elements.find((element) => element.id === 'body-2')
    if (headline?.type !== 'text' || body?.type !== 'text') throw new Error('text layers missing')
    expect(headline.fontSizePx).toBe(72)
    expect(body.fontSizePx).toBe(34)
    expect(headline.text.replace(/\n/g, ' ')).toBe('Kohli retires from international cricket')
    expect(headline.box.y + headline.box.height).toBeLessThanOrEqual(body.box.y + 0.001)
    const accent = composed.metrics.colorsUsed.headlineEmphasis
    expect(headline.spans.filter((span) => span.color === accent).map((span) => span.text.trim()).join(' ')).toBe('international cricket')
    expect(headline.fontFamily).toBeTruthy()
  })
})

describe('ENG-2229 review — an edit that repaints one slide drops only that slide\'s saved layers', () => {
  it('keeps the other slides and the deck sizes', async () => {
    const { withoutDeckLayoutSlide } = await import('./carousel-deck-layout-record')
    const manifest = (position: number) => ({
      manifestVersion: 1, revision: 1, canvas: { width: 1080, height: 1350, background: '#000000' },
      provenance: { fixture: 'deck_layout', sourceVariantId: 'v', sourceMethod: 'deck_layout' },
      elements: [{ id: `background-${position}`, name: 'Background', type: 'rectangle', box: { x: 0, y: 0, width: 1, height: 1 }, zIndex: 0, locked: false, origin: 'inferred', warnings: [], fill: '#000000', borderRadiusPx: 0 }],
    })
    const metadata = { deck_layout: { version: 1, headline_px: 80, body_px: 36, slides: [1, 2, 3].map((position) => ({ position, manifest: manifest(position) })) } }
    const kept = withoutDeckLayoutSlide(metadata, 2).deck_layout!
    expect(kept.slides.map((slide) => slide.position)).toEqual([1, 3])
    expect([kept.headline_px, kept.body_px]).toEqual([80, 36])
    expect(withoutDeckLayoutSlide({ renderer: 'ai_reference' }, 2)).toEqual({})
  })
})

describe('ENG-2229 staging — every slide is set one way, the cover\'s', () => {
  it('a slide whose own style is right-aligned lower case takes the cover\'s alignment, capitals and faces', () => {
    const [first, ...rest] = DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      slideArchetypes: [
        { ...first, id: 'cover-look', headingUppercase: true, textAlign: 'center' },
        { ...first, id: 'story-look', role: 'body', headingUppercase: false, textAlign: 'right', headingFamily: 'body_sans' },
        ...rest,
      ],
    } as typeof DEFAULT_CAROUSEL_STYLE_PROFILE
    const cover = slide(1, 'Ronaldo ends his Portugal career', undefined, { styleArchetypeId: 'cover-look' })
    const story = slide(3, 'Euro 2016', 'Ronaldo captained Portugal to victory at Euro 2016.', { styleArchetypeId: 'story-look' })
    const scale = { headlinePx: 72, bodyPx: 36 }
    const own = { ...context, styleProfile: profile }
    const unstyled = [deckSlideComposeParams(cover, scale, own), deckSlideComposeParams(story, scale, own)]
    expect(unstyled[0].archetype.headingUppercase).not.toBe(unstyled[1].archetype.headingUppercase)
    const styled = withDeckTextStyle(own, [cover.slide, story.slide])
    const a = deckSlideComposeParams(cover, scale, styled)
    const b = deckSlideComposeParams(story, scale, styled)
    expect(b.headlineSlot.align).toBe(a.headlineSlot.align)
    expect(b.bodySlot.align).toBe(a.headlineSlot.align)
    expect(b.archetype.headingUppercase).toBe(true)
    expect(b.headlineSlot.typography).toEqual(a.headlineSlot.typography)
    expect(b.bodySlot.typography).toEqual(a.bodySlot.typography)
  })

  it('review — the body is set the way the first story slide with a body box sets it, not the cover\'s missing one', () => {
    const [first, ...rest] = DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes
    const cover = slide(1, 'Ronaldo ends his Portugal career')
    const story = slide(2, 'Euro 2016', 'Ronaldo captained Portugal to victory at Euro 2016.')
    const styled = withDeckTextStyle({ ...context, styleProfile: { ...DEFAULT_CAROUSEL_STYLE_PROFILE, slideArchetypes: [first, ...rest] } }, [story.slide, cover.slide])
    const unstyledStory = deckSlideComposeParams(story, { headlinePx: 72, bodyPx: 36 }, context)
    expect(styled.textStyle!.body).toEqual(expect.objectContaining({ family: unstyledStory.bodySlot.typography!.family, weight: unstyledStory.bodySlot.typography!.weight }))
    expect(styled.textStyle!.theme.accent).toBeTruthy()
  })
})

describe('ENG-2229 review — a deck saved before the one look still reads', () => {
  it('version 1 and 2 records both read; anything else does not', async () => {
    const { readDeckLayoutRecord, DECK_LAYOUT_VERSION } = await import('./carousel-deck-layout-record')
    expect(DECK_LAYOUT_VERSION).toBe(2)
    for (const version of [1, 2]) expect(readDeckLayoutRecord({ deck_layout: { version, headline_px: 70, body_px: 40, slides: [] } })?.version).toBe(version)
    expect(readDeckLayoutRecord({ deck_layout: { version: 3, headline_px: 70, body_px: 40, slides: [] } })).toBeNull()
  })
})
