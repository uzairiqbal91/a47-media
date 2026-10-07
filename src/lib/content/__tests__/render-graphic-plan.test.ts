/**
 * ENG-708 — a Graphic's paint plan leaves room for the word-check and one redraw.
 *
 * The carousel plan gives one slide the whole provider window. A Graphic paints, checks, and may
 * paint again inside the same lease, so the window is split: the first paint gets at most half of
 * what is left after the check's 30 s. Below the ladder floor the redraw is simply not started.
 */
import { describe, expect, it } from 'vitest'
import { MIN_LADDER_RUNG_MS } from '@/lib/ai/graphic-ladder-limits'
import { carouselAiSlidePlan } from '@/lib/content/carousel-ai-models'
import { WORD_CHECK_TIMEOUT_MS } from '@/lib/content/graphic-word-check'
import { GRAPHIC_MAX_PAINT_ATTEMPTS, graphicPaintPlan } from '@/lib/content/render-graphic'

describe('graphicPaintPlan', () => {
  it('with no deadline it is the nominal single-slide plan', () => {
    const nominal = carouselAiSlidePlan(1, 'gpt-image-2.5-flare')
    expect(graphicPaintPlan({ model: 'gpt-image-2.5-flare', windowMs: undefined })).toEqual({
      firstBudgetMs: nominal.budgetMs,
      fallbackModels: nominal.fallbackModels,
      windowMs: undefined,
    })
  })

  it('the first paint gets a full carousel slide budget — never halved for the redraw (Myco 742c87a0)', () => {
    const windowMs = 240_000
    const carousel = carouselAiSlidePlan(1, 'gpt-image-2.5-flare', { windowMs })
    const plan = graphicPaintPlan({ model: 'gpt-image-2.5-flare', windowMs, leaseRemainingMs: 540_000 })
    expect(plan.firstBudgetMs).toBe(carousel.budgetMs)
    expect(plan.fallbackModels).toEqual(carousel.fallbackModels)
    expect(plan.firstBudgetMs).toBeGreaterThan(Math.floor((windowMs - WORD_CHECK_TIMEOUT_MS) / 2))
  })

  it('the redraw purse is what the lease has left, wider than the provider window', () => {
    const plan = graphicPaintPlan({ model: 'gpt-image-2.5-flare', windowMs: 240_000, leaseRemainingMs: 540_000 })
    expect(plan.windowMs).toBe(540_000)
    expect(plan.windowMs!).toBeGreaterThan(plan.firstBudgetMs + WORD_CHECK_TIMEOUT_MS + MIN_LADDER_RUNG_MS)
  })

  it('a window too small for even one paint reports a budget under the ladder floor', () => {
    const plan = graphicPaintPlan({ model: 'gpt-image-2.5-flare', windowMs: 10_000 })
    expect(plan.firstBudgetMs).toBeLessThan(MIN_LADDER_RUNG_MS)
  })

  it('never plans more than one redraw', () => {
    expect(GRAPHIC_MAX_PAINT_ATTEMPTS).toBe(2)
  })
})
