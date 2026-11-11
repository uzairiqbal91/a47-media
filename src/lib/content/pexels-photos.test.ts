import { describe, expect, it } from 'vitest'

import { pexelsPhotoCandidate, searchPexelsPhotos } from './pexels-photos'

describe('ENG-2038 — Pexels photos for the photo desk', () => {
  const photo = {
    id: 7,
    width: 4000,
    height: 6000,
    url: 'https://www.pexels.com/photo/island-7/',
    photographer: 'Jana Savić',
    alt: 'Aerial view of an island resort',
    src: { original: 'https://images.pexels.com/photos/7/pexels-photo-7.jpeg' },
  }

  it('a usable photo: sized for a slide, credited to its photographer and Pexels', () => {
    expect(pexelsPhotoCandidate(photo)).toEqual({
      imageUrl: 'https://images.pexels.com/photos/7/pexels-photo-7.jpeg?auto=compress&cs=tinysrgb&w=1600',
      sourceUrl: 'https://www.pexels.com/photo/island-7/',
      sourceName: 'Aerial view of an island resort',
      outlet: 'Jana Savić / Pexels',
      pageText: 'Aerial view of an island resort',
    })
  })

  it('refuses a small photo and an address off Pexels', () => {
    expect(pexelsPhotoCandidate({ ...photo, width: 500, height: 400 })).toBeNull()
    expect(pexelsPhotoCandidate({ ...photo, src: { original: 'https://evil.example/x.jpg' } })).toBeNull()
  })

  it('no key: skipped, never fetched', async () => {
    const result = await searchPexelsPhotos({ queries: ['island resort'], limit: 3, apiKey: ' ' })
    expect(result).toEqual({ status: 'skipped', queries: ['island resort'], photos: [] })
  })
})
