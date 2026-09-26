import { describe, expect, it } from 'vitest'
import {
  deriveFeedRenderState,
  RENDER_FAILURE_GRACE_MS,
  resolveVisibleCarouselSlideImage,
} from './feed-image-status'

/**
 * ENG-475. The distinction these tests exist to protect: a SLOW render and a DEAD one must never
 * collapse to the same state. That collapse is what left a blank carousel indistinguishable from
 * one still working.
 */
describe('deriveFeedRenderState', () => {
  const selected = (status: string, imageCount: number) => ({ status, imageCount, isSelected: true })
  const unselected = (status: string, imageCount: number) => ({ status, imageCount, isSelected: false })

  it('reports rendering while a variant is queued', () => {
    const result = deriveFeedRenderState([unselected('queued', 0)], 5)
    expect(result.state).toBe('rendering')
    expect(result.expectedSlides).toBe(5)
  })

  it('reports rendering while a variant is mid-render', () => {
    expect(deriveFeedRenderState([unselected('rendering', 0)]).state).toBe('rendering')
  })

  // ENG-848 — `image_urls` lands only at the end, so the painted count is what moves "Drawing n/m".
  it('counts slides painted so far on a variant still rendering', () => {
    const result = deriveFeedRenderState([{ status: 'rendering', imageCount: 0, isSelected: false, paintedCount: 3 }], 5)
    expect(result.state).toBe('rendering')
    expect(result.renderedSlides).toBe(3)
  })

  it('ignores a leftover painted count on a settled variant', () => {
    const result = deriveFeedRenderState([{ status: 'failed', imageCount: 0, isSelected: false, paintedCount: 4 }], 5)
    expect(result.renderedSlides).toBe(0)
  })

  it('reports ready once the SELECTED variant carries images', () => {
    const result = deriveFeedRenderState([selected('needs_review', 5)], 5)
    expect(result.state).toBe('ready')
    expect(result.renderedSlides).toBe(5)
  })

  it('reports ready from images published on the row, with no variant selected', () => {
    // The legacy path: pre-table rows carry their images on `generated_image_urls` alone.
    expect(deriveFeedRenderState([unselected('needs_review', 0)], 5, null, 5).state).toBe('ready')
  })

  /**
   * THE case that live testing caught, 2026-09-01, on `content_output 3c1f1d4b`.
   *
   * Seven slides requested. Slide 1 was refused by the image provider's safety filter; the other
   * six rendered. Because one slide failed, the whole variant was marked `failed` and never
   * selected — so `generated_image_urls` stayed empty and the operator saw a completely blank
   * carousel with six good images sitting unreachable in the database.
   *
   * The first version of this function called that `ready`, because images existed. It showed no
   * status at all — reproducing, from inside the fix, the exact silence the fix exists to remove.
   * An image nobody can see is not a rendered carousel.
   */
  it('is FAILED when six of seven slides rendered but the variant was never selected', () => {
    const result = deriveFeedRenderState([unselected('failed', 6)], 7)
    expect(result.state).toBe('failed')
    // The partial count still shows: "6 of 7" is the honest number to put beside the failure.
    expect(result.renderedSlides).toBe(6)
    expect(result.expectedSlides).toBe(7)
  })

  it('reports failed when every variant failed with nothing to show', () => {
    expect(deriveFeedRenderState([unselected('failed', 0)]).state).toBe('failed')
  })

  it('reports failed when a render claimed success but produced no picture', () => {
    expect(deriveFeedRenderState([unselected('needs_review', 0)]).state).toBe('failed')
    expect(deriveFeedRenderState([unselected('pass', 0)]).state).toBe('failed')
  })

  it('keeps a selected variant ready when a later attempt failed beside it', () => {
    // A retry that fails does not un-render pictures already on screen.
    expect(
      deriveFeedRenderState([selected('needs_review', 5), unselected('failed', 0)]).state,
    ).toBe('ready')
  })

  it('prefers a working attempt over a failed sibling', () => {
    expect(
      deriveFeedRenderState([unselected('failed', 0), unselected('rendering', 0)]).state,
    ).toBe('rendering')
  })

  describe('with no variants yet', () => {
    it('is UNKNOWN when nothing is known about the run', () => {
      const result = deriveFeedRenderState([])
      expect(result.state).toBe('unknown')
      expect(result.renderedSlides).toBe(0)
    })

    it('is RENDERING while the run is still working', () => {
      // The window an operator watches hardest: copy on screen, render not started. The run knows,
      // even though no variant does. Silence here is what made the card look finished when it was
      // not.
      expect(
        deriveFeedRenderState([], 5, { inFlight: true, rowAgeMs: 2_000 }).state,
      ).toBe('rendering')
    })

    it('is RENDERING inside the grace period even once the run is terminal', () => {
      // A carousel run flips to `completed` BEFORE its render starts, so declaring failure here
      // would flash a false "Render failed" on every healthy carousel.
      expect(
        deriveFeedRenderState([], 5, { inFlight: false, rowAgeMs: 5_000 }).state,
      ).toBe('rendering')
    })

    it('is FAILED once the run is terminal and the grace period has passed', () => {
      expect(
        deriveFeedRenderState([], 5, {
          inFlight: false,
          rowAgeMs: RENDER_FAILURE_GRACE_MS + 1_000,
        }).state,
      ).toBe('failed')
    })

    it('never declares failure on an unknown age', () => {
      // An unparseable timestamp must not be read as "old enough to be dead".
      expect(
        deriveFeedRenderState([], 5, { inFlight: false, rowAgeMs: null }).state,
      ).toBe('rendering')
    })
  })
})

describe('resolveVisibleCarouselSlideImage', () => {
  it('prefers the selected variant over compacted leftover HTML urls', () => {
    // e700c5cf: selected AI slide-1.png, generated_image_urls reduced to the HTML end-card.
    expect(resolveVisibleCarouselSlideImage({
      selectedVariantUrl: 'https://cdn.example/ai/slide-1.png',
      slideImageUrl: null,
      fallbackUrl: 'https://cdn.example/html/end-card.png',
    })).toBe('https://cdn.example/ai/slide-1.png')
  })

  it('ignores an empty selected slot and uses the slide, then the fallback', () => {
    expect(resolveVisibleCarouselSlideImage({
      selectedVariantUrl: '',
      slideImageUrl: 'https://cdn.example/slide.png',
      fallbackUrl: 'https://cdn.example/fallback.png',
    })).toBe('https://cdn.example/slide.png')
    expect(resolveVisibleCarouselSlideImage({
      selectedVariantUrl: '   ',
      slideImageUrl: null,
      fallbackUrl: 'https://cdn.example/fallback.png',
    })).toBe('https://cdn.example/fallback.png')
  })
})
