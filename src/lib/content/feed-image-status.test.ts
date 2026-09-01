import { describe, expect, it } from 'vitest'
import { deriveFeedRenderState } from './feed-image-status'

/**
 * ENG-475. The distinction these tests exist to protect: a SLOW render and a DEAD one must never
 * collapse to the same state. That collapse is what left 14% of carousels as grey cards
 * indistinguishable from the ones that were merely still working.
 */
describe('deriveFeedRenderState', () => {
  it('reports rendering while a variant is queued', () => {
    const result = deriveFeedRenderState([{ status: 'queued', imageCount: 0 }], 5)
    expect(result.state).toBe('rendering')
    expect(result.expectedSlides).toBe(5)
  })

  it('reports rendering while a variant is mid-render', () => {
    expect(deriveFeedRenderState([{ status: 'rendering', imageCount: 0 }]).state).toBe('rendering')
  })

  it('reports ready once any variant carries images', () => {
    const result = deriveFeedRenderState([{ status: 'needs_review', imageCount: 5 }], 5)
    expect(result.state).toBe('ready')
    expect(result.renderedSlides).toBe(5)
  })

  it('reports failed when every variant failed', () => {
    expect(deriveFeedRenderState([{ status: 'failed', imageCount: 0 }]).state).toBe('failed')
  })

  it('reports failed when a render claimed success but produced no picture', () => {
    // The 14.4% case measured on prod 2026-09-01: the row exists, the render reported a terminal
    // non-failure status, and there is no image. An operator has nothing to look at, so anything
    // softer than `failed` restores the silence this work removes.
    expect(deriveFeedRenderState([{ status: 'needs_review', imageCount: 0 }]).state).toBe('failed')
    expect(deriveFeedRenderState([{ status: 'pass', imageCount: 0 }]).state).toBe('failed')
  })

  it('is UNKNOWN with no variants, never failed', () => {
    // Legacy rows predating the table, and the gap between the content row landing and the first
    // variant write. Calling this `failed` would paint a failure on every carousel for the first
    // seconds of its life.
    const result = deriveFeedRenderState([])
    expect(result.state).toBe('unknown')
    expect(result.renderedSlides).toBe(0)
  })

  it('keeps a rendered variant ready when a later attempt failed beside it', () => {
    // A retry that fails does not un-render pictures already on screen.
    expect(
      deriveFeedRenderState([
        { status: 'needs_review', imageCount: 5 },
        { status: 'failed', imageCount: 0 },
      ]).state,
    ).toBe('ready')
  })

  it('prefers a working attempt over a failed sibling', () => {
    expect(
      deriveFeedRenderState([
        { status: 'failed', imageCount: 0 },
        { status: 'rendering', imageCount: 0 },
      ]).state,
    ).toBe('rendering')
  })

  it('counts the best attempt, not the sum, for partial progress', () => {
    // Two attempts at the same carousel are alternatives, not halves of one job — adding them
    // would report 7 of 5 slides done.
    const result = deriveFeedRenderState(
      [
        { status: 'failed', imageCount: 2 },
        { status: 'needs_review', imageCount: 5 },
      ],
      5,
    )
    expect(result.renderedSlides).toBe(5)
  })
})
