// @vitest-environment node
/**
 * ENG-1179 — a video carousel posts its copy of a carousel's slides only while that carousel still
 * stands as copied (review, 9 Oct: rejected or re-rendered since, the copy is stale).
 */
import { describe, expect, it } from 'vitest'

import { staleVideoCarouselReason, videoCarouselOf, videoCarouselSourceRunIds, videoCarouselSourceWaiting } from '../video-carousel-source'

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

describe('ENG-588 — videoCarouselSourceRunIds', () => {
  const CAR = '33333333-3333-3333-3333-333333333333'
  function recording(rows: Array<{ run_id: unknown }> | null, error: { message: string } | null = null) {
    const calls: Array<[string, ...unknown[]]> = []
    const chain: Record<string, unknown> = {}
    chain.select = (...a: unknown[]) => { calls.push(['select', ...a]); return chain }
    chain.in = (...a: unknown[]) => { calls.push(['in', ...a]); return chain }
    chain.eq = (...a: unknown[]) => { calls.push(['eq', ...a]); return Promise.resolve({ data: rows, error }) }
    return { client: { from: (table: string) => { calls.push(['from', table]); return chain } } as never, calls }
  }

  it('reads the carousels behind the pieces, in this workspace only', async () => {
    const { client, calls } = recording([{ run_id: 'run-src' }])
    expect(await videoCarouselSourceRunIds(client, 'ws-1', [CAR, CAR, null, 'not-a-uuid'])).toEqual(['run-src'])
    expect(calls).toContainEqual(['from', 'content_outputs'])
    expect(calls).toContainEqual(['in', 'id', [CAR]])
    expect(calls).toContainEqual(['eq', 'client_workspace_id', 'ws-1'])
  })

  it('no video carousels: no read', async () => {
    const { client, calls } = recording([])
    expect(await videoCarouselSourceRunIds(client, 'ws-1', [null, undefined])).toEqual([])
    expect(calls).toHaveLength(0)
  })

  it('a failed read gives none', async () => {
    expect(await videoCarouselSourceRunIds(recording(null, { message: 'boom' }).client, 'ws-1', [CAR])).toEqual([])
    const throwing = { from: () => { throw new Error('down') } } as never
    expect(await videoCarouselSourceRunIds(throwing, 'ws-1', [CAR])).toEqual([])
  })

  it('videoCarouselOf reads only a uuid', () => {
    expect(videoCarouselOf({ video_carousel_of: CAR })).toBe(CAR)
    expect(videoCarouselOf({ video_carousel_of: 'car-1' })).toBeNull()
    expect(videoCarouselOf(null)).toBeNull()
  })
})
