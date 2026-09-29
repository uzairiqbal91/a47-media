/**
 * ENG-515 — a title set on two lines is ONE headline, and the copy budget must say so.
 *
 * Measured on prod 2026-09-02, Daman Markets. The selected reference is a portrait carrying
 * "The Illusion of / being busy" — five words on two staggered lines. The vision pass read both
 * lines correctly and even named them `headline_part_1` / `headline_part_2`, but `compileLayout`
 * kept only the strongest ONE, so every content slide compiled a 3-word, 1-line headline with no
 * body. The writer produced "Fed Probability", and the whole-slide model drew two words at hero
 * scale in an otherwise empty composition.
 *
 * The geometry in these fixtures is the real thing, not a convenient invention — including the
 * 0.040 vertical gap and the 0.52 horizontal overlap that the analyser's own OCR merge rule
 * (0.018 / 0.55) would have rejected even if it had run on vision components, which it does not.
 */
import { describe, expect, it } from 'vitest'

import { compileCarouselReferenceLayouts } from '@/lib/content/compile-carousel-reference-layout'
import type { ReferenceCarouselAnalysis } from '@/lib/content/eval/carousel-reference-analysis'
import {
  carouselStyleProfileSchema,
  DEFAULT_CAROUSEL_STYLE_PROFILE,
  type CarouselStyleProfile,
} from '@/lib/content/carousel-style-profile'

const profile: CarouselStyleProfile = {
  ...DEFAULT_CAROUSEL_STYLE_PROFILE,
  referenceCount: 1,
  referenceSequence: [{ position: 1, archetypeId: 'cover', slideClass: 'content' as const }],
}

function analysisWith(
  components: ReferenceCarouselAnalysis['slides'][number]['components'],
): ReferenceCarouselAnalysis {
  return {
    version: 1,
    accountId: 'stacked-headline',
    analysedAt: '2026-09-02T08:49:00.000Z',
    slides: [{
      version: 1,
      position: 1,
      status: 'analysed',
      slideClass: 'content',
      slideType: 'image_text_split',
      components,
      warnings: [],
    }],
  }
}

/** Daman's reference, verbatim from `brand_kits.visual_identity` on 2026-09-02. */
const DAMAN_HEADLINE_PARTS: ReferenceCarouselAnalysis['slides'][number]['components'] = [
  {
    role: 'media',
    componentId: 'bg_portrait',
    box: { x: 0, y: 0, width: 1, height: 0.552 },
    evidence: { source: 'reconciled', confidence: 0.96 },
  },
  {
    role: 'headline',
    componentId: 'headline_part_1',
    text: 'The Illusion of',
    box: { x: 0.073, y: 0.602, width: 0.548, height: 0.051 },
    evidence: { source: 'vision_classification', confidence: 0.96 },
    align: 'left',
    lineCount: 1,
    wordCount: 3,
    textPresent: true,
    typography: { family: 'sans', sizePx: 58, weight: 500, lineHeight: 1.1, letterSpacingEm: 0.02 },
  },
  {
    role: 'headline',
    componentId: 'headline_part_2',
    text: 'being busy',
    box: { x: 0.392, y: 0.693, width: 0.443, height: 0.059 },
    evidence: { source: 'vision_classification', confidence: 0.96 },
    align: 'left',
    lineCount: 1,
    wordCount: 2,
    textPresent: true,
    typography: { family: 'sans', sizePx: 58, weight: 500, lineHeight: 1.1, letterSpacingEm: 0.02 },
  },
]

