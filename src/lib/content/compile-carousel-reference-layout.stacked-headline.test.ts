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
    // The budget the writer is held to. Before the fix this was 2-3 words on one line, which is
    // where "Fed Probability" came from.
    expect(headlineSlot?.maxWords).toBe(5)
    expect(headlineSlot?.minWords).toBe(4)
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
