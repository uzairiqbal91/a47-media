/**
 * ENG-515 (2a) — when the operator attaches an image, the WRITE stage must set aside the selected
 * references the same way the RENDER stage already does.
 *
 * The two stages disagreed about the same run. `render-html-carousel.ts` swaps to the neutral house
 * profile when `ad_hoc_references` is present ("an attachment silences the saved LOOK"); the copy
 * pipeline resolved the brand profile directly and never looked at the attachment. Measured on prod
 * 2026-09-02, andre-trungphan `087e01ef`: news-card visuals over duck-carousel word budgets —
 * "In 200 Days", body forbidden, on a nine-slide explainer.
 *
 * Blast radius, measured before building: of 324 carousel runs since 1 Aug, exactly 4 carried an
 * attachment AND took reference budgets — all four on 2 Sep, all four bad. The 7 attachment runs
 * that already behaved this way (no selection on the workspace) include the Myco MMA carousel with
 * 18–42-word bodies, which is the output this rule reproduces.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  DEFAULT_CAROUSEL_STYLE_PROFILE,
  referenceLedStyleProfile,
  resolveCarouselSlideTextSlots,
  type CarouselStyleProfile,
} from '@/lib/content/carousel-style-profile'

/** A brand profile the way Daman's looks after selection: one reference stamped on `content`. */
const brandProfile: CarouselStyleProfile = {
  ...DEFAULT_CAROUSEL_STYLE_PROFILE,
  referenceKind: 'multi_seed_set',
  referenceCount: 1,
  colors: { background: '#071339', foreground: '#fefefe', accent: '#e9b92a' },
  middle: {
    ...DEFAULT_CAROUSEL_STYLE_PROFILE.middle,
    copyCapacity: { ...DEFAULT_CAROUSEL_STYLE_PROFILE.middle.copyCapacity, bodyMaxWords: 30 },
  },
  referenceSequence: [{
    position: 1,
    archetypeId: 'photo-explainer',
    slideClass: 'content' as const,
    layout: {
      source: 'reconciled_component_analysis' as const,
      confidence: 0.96,
      warnings: [],
      headlineSlot: {
        ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0].slots.headline,
        presence: 'required' as const,
        minWords: 2,
        maxWords: 3,
        targetLines: 1,
      },
      bodySlot: {
        ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0].slots.body,
        presence: 'forbidden' as const,
        minWords: 0,
        maxWords: 0,
      },
    },
  }],
}

describe('an attachment sets the selected references aside for copy too (ENG-515 2a)', () => {
  it('the swapped profile derives ARCHETYPE contracts, not the reference layout', () => {
    const withReference = resolveCarouselSlideTextSlots(brandProfile, { position: 2, kind: 'content' })
    // Sanity: without the swap, the reference layout rules — the duck/quote-card behaviour.
    expect(withReference.source).toBe('reference_layout')
    expect(withReference.headline.maxWords).toBe(3)
    expect(withReference.body.presence).toBe('forbidden')

    const swapped = referenceLedStyleProfile(brandProfile)
    const withAttachment = resolveCarouselSlideTextSlots(swapped, { position: 2, kind: 'content' })
    expect(withAttachment.source).toBe('archetype')
    expect(withAttachment.body.presence).not.toBe('forbidden')
    expect(withAttachment.headline.maxWords).toBeGreaterThanOrEqual(6)
  })

  it('keeps the brand copy capacity and drops the brand colours — the look yields, the skeleton stays', () => {
    const swapped = referenceLedStyleProfile(brandProfile)
    expect(swapped.middle.copyCapacity.bodyMaxWords).toBe(30)
    expect(swapped.colors).toEqual(DEFAULT_CAROUSEL_STYLE_PROFILE.colors)
    expect(swapped.referenceSequence).toEqual([])
  })

  it('the copy pipeline gates its profile on the run attachments, with the SAME helper', () => {
    // A mocked pipeline cannot see this seam — the defect was two stages resolving the same
    // profile through different rules — so this asserts the wiring in source, the way
    // render-html-carousel.test.ts already guards the render half of the rule.
    const source = readFileSync(
      resolve(__dirname, '..', 'automation', 'pipeline.ts'),
      'utf8',
    )
    const carouselBlock = source.slice(source.indexOf('isCarouselFormat'))
    // Assert the BRANCH, not the mention: `toContain('referenceLedStyleProfile(')` passes just as
    // happily on `length === 0 ? referenceLedStyleProfile(...) : brandStyleProfile`, which is the
    // one regression a seam test exists to catch.
    expect(carouselBlock).toMatch(
      /pipelineAdHocReferences\.length > 0\s*\?\s*referenceLedStyleProfile\(brandStyleProfile\)\s*:\s*brandStyleProfile/,
    )
    // And that the attachment list is re-validated against THIS workspace, not read raw.
    expect(carouselBlock).toMatch(
      /sanitizeAdHocReferencePaths\(\s*\(run\.metadata[^)]*\)\?\.ad_hoc_references,\s*run\.client_workspace_id,/,
    )
    // Swapping the copy CONTRACTS while still telling the writer the selected reference "is an
    // exact structural contract" puts two sources of truth in one prompt. The narrative rule has
    // to yield to the attachment on the same condition the contracts do.
    expect(carouselBlock).toMatch(
      /const referencesGovernCopy = pipelineAdHocReferences\.length === 0/,
    )
    expect(carouselBlock).toMatch(
      /const selectedStyleRule = referencesGovernCopy && styleContract\.source === 'selected_style'/,
    )
  })
})