describe('a two-line reference title compiles as one headline (ENG-515)', () => {
  it('sums the words and the lines instead of keeping the strongest half', () => {
    const compiled = compileCarouselReferenceLayouts(profile, analysisWith(DAMAN_HEADLINE_PARTS))
    const headlineSlot = compiled.referenceSequence[0].layout?.headlineSlot

    // Five words over two lines — what the reference actually shows.
    expect(headlineSlot?.observedWords).toBe(5)
    expect(headlineSlot?.targetLines).toBe(2)
    // ENG-762 — the five words are the TARGET; the range the writer is held to is the archetype's
    // (a one-word window was where "Najib got it." came from). Before ENG-515 the observed count
    // itself was 2 — "Fed Probability" — which the summed count above now rules out.
    expect(headlineSlot?.maxWords).toBeGreaterThanOrEqual(5)
    expect(headlineSlot?.minWords).toBeLessThanOrEqual(4)
    expect(headlineSlot!.minWords).toBeLessThan(headlineSlot!.maxWords)
  })

  it('covers both lines with the headline box, so the geometry budget is not halved', () => {
    const compiled = compileCarouselReferenceLayouts(profile, analysisWith(DAMAN_HEADLINE_PARTS))
    const box = compiled.referenceSequence[0].layout?.headlineSlot?.box

    // Union of both parts: from the first line's top to the second line's bottom.
    expect(box?.y).toBeCloseTo(0.602, 3)
    expect(box?.height).toBeCloseTo(0.15, 2)
    expect(box?.x).toBeCloseTo(0.073, 3)
    expect(box?.width).toBeCloseTo(0.762, 2)
  })

  it('records the merge on the slide, so the stored evidence explains itself', () => {
    const compiled = compileCarouselReferenceLayouts(profile, analysisWith(DAMAN_HEADLINE_PARTS))
    expect(compiled.referenceAnalysis?.slides[0].warnings).toContain('stacked_text_parts_merged:1')
  })

  it('leaves a headline and a distant sub-heading alone', () => {
    // A real two-block layout: a title at the top and a kicker two-thirds down, in a different
    // size. Merging these would invent a headline that the reference never showed.
    const compiled = compileCarouselReferenceLayouts(profile, analysisWith([
      {
        role: 'headline',
        componentId: 'title',
        text: 'Markets Split',
        box: { x: 0.07, y: 0.08, width: 0.86, height: 0.09 },
        evidence: { source: 'vision_classification', confidence: 0.94 },
        lineCount: 1,
        wordCount: 2,
        textPresent: true,
        typography: { family: 'sans', sizePx: 64, weight: 700, lineHeight: 1.1, letterSpacingEm: 0 },
      },
      {
        role: 'headline',
        componentId: 'kicker',
        text: 'what it means for the week ahead',
        box: { x: 0.07, y: 0.68, width: 0.86, height: 0.05 },
        evidence: { source: 'vision_classification', confidence: 0.9 },
        lineCount: 1,
        wordCount: 7,
        textPresent: true,
        typography: { family: 'sans', sizePx: 22, weight: 400, lineHeight: 1.3, letterSpacingEm: 0 },
      },
    ]))

    const headlineSlot = compiled.referenceSequence[0].layout?.headlineSlot
    expect(headlineSlot?.observedWords).toBe(2)
    expect(headlineSlot?.targetLines).toBe(1)
    expect(compiled.referenceAnalysis?.slides[0].warnings ?? []).not.toContain(
      'stacked_text_parts_merged:1',
    )
  })

  it('does not merge across roles — a headline and the body under it stay separate', () => {
    const compiled = compileCarouselReferenceLayouts(profile, analysisWith([
      {
        role: 'headline',
        componentId: 'headline_part_1',
        text: 'Why the Fed is frozen',
        box: { x: 0.07, y: 0.60, width: 0.86, height: 0.06 },
        evidence: { source: 'vision_classification', confidence: 0.95 },
        lineCount: 1,
        wordCount: 5,
        textPresent: true,
        typography: { family: 'sans', sizePx: 56, weight: 700, lineHeight: 1.1, letterSpacingEm: 0 },
      },
      {
        role: 'body',
        componentId: 'body_part_1',
        text: 'The Federal Reserve held rates in August, not because inflation is beaten.',
        box: { x: 0.07, y: 0.68, width: 0.86, height: 0.07 },
        evidence: { source: 'vision_classification', confidence: 0.93 },
        lineCount: 2,
        wordCount: 12,
        textPresent: true,
        typography: { family: 'sans', sizePx: 24, weight: 400, lineHeight: 1.4, letterSpacingEm: 0 },
      },
    ]))

    const layout = compiled.referenceSequence[0].layout
    expect(layout?.headlineSlot?.observedWords).toBe(5)
    expect(layout?.bodySlot?.observedWords).toBe(12)
    expect(layout?.bodySlot?.presence).toBe('required')
  })
})

