import { describe, expect, it } from 'vitest'

import { compileCarouselReferenceLayouts } from '@/lib/content/compile-carousel-reference-layout'
import type { ReferenceCarouselAnalysis } from '@/lib/content/eval/carousel-reference-analysis'
import {
  carouselStyleProfileSchema,
  DEFAULT_CAROUSEL_STYLE_PROFILE,
  MAX_LAYOUT_WARNING_CHARS,
  MAX_LAYOUT_WARNING_COUNT,
} from '@/lib/content/carousel-style-profile'

/**
 * ENG-427 hotfix, prod 2026-08-28 — an over-long warning must not kill the carousel.
 *
 * `carouselReferenceLayoutSchema.warnings` is `z.array(z.string().max(120))`, and this compile step
 * feeds it. An overflow does not degrade: `carouselStyleProfileSchema.parse` THROWS, the whole
 * `referenceSequence` is rejected, and the run dies with
 * `path: ["referenceSequence", N, "layout", "warnings", K]`.
 *
 * That happened in production when the OCR preflight's reason — which names missing runtime files —
 * landed here at several hundred characters. The first hotfix clamped that one producer, which was
 * too narrow: `warnings` is also filled from the VISION MODEL's free-form array (parsed as a bare
 * `z.array(z.string())`, and the prompt asks for `"warnings": []` with no length, vocabulary or
 * count constraint), so a single long English sentence reproduces the identical crash from a source
 * that no clamp on our own strings can reach.
 *
 * The clamp therefore lives at the funnel every warning passes through, and these drive it with
 * MODEL-shaped output rather than ours.
 */
describe('compileCarouselReferenceLayouts — layout warning limits (ENG-427)', () => {
  const profile = () => ({
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceCount: 1,
    referenceSequence: [{ position: 1, archetypeId: 'cover' }],
  })

  const analysisWith = (warnings: string[]): ReferenceCarouselAnalysis => ({
    version: 1,
    accountId: 'warning-limits',
    analysedAt: '2026-08-28T03:40:00.000Z',
    slides: [{
      version: 1,
      position: 1,
      status: 'analysed',
      slideClass: 'cover',
      slideType: 'cover',
      components: [{
        role: 'headline',
        box: { x: 0.1, y: 0.7, width: 0.8, height: 0.12 },
        evidence: { source: 'vision_classification', confidence: 0.9 },
        textPresent: true,
      }],
      warnings,
    }],
  })

  const compiledWarnings = (warnings: string[]) => {
    const compiled = compileCarouselReferenceLayouts(profile(), analysisWith(warnings))
    return { compiled, warnings: compiled.referenceSequence[0].layout?.warnings ?? [] }
  }

  it('clamps a model-authored sentence that overflows the schema', () => {
    const sentence =
      'the lower third of this slide is heavily compressed and the source attribution could not be '
      + 'read with any confidence at this resolution'
    expect(sentence.length).toBeGreaterThan(MAX_LAYOUT_WARNING_CHARS)

    for (const warning of compiledWarnings([sentence]).warnings) {
      expect(warning.length).toBeLessThanOrEqual(MAX_LAYOUT_WARNING_CHARS)
    }
  })

  /**
   * The assertion that matters most. A length check alone would pass on a compile step that
   * produced no layout at all, and the production symptom was a THROW, not a short string.
   */
  it('still produces a layout the schema accepts', () => {
    const { compiled, warnings } = compiledWarnings(['x'.repeat(400)])

    expect(compiled.referenceSequence[0].layout).toBeDefined()
    expect(warnings.length).toBeGreaterThan(0)
    expect(() => carouselStyleProfileSchema.parse(compiled)).not.toThrow()
  })

  it('still clamps the COUNT, which was the only limit enforced before', () => {
    const many = Array.from({ length: 30 }, (_, index) => `distinct_warning_${index}`)
    expect(compiledWarnings(many).warnings.length).toBeLessThanOrEqual(MAX_LAYOUT_WARNING_COUNT)
  })
})
