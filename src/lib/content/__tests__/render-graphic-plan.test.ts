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
    const nominal = carouselAiSlidePlan(1, 'gpt-image-2')
    expect(graphicPaintPlan({ model: 'gpt-image-2', windowMs: undefined })).toEqual({
      firstBudgetMs: nominal.budgetMs,
      fallbackModels: nominal.fallbackModels,
      windowMs: undefined,
    })
  })

  it('splits a real window: the first paint gets at most half of what the check leaves', () => {
    const windowMs = 240_000
    const plan = graphicPaintPlan({ model: 'gpt-image-2', windowMs })
    const half = Math.floor((windowMs - WORD_CHECK_TIMEOUT_MS) / 2)
    expect(plan.firstBudgetMs).toBeLessThanOrEqual(half)
    expect(plan.firstBudgetMs).toBeGreaterThanOrEqual(MIN_LADDER_RUNG_MS)
    expect(plan.windowMs).toBe(windowMs)
  })

  it('a window too small for even one paint reports a budget under the ladder floor', () => {
    const plan = graphicPaintPlan({ model: 'gpt-image-2', windowMs: WORD_CHECK_TIMEOUT_MS + 10_000 })
    expect(plan.firstBudgetMs).toBeLessThan(MIN_LADDER_RUNG_MS)
  })

  it('never plans more than one redraw', () => {
    expect(GRAPHIC_MAX_PAINT_ATTEMPTS).toBe(2)
  })
})