/**
 * The merge is a rule about GEOMETRY applied to whatever the analyser produced, and every one of
 * these was reachable on real reference art. Each was reproduced against the first implementation
 * before it was guarded — the numbers in the names are what that run actually returned.
 */
describe('ENG-515 — the merge cannot damage the budget it exists to widen', () => {
  const headlinePart = (
    id: string,
    y: number,
    over: Partial<ReferenceCarouselAnalysis['slides'][number]['components'][number]> = {},
  ) => ({
    role: 'headline' as const,
    componentId: id,
    text: 'Some words here',
    box: { x: 0.073, y, width: 0.548, height: 0.051 },
    evidence: { source: 'vision_classification' as const, confidence: 0.95 },
    align: 'left' as const,
    lineCount: 1,
    wordCount: 3,
    textPresent: true,
    typography: { family: 'sans' as const, sizePx: 58, weight: 500, lineHeight: 1.1, letterSpacingEm: 0.02 },
    ...over,
  })

  it('does not throw the whole run away when a dense reference merges past the slot caps', () => {
    // `minWords`/`maxWords` cap at 80/120 and the compile ends in a `carouselStyleProfileSchema
    // .parse`. Nothing between here and `generateContentForRun` catches a ZodError, so two stacked
    // 65-word body blocks (a legitimate text-dense reference) failed the entire content run and
    // returned Brand Setup a 422. It threw `too_big: maximum 80`.
    const denseBody = (id: string, y: number) => ({
      role: 'body' as const,
      componentId: id,
      text: 'word '.repeat(65).trim(),
      box: { x: 0.08, y, width: 0.8, height: 0.10 },
      evidence: { source: 'vision_classification' as const, confidence: 0.9 },
      align: 'left' as const,
      lineCount: 4,
      wordCount: 65,
      textPresent: true,
      typography: { family: 'sans' as const, sizePx: 30, weight: 400, lineHeight: 1.3, letterSpacingEm: 0 },
    })

    const compiled = compileCarouselReferenceLayouts(
      profile,
      analysisWith([denseBody('body_a', 0.30), denseBody('body_b', 0.43)]),
    )
    const slot = compiled.referenceSequence[0].layout?.bodySlot
    expect(slot?.maxWords).toBeLessThanOrEqual(120)
    expect(slot?.minWords).toBeLessThanOrEqual(80)
    expect(slot!.minWords).toBeLessThanOrEqual(slot!.maxWords)
  })

  it('refuses a faint second line rather than dropping the headline below the confidence floor', () => {
    // The merge takes the WEAKER confidence, so a 0.55 second line dragged a 0.96 headline under
    // `TEXT_CONFIDENCE` (0.7) and `strongest()` returned nothing: `headlineSlot` was null and the
    // slide lost its headline contract entirely — worse than the narrow budget being fixed.
    const compiled = compileCarouselReferenceLayouts(profile, analysisWith([
      headlinePart('headline_part_1', 0.602, { evidence: { source: 'vision_classification', confidence: 0.96 } }),
      headlinePart('headline_part_2', 0.66, { evidence: { source: 'vision_classification', confidence: 0.55 }, wordCount: 2 }),
    ]))

    const slot = compiled.referenceSequence[0].layout?.headlineSlot
    expect(slot?.presence).toBe('required')
    expect(slot?.observedWords).toBe(3)
    expect(compiled.referenceSequence[0].layout).toBeDefined()
  })

  it('treats a missing word count as unknown, not as zero', () => {
    // `(previous.wordCount ?? 0) + ...` made a part with no `wordCount` count as nothing, so a
    // five-word title compiled `min 1 / max 2` — narrower than keeping part 1 alone, and the same
    // two-words-at-hero-scale symptom through a different door.
    const withoutCount = headlinePart('headline_part_1', 0.602)
    delete (withoutCount as { wordCount?: number }).wordCount

    const compiled = compileCarouselReferenceLayouts(profile, analysisWith([
      withoutCount,
      headlinePart('headline_part_2', 0.66, { wordCount: 2 }),
    ]))

    const slot = compiled.referenceSequence[0].layout?.headlineSlot
    expect(slot?.observedWords).toBeUndefined()
    expect(slot!.maxWords).toBeGreaterThan(2)
  })

  it('does not merge two DETECTIONS of the same line into a doubled budget', () => {
    // A vision pass and an OCR pass reconciling on one headline overlap rather than stack. With no
    // lower bound on `gap`, any negative gap passed: a 3-word headline compiled `min 5 / max 6`
    // over 3 lines. `mergeAdjacentOcrParagraphs` guards the same case with `verticalGap >= -0.006`.
    const compiled = compileCarouselReferenceLayouts(profile, analysisWith([
      headlinePart('h_a', 0.100, { lineCount: 2 }),
      headlinePart('h_b', 0.105, { lineCount: 2 }),
    ]))

    const slot = compiled.referenceSequence[0].layout?.headlineSlot
    expect(slot?.observedWords).toBe(3)
    expect(compiled.slideArchetypes.length).toBeGreaterThanOrEqual(0)
  })

  it('joins a title declared on THREE lines, not just the first two', () => {
    // `previous.componentId = prefix` erased the `_part_N` declaration on the first join, so part 3
    // was judged by the stricter geometry rule against the merged block's inflated line-height and
    // was dropped — 5 words over 2 lines instead of 8 over 3.
    const compiled = compileCarouselReferenceLayouts(profile, analysisWith([
      headlinePart('headline_part_1', 0.30),
      headlinePart('headline_part_2', 0.356),
      headlinePart('headline_part_3', 0.53, { wordCount: 2 }),
    ]))

    const slide = compiled.referenceAnalysis?.slides[0]
    expect(slide?.warnings).toContain('stacked_text_parts_merged:2')
    expect(compiled.referenceSequence[0].layout?.headlineSlot?.observedWords).toBe(8)
  })

  it('merges on GEOMETRY alone when the analyser declared no parts, and only at a comparable size', () => {
    // The undeclared path is the looser of the two doors (1.5 line-heights, 25% size tolerance) and
    // is what fixed Myco's "BARCA GANG" cover. Both halves asserted: it joins a true second line,
    // and it refuses a small kicker that merely sits close.
    const joined = compileCarouselReferenceLayouts(profile, analysisWith([
      headlinePart('component_1', 0.30, { wordCount: 1, text: 'BARCA' }),
      headlinePart('component_2', 0.356, { wordCount: 1, text: 'GANG' }),
    ]))
    expect(joined.referenceSequence[0].layout?.headlineSlot?.observedWords).toBe(2)
    expect(joined.referenceAnalysis?.slides[0]?.warnings).toContain('stacked_text_parts_merged:1')

    const kept = compileCarouselReferenceLayouts(profile, analysisWith([
      headlinePart('component_1', 0.30, { wordCount: 3 }),
      headlinePart('component_2', 0.356, {
        wordCount: 4,
        typography: { family: 'sans', sizePx: 20, weight: 400, lineHeight: 1.2, letterSpacingEm: 0 },
      }),
    ]))
    expect(kept.referenceAnalysis?.slides[0]?.warnings ?? []).not.toContain('stacked_text_parts_merged:1')
    expect(kept.referenceSequence[0].layout?.headlineSlot?.observedWords).toBe(3)
  })
})

