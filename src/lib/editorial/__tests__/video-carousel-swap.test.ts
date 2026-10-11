// @vitest-environment node
/** ENG-1234 — the approved video carousel that replaces a morning carousel at its slot. */
import { describe, expect, it } from 'vitest'

import { approvedVideoCarouselFor, isCarouselStory, materialWithPostedPiece, postedPieceOf } from '../video-carousel-swap'

describe('the pure parts', () => {
  it('postedPieceOf: the recorded video carousel, else the item\'s own piece', () => {
    expect(postedPieceOf({ content_output_id: 'car-1', material: { posted_piece: 'vc-1' } })).toBe('vc-1')
    expect(postedPieceOf({ content_output_id: 'car-1', material: { slideshow: {} } })).toBe('car-1')
    expect(postedPieceOf({ content_output_id: 'car-1', material: null })).toBe('car-1')
  })
  it('isCarouselStory: a carousel story only (what was made decides)', () => {
    expect(isCarouselStory({ format: 'carousel', format_delivered: 'carousel' })).toBe(true)
    expect(isCarouselStory({ format: 'clip_reel', format_delivered: 'carousel' })).toBe(true)
    expect(isCarouselStory({ format: 'carousel', format_delivered: 'clip_reel' })).toBe(false)
  })
  it('materialWithPostedPiece: sets or clears the key, keeps the rest, null when nothing changes', () => {
    expect(materialWithPostedPiece({ slideshow: { a: 1 } }, 'vc-1')).toEqual({ slideshow: { a: 1 }, posted_piece: 'vc-1' })
    expect(materialWithPostedPiece({ slideshow: { a: 1 }, posted_piece: 'vc-1' }, null)).toEqual({ slideshow: { a: 1 } })
    expect(materialWithPostedPiece({ posted_piece: 'vc-1' }, 'vc-1')).toBeNull()
    expect(materialWithPostedPiece(null, null)).toBeNull()
  })
})

describe('approvedVideoCarouselFor', () => {
  /** content_outputs: the video carousel query (a list), then the stale check's read of the carousel. */
  function service(videoCarousel: Record<string, unknown> | null, carousel: Record<string, unknown> | null) {
    return {
      from: () => {
        const chain: Record<string, unknown> = {}
        for (const name of ['select', 'eq', 'not', 'order', 'limit']) chain[name] = () => chain
        chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: videoCarousel ? [videoCarousel] : [], error: null })
        chain.maybeSingle = async () => ({ data: carousel, error: null })
        return chain
      },
    } as never
  }
  const vc = { id: 'vc-1', review_status: 'approved', reviewed_by: 'u', video_status: 'completed', video_url: 'https://v', content: { kind: 'video_carousel', video_carousel_of: 'car-1' }, generated_image_urls: ['a', 'b'] }

  it('a person-approved, finished, fresh video carousel replaces it', async () => {
    expect(await approvedVideoCarouselFor(service(vc, { review_status: 'approved', generated_image_urls: ['a', 'b'] }), 'ws-1', 'car-1')).toBe('vc-1')
  })
  it('none, an unfinished video, or a stale one (carousel re-rendered or no longer approved): the plain carousel posts', async () => {
    expect(await approvedVideoCarouselFor(service(null, null), 'ws-1', 'car-1')).toBeNull()
    expect(await approvedVideoCarouselFor(service({ ...vc, video_status: 'processing' }, { review_status: 'approved', generated_image_urls: ['a', 'b'] }), 'ws-1', 'car-1')).toBeNull()
    expect(await approvedVideoCarouselFor(service(vc, { review_status: 'approved', generated_image_urls: ['a', 'c'] }), 'ws-1', 'car-1')).toBeNull()
    expect(await approvedVideoCarouselFor(service(vc, { review_status: 'rejected', generated_image_urls: ['a', 'b'] }), 'ws-1', 'car-1')).toBeNull()
  })
})
