// @vitest-environment node
/** ENG-1234 — the approved video carousel that replaces a morning carousel at its slot. */
import { describe, expect, it, vi } from 'vitest'

import { FakeSupabase, fakeClient } from './fake-supabase'
import { approvedReelCarouselFor, approvedVideoCarouselFor, isCarouselStory, isReelStory, materialWithPostedPiece, postedPieceOf, reelCarouselAtSlot, reelCarouselRequestOf } from '../video-carousel-swap'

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

/** ENG-1373 — the video carousel of a reel story's own clip, approved by a person, takes the reel's slot. */
describe('reelCarouselAtSlot', () => {
  const chosen = { video_carousel: { accepted_by: 'p', accepted_at: 'x', candidate_id: 'c', styled_reel_id: 'req-1' } }
  const reelItem = (material: unknown = chosen) => ({ content_output_id: 'reel-out', format: 'clip_reel', format_delivered: 'clip_reel', material })
  const piece = (overrides: Record<string, unknown> = {}) => ({
    id: 'vc-1', client_workspace_id: 'ws-1', review_status: 'approved', reviewed_by: 'person', video_status: 'completed', created_at: '2026-10-18T05:00:00.000Z',
    content: { kind: 'styled_video', format: 'carousel', plan_status: 'made', styled_reel_id: 'req-1' },
    ...overrides,
  })
  const db = (outputs: Array<Record<string, unknown>>) => fakeClient(new FakeSupabase({ content_outputs: outputs }))

  it('the pure parts: a reel story, and the request it chose', () => {
    expect(isReelStory({ format: 'clip_reel', format_delivered: null })).toBe(true)
    expect(isReelStory({ format: 'clip_reel', format_delivered: 'carousel' })).toBe(false)
    expect(reelCarouselRequestOf(chosen)).toBe('req-1')
    expect(reelCarouselRequestOf({ video_carousel: { candidate_id: 'c' } })).toBeNull()
    expect(reelCarouselRequestOf(null)).toBeNull()
  })

  it('a person-approved, finished video carousel of its clip replaces the reel', async () => {
    expect(await reelCarouselAtSlot(db([piece(), { id: 'reel-out', review_status: 'approved' }]), 'ws-1', reelItem())).toEqual({ replacement: 'vc-1', ownApproved: true })
    // The reel itself never approved: it may not stand in for the video carousel.
    expect(await reelCarouselAtSlot(db([piece(), { id: 'reel-out', review_status: 'pending_review' }]), 'ws-1', reelItem())).toEqual({ replacement: 'vc-1', ownApproved: false })
    expect(await approvedReelCarouselFor(db([piece()]), 'ws-1', reelItem())).toBe('vc-1')
  })

  it('none chosen, or a carousel story: untouched, with nothing read', async () => {
    const from = vi.fn()
    expect(await reelCarouselAtSlot({ from } as never, 'ws-1', reelItem({}))).toEqual({ replacement: null, ownApproved: true })
    expect(await reelCarouselAtSlot({ from } as never, 'ws-1', { ...reelItem(), format: 'carousel', format_delivered: 'carousel' })).toEqual({ replacement: null, ownApproved: true })
    expect(from).not.toHaveBeenCalled()
  })

  it.each([
    ['approved by the plan, not a person', { reviewed_by: null }],
    ['still being made', { video_status: 'processing' }],
    ['waiting for review', { review_status: 'pending_review' }],
    ['in another workspace', { client_workspace_id: 'ws-2' }],
    ['made from another request', { content: { kind: 'styled_video', format: 'carousel', plan_status: 'made', styled_reel_id: 'req-2' } }],
  ])('no replacement when the video carousel is %s; the reel posts only if a person approved it', async (_why, overrides) => {
    expect(await reelCarouselAtSlot(db([piece(overrides), { id: 'reel-out', review_status: 'pending_review' }]), 'ws-1', reelItem())).toEqual({ replacement: null, ownApproved: false })
    expect(await reelCarouselAtSlot(db([piece(overrides), { id: 'reel-out', review_status: 'approved' }]), 'ws-1', reelItem())).toEqual({ replacement: null, ownApproved: true })
  })
})
