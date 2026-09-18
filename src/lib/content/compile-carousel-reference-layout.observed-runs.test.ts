import { describe, expect, it } from 'vitest'

import { compileCarouselReferenceLayouts } from '@/lib/content/compile-carousel-reference-layout'
import {
  MAX_OBSERVED_RUN_CHARS,
  MAX_OBSERVED_TEXT_CHARS,
  type ReferenceCarouselAnalysis,
} from '@/lib/content/eval/carousel-reference-analysis'
import {
  carouselStyleProfileSchema,
  DEFAULT_CAROUSEL_STYLE_PROFILE,
} from '@/lib/content/carousel-style-profile'

/**
 * ENG-689, prod 2026-09-15 17:51 UTC onwards — a wordy reference slide must not kill the workspace.
 *
 * The ENG-427 shape, one field over. A body component's `text` may legally run to
 * MAX_OBSERVED_TEXT_CHARS (the stacked-title merge joins runs up to that length), but
 * `colorSemanticsFromComponent` copied it into `observedRuns[].text`, whose cap is the shorter
 * MAX_OBSERVED_RUN_CHARS — and the measured profile then goes through a hard
 * `carouselStyleProfileSchema.parse`. THR's eight references carried ~350-character bodies, its
 * cached profile had been dropped by a brand-kit save, and every run for the workspace died with
 * `path: ["semanticStyleSystem","textStyles",N,"colorSemantics","observedRuns",0,"text"]`.
 *
 * These drive the compiler with a component shaped like that reference: text between the two caps,
 * a typography colour, and NO model-supplied colorSemantics, so the producer has to build one.
 */
describe('compileCarouselReferenceLayouts — observed-run limits (ENG-689)', () => {
  const profile = () => ({
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceCount: 1,
    referenceSequence: [{ position: 1, archetypeId: 'text-editorial' }],
  })

  const analysisWithBody = (text: string): ReferenceCarouselAnalysis => ({
    version: 1,
    accountId: 'observed-run-limits',
    analysedAt: '2026-09-16T12:00:00.000Z',
    slides: [{
      version: 1,
      position: 1,
      status: 'analysed',
      slideClass: 'content',
      slideType: 'text_only',
      components: [
        {
          role: 'headline',
          box: { x: 0.08, y: 0.12, width: 0.84, height: 0.14 },
          evidence: { source: 'vision_classification', confidence: 0.92 },
          typography: { family: 'sans', sizePx: 60, weight: 700, lineHeight: 1.05, letterSpacingEm: 0, color: '#111111' },
          contentSemantic: { kind: 'generic', relations: [] },
          text: 'Jean Smart makes Emmy history',
          textPresent: true,
        },
        {
          role: 'body',
          box: { x: 0.08, y: 0.3, width: 0.84, height: 0.4 },
          evidence: { source: 'vision_classification', confidence: 0.9 },
          typography: { family: 'sans', sizePx: 28, weight: 400, lineHeight: 1.3, letterSpacingEm: 0, color: '#333333' },
          contentSemantic: { kind: 'generic', relations: [] },
          text,
          textPresent: true,
        },
      ],
      warnings: [],
    }],
  })

  const betweenTheCaps = 'The Hacks star won Outstanding Lead Actress in a Comedy Series, becoming the first female performer ever to win an Emmy for every season of their series across four seasons. '
    .repeat(3)
    .slice(0, 450)

  it('the fixture sits between the two caps, which is the case that used to throw', () => {
    expect(betweenTheCaps.length).toBeGreaterThan(MAX_OBSERVED_RUN_CHARS)
    expect(betweenTheCaps.length).toBeLessThanOrEqual(MAX_OBSERVED_TEXT_CHARS)
  })

  it('clamps the observed run it builds from a long body', () => {
    const compiled = compileCarouselReferenceLayouts(profile(), analysisWithBody(betweenTheCaps))
    const runs = (compiled.semanticStyleSystem?.textStyles ?? [])
      .flatMap((style) => style.colorSemantics?.observedRuns ?? [])
    expect(runs.length).toBeGreaterThan(0)
    for (const run of runs) expect(run.text.length).toBeLessThanOrEqual(MAX_OBSERVED_RUN_CHARS)
  })

  /**
   * The assertion that matters most — the production symptom was a THROW at the profile parse,
   * not a long string.
   */
  it('still produces a profile the schema accepts', () => {
    const compiled = compileCarouselReferenceLayouts(profile(), analysisWithBody(betweenTheCaps))
    expect(compiled.semanticStyleSystem?.textStyles.length).toBeGreaterThan(0)
    expect(() => carouselStyleProfileSchema.parse(compiled)).not.toThrow()
  })

  it('keeps the full text as observedText, whose cap is the longer one', () => {
    const compiled = compileCarouselReferenceLayouts(profile(), analysisWithBody(betweenTheCaps))
    const observed = compiled.referenceSequence[0].layout?.semanticElements
      ?.find((element) => element.role === 'body')?.observedText
    expect(observed).toBe(betweenTheCaps)
  })
})
