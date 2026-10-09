// @vitest-environment node
/**
 * ENG-1179 — a video carousel posts its copy of a carousel's slides only while that carousel still
 * stands as copied (review, 9 Oct: rejected or re-rendered since, the copy is stale).
 */
import { describe, expect, it } from 'vitest'

import { staleVideoCarouselReason } from '../video-carousel-source'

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
    expect(await staleVideoCarouselReason(service({ review_status: 'rejected', generated_image_urls: ['a', 'b'] }), piece)).toMatch(/no longer approved/)
    expect(await staleVideoCarouselReason(service({ review_status: 'approved', generated_image_urls: ['a', 'c'] }), piece)).toMatch(/slides changed/)
    expect(await staleVideoCarouselReason(service(null), piece)).toMatch(/no longer exists/)
    expect(await staleVideoCarouselReason(service(null, { message: 'down' }), piece)).toMatch(/could not be checked/)
    expect(await staleVideoCarouselReason(service(null), { content: { kind: 'video_carousel' } })).toMatch(/does not say/)
  })
})
