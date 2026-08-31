import { describe, expect, it } from 'vitest'
import { fitCarouselSecondaryCopy } from '@/lib/content/carousel-copy-fit'
import { resolveCarouselSafeAreaContract } from '@/lib/content/carousel-safe-areas'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'

/**
 * ENG-416 — every text slot gets a measured budget, not just headline and body.
 *
 * The gap: `resolveCarouselCopySlots` tightened two of five slots. The footer had a resolved BOX
 * but no character budget, so a 190-character source line reached the renderer unchallenged and
 * overflowed the canvas (slide 1, 2026-08-30: text at y=1347 of 1350, 2px clear, 68px required).
 */
const canvas = { width: 1080, height: 1350 }
const slide = { position: 3, kind: 'receipt', styleArchetypeRole: 'text_editorial' as const }
const contract = resolveCarouselSafeAreaContract({
  profile: DEFAULT_CAROUSEL_STYLE_PROFILE, slide, canvas,
})

describe('fitCarouselSecondaryCopy', () => {
  it('passes copy that fits its measured slot untouched', () => {
    const result = fitCarouselSecondaryCopy('Free Malaysia Today · The Vibes', contract.slots.footer, canvas)
    expect(result.overBudget).toBe(false)
    expect(result.text).toBe('Free Malaysia Today · The Vibes')
  })

  it('reports the 190-character source line that caused the live overflow as over budget', () => {
    const real = "Review all colonial-era, pre-Merdeka laws, says Ramkarpal · Abolish 'Colonial-era' Sedition Act - Ramkarpal · Time to repeal draconian colonial-era laws, Ramkarpal tells govt after PM's UiTM speech"
    const result = fitCarouselSecondaryCopy(real, contract.slots.footer, canvas)
    expect(real.length).toBeGreaterThan(180)
    expect(result.overBudget).toBe(true)
    expect(result.text.length).toBeLessThan(real.length)
  })

  it('never returns copy longer than the slot budget', () => {
    const result = fitCarouselSecondaryCopy('x'.repeat(500), contract.slots.footer, canvas)
    expect(result.text.length).toBeLessThanOrEqual(contract.slots.footer.budget.maxCharacters)
  })

  it('leaves a forbidden slot empty rather than inventing room for it', () => {
    const forbidden = { ...contract.slots.footer, presence: 'forbidden' as const }
    expect(fitCarouselSecondaryCopy('Some source', forbidden, canvas).text).toBe('')
  })

  it('handles empty input without reporting a breach', () => {
    const result = fitCarouselSecondaryCopy('', contract.slots.footer, canvas)
    expect(result.text).toBe('')
    expect(result.overBudget).toBe(false)
  })
})

/**
 * Review regression guards (ENG-416 pre-merge review, 2026-08-31).
 *
 * Two defects found while verifying this contract. Both were silent — the render still succeeded,
 * it simply showed less than the layout could hold.
 */
describe('copy budgets are measured at the size the slot is actually painted at', () => {
  it('does not clamp the cover body below what the compositor can shrink-fit', () => {
    const cover = resolveCarouselSafeAreaContract({
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slide: { position: 1, kind: 'cover' },
      canvas,
    })
    // Measured at the DECLARED 34px this slot budgets one line; the compositor shrinks a body to
    // 0.7x before it ellipsizes, and two lines fit there. Budgeting at the declared size took the
    // default cover's body copy down to 1 line / 7 words / 43 characters on every carousel.
    expect(cover.slots.body.budget.maxLines).toBeGreaterThanOrEqual(2)
    expect(cover.slots.body.budget.maxWords).toBeGreaterThan(7)
    expect(cover.slots.headline.budget.maxLines).toBeGreaterThanOrEqual(4)
  })

  it('still holds the footer to its declared size — nothing shrink-fits a source line', () => {
    // The mirror of the test above, and the reason the shrink floor is per-slot rather than
    // global: widening the footer the same way lets the 190-character line back through.
    expect(contract.slots.footer.budget.measuredAtFontSizePx)
      .toBe(contract.slots.footer.typography.sizePx)
  })
})

describe('a slot with no room reports no attribution rather than punctuation', () => {
  it('returns an empty string, not a bare ellipsis, when the budget rounds to nothing', () => {
    const starved = {
      ...contract.slots.footer,
      budget: { ...contract.slots.footer.budget, maxCharacters: 0, maxWords: 0, maxLines: 0 },
    }
    const result = fitCarouselSecondaryCopy('Free Malaysia Today · The Vibes', starved, canvas)
    expect(result.text).toBe('')
    expect(result.overBudget).toBe(true)
  })
})
