import { describe, expect, it } from 'vitest'

import {
  cleanPhotoSubject,
  copyWithSlidePhotoRequests,
  lastSearchForSlide,
  readSlidePhotoRequest,
  searchAgainNote,
  slidePhotoRequestsFor,
  slidePhotoResults,
} from './carousel-slide-photo-request'

describe('ENG-921 — a slide\'s photo request on a repaint\'s copy', () => {
  it('rides on the named slides only, and is read back only off a repaint\'s own copy, for the slides it paints', () => {
    const copy = { caption: 'c', slides: [1, 2, 3].map((position) => ({ position, content: { headline: `H${position}` } })) }
    const withRequests = copyWithSlidePhotoRequests(copy, new Map([[2, { kind: 'operator_photo' as const, ref: 'bucket/ws/a.jpg' }]]))
    expect(withRequests.caption).toBe('c')
    expect((withRequests.slides as Array<Record<string, unknown>>).map((slide) => 'photo_request' in slide)).toEqual([false, true, false])
    const slides = withRequests.slides as unknown[]
    expect([...slidePhotoRequestsFor({ slides, fromOverride: true, repaintOnly: new Set([2]) })]).toEqual([[2, { kind: 'operator_photo', ref: 'bucket/ws/a.jpg' }]])
    // The stored copy, or a slide the repaint keeps: no request.
    expect(slidePhotoRequestsFor({ slides, fromOverride: false, repaintOnly: new Set([2]) }).size).toBe(0)
    expect(slidePhotoRequestsFor({ slides, fromOverride: true, repaintOnly: undefined }).size).toBe(0)
    expect(slidePhotoRequestsFor({ slides, fromOverride: true, repaintOnly: new Set([3]) }).size).toBe(0)
  })

  it('reads a malformed request as none, and bounds what a search again carries', () => {
    expect(readSlidePhotoRequest({ photo_request: { kind: 'operator_photo', ref: '' } })).toBeUndefined()
    expect(readSlidePhotoRequest({ photo_request: { kind: 'paint_me' } })).toBeUndefined()
    expect(readSlidePhotoRequest({ photo_request: 'x' })).toBeUndefined()
    expect(readSlidePhotoRequest({ photo_request: { kind: 'search_again', subject: '  MrBeast\nportrait ', excludePages: ['https://a', 3, ''], triedQueries: 'nope' } }))
      .toEqual({ kind: 'search_again', subject: 'MrBeast portrait', excludePages: ['https://a'], triedQueries: [] })
    expect(cleanPhotoSubject('x'.repeat(300))).toHaveLength(120)
    expect(cleanPhotoSubject('   ')).toBeUndefined()
  })

  it('takes what the last search turned down for that slide, and the library queries it ran', () => {
    const metadata = {
      photo_desk: { commons: { queries: ['A', 'B'] }, openverse: { queries: ['B', 'C'] } },
      slides: [
        { position: 1, photo_desk: { outcome: 'placed', candidate_id: 'x', source_url: 'https://placed' } },
        { position: 2, photo_desk: { outcome: 'no_photo_passed', considered: 2, rejected: [{ candidate_id: 'a', source_url: 'https://one' }, { candidate_id: 'b' }, { candidate_id: 'c', source_url: 'https://one' }] } },
      ],
    }
    expect(lastSearchForSlide(metadata, 2)).toEqual({ excludePages: ['https://one'], triedQueries: ['A', 'B', 'C'] })
    expect(lastSearchForSlide(metadata, 1).excludePages).toEqual([])
    expect(lastSearchForSlide(null, 1)).toEqual({ excludePages: [], triedQueries: [] })
  })

  it('says, slide by slide, what a search again found', () => {
    const results = slidePhotoResults({ slides: [
      { position: 1, photo_desk: { outcome: 'placed', outlet: 'flickr.com' } },
      { position: 3, photo_desk: { outcome: 'no_photo_passed', considered: 1, rejected: [{ failed: ['right_person'] }] } },
      { position: 4 },
    ] }, [1, 3, 4])
    expect(results).toEqual([
      { position: 1, placed: true, operatorSupplied: false, outlet: 'flickr.com' },
      { position: 3, placed: false, considered: 1, reasons: ['1 did not show the right person'] },
      { position: 4, placed: false, considered: 0, reasons: [] },
    ])
    expect(searchAgainNote(results)).toBe('A new search found a real photo that passed the checks for slide 1 (from flickr.com). '
      + 'Slide 3: still no real photo passed the checks (of the 1 photo checked, 1 did not show the right person). '
      + 'Slide 4: still no real photo passed the checks (the search found no new photo to check).')
  })
})

describe('ENG-1500 — a kept photo request', () => {
  it('reads an https photo with its page and credit', () => {
    expect(readSlidePhotoRequest({ photo_request: { kind: 'keep_photo', imageUrl: 'https://img.example/a.jpg', sourceUrl: 'https://page.example/a', credit: 'Photo: Example' } }))
      .toEqual({ kind: 'keep_photo', imageUrl: 'https://img.example/a.jpg', sourceUrl: 'https://page.example/a', credit: 'Photo: Example' })
  })
  it('refuses a photo that is not an https address', () => {
    expect(readSlidePhotoRequest({ photo_request: { kind: 'keep_photo', imageUrl: 'data:image/png;base64,AAAA', sourceUrl: 'x' } })).toBeUndefined()
  })
})
