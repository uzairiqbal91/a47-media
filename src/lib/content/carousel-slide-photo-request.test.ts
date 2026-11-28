import { describe, expect, it } from 'vitest'

import {
  asksForRealPhoto,
  cleanPhotoSubject,
  copyWithSlidePhotoRequests,
  lastSearchForSlide,
  photoNoteFollowed,
  readSlidePhotoRequest,
  searchAgainNote,
  slidePhotoRequestsFor,
  slidePhotoResults,
  slideRunnerUp,
  slidesShowingPhoto,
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
    // ENG-2385 — a kept portrait on an event slide keeps its hold.
    expect(readSlidePhotoRequest({ photo_request: { kind: 'keep_photo', imageUrl: 'https://img.example/a.jpg', sourceUrl: 'https://page.example/a', portrait: true } })).toMatchObject({ portrait: true })
    // ENG-2444 — and so does one its page named.
    expect(readSlidePhotoRequest({ photo_request: { kind: 'keep_photo', imageUrl: 'https://img.example/a.jpg', sourceUrl: 'https://page.example/a', pagePortrait: true } })).toMatchObject({ pagePortrait: true })
    // ENG-2402 — and so does one found under a short form of the person's name.
    expect(readSlidePhotoRequest({ photo_request: { kind: 'keep_photo', imageUrl: 'https://img.example/a.jpg', sourceUrl: 'https://page.example/a', shortName: true } })).toMatchObject({ shortName: true })
    expect(readSlidePhotoRequest({ photo_request: { kind: 'keep_photo', imageUrl: 'data:image/png;base64,AAAA', sourceUrl: 'x' } })).toBeUndefined()
  })
})

describe('photoNoteFollowed (ENG-2061)', () => {
  const note = 'an airplane taking off from the runway'
  it('a real photo (the matcher held it to the note), a rescue picture or a story picture made from it follows it', () => {
    expect(photoNoteFollowed({ content_asset: { asset_type: 'real_photo' } }, note)).toBe(true)
    expect(photoNoteFollowed({ content_asset: { asset_type: 'ai_fallback' } }, note)).toBe(true)
    expect(photoNoteFollowed({ reason_codes: ['html_fallback', 'rescue_stock_photo'], content_asset: { asset_type: 'typographic_fallback' } }, note)).toBe(true)
  })
  it('artwork painted to the note follows it; artwork from the slide\'s words, no picture, or a dropped photo does not', () => {
    expect(photoNoteFollowed({ content_asset: { asset_type: 'typographic_fallback' }, picture_subject: { own: 'x', target: note } }, note)).toBe(true)
    expect(photoNoteFollowed({ content_asset: { asset_type: 'typographic_fallback' }, picture_subject: { own: 'the metro line' } }, note)).toBe(false)
    expect(photoNoteFollowed({ content_asset: { asset_type: 'typographic_fallback' }, picture_subject: { own: 'x', target: note, style_picture: false } }, note)).toBe(false)
    expect(photoNoteFollowed({ content_asset: { asset_type: 'real_photo', rendered: false } }, note)).toBe(false)
  })
  it('a slide painted before the deck had an anchor, told the note as its last word, follows it', () => {
    expect(photoNoteFollowed({ content_asset: { asset_type: 'typographic_fallback' }, picture_note: note }, note)).toBe(true)
    expect(photoNoteFollowed({ content_asset: { asset_type: 'typographic_fallback' }, picture_note: 'a train' }, note)).toBe(false)
  })
})

describe('ENG-2447 — a swap reads the runner-up from the selected render only', () => {
  const metadata = { slides: [{ position: 2, photo_desk: { outcome: 'placed', runner_ups: [{ candidate_id: 'c1', image_url: 'https://img.example/1.jpg', source_url: 'https://news.example/1', credit: 'Photo: news.example', score: 0.8 }] } }] }
  it('a runner-up the render kept for that slide becomes a keep_photo; anything else is refused', () => {
    expect(slideRunnerUp(metadata, 2, 'c1')).toEqual({ kind: 'keep_photo', imageUrl: 'https://img.example/1.jpg', sourceUrl: 'https://news.example/1', credit: 'Photo: news.example', swapped: true })
    expect(slideRunnerUp(metadata, 3, 'c1')).toBeNull()
    expect(slideRunnerUp(metadata, 2, 'c2')).toBeNull()
    expect(slideRunnerUp({ slides: [{ position: 2, photo_desk: { runner_ups: [{ candidate_id: 'c1', image_url: 'http://plain.example/x.jpg', source_url: 'https://x' }] } }] }, 2, 'c1')).toBeNull()
    expect(slideRunnerUp(null, 2, 'c1')).toBeNull()
  })
})

describe('ENG-2447 review — the slides already showing a photo', () => {
  it('its main photo, its page, or a further panel', () => {
    const metadata = { slides: [
      { position: 1, content_asset: { asset_type: 'real_photo', source_url: 'https://a.example/p' }, photo_desk: { image_url: 'https://img.example/a.jpg', source_url: 'https://a.example/p' } },
      { position: 3, content_asset: { asset_type: 'real_photo', source_url: 'https://c.example/p' }, photo_desk: { extra_photos: [{ image_url: 'https://img.example/x.jpg', source_url: 'https://x.example/p' }] } },
      { position: 4, content_asset: { asset_type: 'ai_fallback' }, photo_desk: { outcome: 'no_photo_passed' } },
    ] }
    expect(slidesShowingPhoto(metadata, { imageUrl: 'https://img.example/a.jpg', sourceUrl: 'https://other.example/p' })).toEqual([1])
    expect(slidesShowingPhoto(metadata, { imageUrl: 'https://img.example/z.jpg', sourceUrl: 'https://a.example/p' })).toEqual([1])
    expect(slidesShowingPhoto(metadata, { imageUrl: 'https://img.example/x.jpg', sourceUrl: 'https://none.example' })).toEqual([3])
    expect(slidesShowingPhoto(metadata, { imageUrl: 'https://img.example/new.jpg', sourceUrl: 'https://new.example/p' })).toEqual([])
  })
})

describe('ENG-2447 — an ask for a real photo', () => {
  it('is read in the operator\'s words, and never in an edit of the picture that is there', () => {
    for (const ask of [
      'use a real photo of the Sharjah Social Services HQ', 'An authentic photo of Dhoni please', 'archival photograph of the 2011 final',
      'find an actual photo of him', 'a real Sharjah HQ photo', 'put a photo there, not AI', 'not an AI image, a photo of the building', 'Genuine pictures only',
      // Review of #2888 — the forms it missed.
      'use a real-life photo of MS Dhoni on slide 2', 'Replace with a photo of the real Dhoni', 'fotografía real de Dhoni', 'une photo réelle du siège', 'صورة حقيقية للمبنى',
    ]) expect(asksForRealPhoto(ask), ask).toBe(true)
    for (const ask of ['make the photo brighter', 'remove the logo from the image', 'make the original image warmer', 'Dhoni lifting the trophy', 'really nice picture', '', undefined,
      // Review of #2888 — words about the picture already there.
      'the real problem is still the logo', 'his actual face is still blurry', 'make the actual image brighter', 'brighten the real estate image',
      'not a real photo, just paint it', 'make it look like a real photo', 'the picture is not drawn well, fix the hands', 'the actual building still looks fake, redraw it',
    ]) {
      expect(asksForRealPhoto(ask), ask).toBe(false)
    }
  })
})