describe('ENG-762 — the reference\'s SECOND text block gets its own slot', () => {
  const STAT_CARD: ReferenceCarouselAnalysis['slides'][number]['components'] = [
    {
      role: 'headline',
      componentId: 'card_header_name_location',
      text: 'Trishika in Mumbai, India',
      box: { x: 0.15, y: 0.11, width: 0.7, height: 0.03 },
      evidence: { source: 'reconciled', confidence: 0.95 },
      align: 'left', lineCount: 1, wordCount: 5, textPresent: true,
      typography: { family: 'sans', sizePx: 28, weight: 700, lineHeight: 1.2, letterSpacingEm: 0, color: '#1f45d1' },
    },
    {
      role: 'body',
      componentId: 'card_body_specs',
      text: 'AI Model: ChatGPT Use Case: Writing lyrics Monthly cost: $18 Value Add: Original music at a fraction of the cost',
      box: { x: 0.15, y: 0.18, width: 0.7, height: 0.17 },
      evidence: { source: 'reconciled', confidence: 0.96 },
      align: 'left', lineCount: 5, wordCount: 20, textPresent: true,
      typography: { family: 'sans', sizePx: 29, weight: 400, lineHeight: 1.45, letterSpacingEm: 0, color: '#111111' },
    },
    {
      role: 'body',
      componentId: 'narrative_body_text',
      text: 'For years, Trishika Udyawar taught young children to dance using a library of existing songs.',
      box: { x: 0.15, y: 0.63, width: 0.7, height: 0.14 },
      evidence: { source: 'reconciled', confidence: 0.97 },
      align: 'left', lineCount: 4, wordCount: 28, textPresent: true,
      typography: { family: 'sans', sizePx: 29, weight: 400, lineHeight: 1.45, letterSpacingEm: 0, color: '#ffffff' },
    },
  ]

  it('the strongest body is the body; the other block becomes secondaryBodySlot with its own box, colour and target', () => {
    const compiled = compileCarouselReferenceLayouts(profile, analysisWith(STAT_CARD))
    const layout = compiled.referenceSequence[0].layout
    expect(layout?.bodySlot?.observedWords).toBe(28)
    expect(layout?.bodySlot?.box.y).toBeCloseTo(0.63)
    expect(layout?.secondaryBodySlot).toMatchObject({
      presence: 'optional',
      observedWords: 20,
      box: { x: 0.15, y: 0.18, width: 0.7, height: 0.17 },
      // ENG-762 (7) — bounded by the block's measured five lines, never the archetype's six.
      targetLines: 5,
      maxLines: 6,
    })
    expect(layout?.secondaryBodySlot?.typography?.color).toBe('#111111')
  })

  it('a secondary block measured with more lines than the body allows keeps its measured rows (staging 7bd4c0d9)', () => {
    // The vision read a nine-line block where the body archetype allows six: the target was nine
    // and the ceiling six, the whole profile failed its parse, and the render failed outright.
    const tall = STAT_CARD.map((component) => component.componentId === 'card_body_specs'
      ? { ...component, lineCount: 9, box: { ...component.box, height: 0.3 } }
      : component)
    const slot = compileCarouselReferenceLayouts(profile, analysisWith(tall)).referenceSequence[0].layout?.secondaryBodySlot
    expect(slot).toMatchObject({ presence: 'optional', targetLines: 9, maxLines: 9 })
    expect(slot!.minLines).toBeLessThanOrEqual(slot!.targetLines)
  })

  it('a secondary block on a slide whose body the archetype forbids keeps a word range of its own', () => {
    const forbiddenBody: CarouselStyleProfile = {
      ...profile,
      slideArchetypes: profile.slideArchetypes.map((archetype) => ({
        ...archetype,
        slots: { ...archetype.slots, body: { ...archetype.slots.body, presence: 'forbidden' as const, minWords: 0, maxWords: 0, minLines: 0, targetLines: 0, maxLines: 0 } },
      })),
    }
    const slot = compileCarouselReferenceLayouts(forbiddenBody, analysisWith(STAT_CARD)).referenceSequence[0].layout?.secondaryBodySlot
    expect(slot).toBeDefined()
    expect(slot!.maxWords).toBeGreaterThan(0)
    expect(slot!.minWords).toBeLessThanOrEqual(slot!.maxWords)
    expect(slot!.targetLines).toBeGreaterThanOrEqual(1)
    expect(slot!.targetLines).toBeLessThanOrEqual(slot!.maxLines)
  })

  it('stacked parts whose summed counts pass the analysis caps are capped, and the profile still parses', () => {
    // Three seven-line, 60-word paragraphs one line apart merge into 21 lines / 180 words: over the
    // analysis schema's 20 / 160, which failed the whole profile's parse.
    const paragraph = (index: number) => ({
      role: 'body' as const,
      componentId: `para_${index}`,
      text: 'word '.repeat(60).trim(),
      box: { x: 0.1, y: 0.2 + index * 0.1, width: 0.8, height: 0.09 },
      evidence: { source: 'reconciled' as const, confidence: 0.95 },
      align: 'left' as const, lineCount: 7, wordCount: 60, textPresent: true,
      typography: { family: 'sans' as const, sizePx: 16, weight: 400, lineHeight: 1.3, letterSpacingEm: 0 },
    })
    const compiled = compileCarouselReferenceLayouts(profile, analysisWith([paragraph(0), paragraph(1), paragraph(2)]))
    for (const component of compiled.referenceAnalysis?.slides[0].components ?? []) {
      expect(component.lineCount ?? 0).toBeLessThanOrEqual(20)
      expect(component.wordCount ?? 0).toBeLessThanOrEqual(160)
    }
  })

  it('a slide with one text block has no secondary slot', () => {
    const compiled = compileCarouselReferenceLayouts(profile, analysisWith(DAMAN_HEADLINE_PARTS))
    expect(compiled.referenceSequence[0].layout?.secondaryBodySlot).toBeUndefined()
  })
})

