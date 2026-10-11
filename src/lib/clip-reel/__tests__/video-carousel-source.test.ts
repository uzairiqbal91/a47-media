// @vitest-environment node
/**
 * ENG-1179 — a video carousel posts its copy of a carousel's slides only while that carousel still
 * stands as copied (review, 9 Oct: rejected or re-rendered since, the copy is stale).
 */
import { describe, expect, it } from 'vitest'

import { staleVideoCarouselReason, videoCarouselSourceWaiting } from '../video-carousel-source'

function service(row: Record<string, unknown> | null, error: { message: string } | null = null) {
  const chain: Record<string, unknown> = {}
  chain.select = () => chain
  chain.eq = () => chain
  chain.maybeSingle = async () => ({ data: row, error })
  return { from: () => chain } as never
}
const piece = { content: { kind: 'video_carousel', video_carousel_of: 'car-1' }, generated_image_urls: ['a', 'b'] }

describe('staleVideoCarouselReason', () => {
  it('the carousel as copied, approved or posted: may post', async () => {
    expect(await staleVideoCarouselReason(service({ review_status: 'approved', generated_image_urls: ['a', 'b'] }), piece)).toBeNull()
    expect(await staleVideoCarouselReason(service({ review_status: 'published', generated_image_urls: ['a', 'b'] }), piece)).toBeNull()
  })
  it('rejected, re-rendered, gone, unreadable or unnamed: refused', async () => {
    expect(await staleVideoCarouselReason(service({ review_status: 'rejected', generated_image_urls: ['a', 'b'] }), piece)).toMatch(/was rejected/)
    expect(await staleVideoCarouselReason(service({ review_status: 'pending_review', generated_image_urls: ['a', 'b'] }), piece)).toMatch(/no longer approved/)
    expect(await staleVideoCarouselReason(service({ review_status: 'approved', generated_image_urls: ['a', 'c'] }), piece)).toMatch(/slides changed/)
    expect(await staleVideoCarouselReason(service(null), piece)).toMatch(/no longer exists/)
    expect(await staleVideoCarouselReason(service(null, { message: 'down' }), piece)).toMatch(/could not be checked/)
    expect(await staleVideoCarouselReason(service(null), { content: { kind: 'video_carousel' } })).toMatch(/does not say/)
  })
})

describe('ENG-1215 — before its approval, a carousel still waiting for review is not stale', () => {
  it('waiting is fine before approval (one approval covers both), never at publish', async () => {
    const waiting = service({ review_status: 'pending_review', generated_image_urls: ['a', 'b'] })
    expect(await staleVideoCarouselReason(waiting, piece, { beforeApproval: true })).toBeNull()
    expect(await staleVideoCarouselReason(service({ review_status: 'draft', generated_image_urls: ['a', 'b'] }), piece, { beforeApproval: true })).toBeNull()
    expect(await staleVideoCarouselReason(waiting, piece)).toMatch(/no longer approved/)
    // Rejected or re-rendered is stale either way.
    expect(await staleVideoCarouselReason(service({ review_status: 'rejected', generated_image_urls: ['a', 'b'] }), piece, { beforeApproval: true })).toMatch(/was rejected/)
    // Its words changed: refused before an approval that covers the carousel; publish compares slides only.
    const worded = { ...piece, carousel_copy: { caption: 'Old caption', slides: [] } }
    expect(await staleVideoCarouselReason(service({ review_status: 'pending_review', generated_image_urls: ['a', 'b'], carousel_copy: { caption: 'New caption', slides: [] } }), worded, { beforeApproval: true })).toMatch(/words changed/)
    expect(await staleVideoCarouselReason(service({ review_status: 'approved', generated_image_urls: ['a', 'b'], carousel_copy: { caption: 'New caption', slides: [] } }), worded)).toBeNull()
    expect(await staleVideoCarouselReason(service({ review_status: 'pending_review', generated_image_urls: ['a', 'c'] }), piece, { beforeApproval: true })).toMatch(/slides changed/)
  })
  it('videoCarouselSourceWaiting says when approving it approves the carousel too', async () => {
    expect(await videoCarouselSourceWaiting(service({ review_status: 'pending_review' }), piece)).toBe(true)
    expect(await videoCarouselSourceWaiting(service({ review_status: 'approved' }), piece)).toBe(false)
    expect(await videoCarouselSourceWaiting(service(null), { content: {} })).toBe(false)
  })
})