describe('ENG-762 — a stored profile gets the second slot from its own analysis', () => {
  it('attachSecondaryBodySlots fills only layouts that lack it, and is idempotent', async () => {
    const { attachSecondaryBodySlots } = await import('@/lib/content/compile-carousel-reference-layout')
    const STAT_CARD: ReferenceCarouselAnalysis['slides'][number]['components'] = [
      {
        role: 'headline', componentId: 'card_header_name_location', text: 'Trishika in Mumbai, India',
        box: { x: 0.15, y: 0.11, width: 0.7, height: 0.03 }, evidence: { source: 'reconciled', confidence: 0.95 },
        align: 'left', lineCount: 1, wordCount: 5, textPresent: true,
      },
      {
        role: 'body', componentId: 'card_body_specs', text: 'AI Model: ChatGPT Use Case: Writing lyrics Monthly cost: $18',
        box: { x: 0.15, y: 0.18, width: 0.7, height: 0.17 }, evidence: { source: 'reconciled', confidence: 0.96 },
        align: 'left', lineCount: 4, wordCount: 12, textPresent: true,
      },
      {
        role: 'body', componentId: 'narrative_body_text', text: 'For years, Trishika Udyawar taught young children to dance using a library of existing songs.',
        box: { x: 0.15, y: 0.63, width: 0.7, height: 0.14 }, evidence: { source: 'reconciled', confidence: 0.97 },
        align: 'left', lineCount: 4, wordCount: 28, textPresent: true,
      },
    ]
    // Compiled with the old compiler: the layout has headline + body and no secondary slot.
    const compiled = compileCarouselReferenceLayouts(profile, analysisWith(STAT_CARD))
    const legacyEntry = compiled.referenceSequence[0]
    const { secondaryBodySlot: _dropped, ...legacyLayout } = legacyEntry.layout!
    const legacyProfile: CarouselStyleProfile = { ...compiled, referenceSequence: [{ ...legacyEntry, layout: legacyLayout }] }
    expect(legacyProfile.referenceSequence[0].layout?.secondaryBodySlot).toBeUndefined()

    const filled = attachSecondaryBodySlots(legacyProfile)
    expect(filled.referenceSequence[0].layout?.secondaryBodySlot).toMatchObject({
      presence: 'optional',
      observedWords: 12,
      box: { x: 0.15, y: 0.18, width: 0.7, height: 0.17 },
    })
    expect(filled.referenceSequence[0].layout?.bodySlot?.observedWords).toBe(28)
    // Idempotent, and a profile with no stored analysis is returned as-is.
    expect(attachSecondaryBodySlots(filled)).toBe(filled)
    const { referenceAnalysis: _none, ...noAnalysis } = legacyProfile
    expect(attachSecondaryBodySlots(noAnalysis)).toBe(noAnalysis)
  })
})
