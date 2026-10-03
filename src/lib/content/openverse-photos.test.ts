import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: vi.fn() }))

import { safeFetch } from '@/lib/net/safe-fetch'
import { openverseLicenceName, openversePhotoCandidate, searchOpenversePhotos } from '@/lib/content/openverse-photos'
import { isShareAlikePhoto } from '@/lib/content/carousel-photo-window-render'
import { webPhotoCreditLines } from '@/lib/content/photo-credits'
import { webPhotoCreditLine } from '@/lib/content/render-html-carousel'

/** An Openverse result as the API returned it for "Dubai Metro" (2 Oct). */
const metro = {
  title: 'Dubai Metro, Sheikh Zayed Road, Dubai',
  url: 'https://live.staticflickr.com/5448/8973069052_7029122007_b.jpg',
  foreign_landing_url: 'https://www.flickr.com/photos/ex/8973069052',
  creator: 'Jason Mrachina',
  license: 'by',
  license_version: '2.0',
  source: 'flickr',
  filetype: 'jpg',
  width: 1024,
  height: 707,
  mature: false,
  tags: [{ name: 'dubai' }, { name: 'metro' }],
  unstable__sensitivity: [],
}

const apiResponse = (results: unknown[]) => ({ ok: true, status: 200, json: async () => ({ results }) } as unknown as Response)

describe('ENG-982 — Openverse photos for the photo desk', () => {
  beforeEach(() => vi.mocked(safeFetch).mockReset())

  it('keeps a free-licence photo, credited to its author, its library, Openverse and the licence with its version', () => {
    expect(openversePhotoCandidate(metro)).toEqual({
      imageUrl: metro.url,
      sourceUrl: metro.foreign_landing_url,
      sourceName: metro.title,
      outlet: 'Jason Mrachina / Flickr via Openverse, CC BY 2.0',
      pageText: 'Dubai Metro, Sheikh Zayed Road, Dubai — dubai, metro',
    })
  })

  it('keeps only CC BY, CC BY-SA, CC0 and the Public Domain Mark; every NonCommercial or NoDerivatives code is refused', () => {
    for (const [code, name] of [['by', 'CC BY 2.0'], ['by-sa', 'CC BY-SA 2.0'], ['cc0', 'CC0 2.0'], ['pdm', 'Public Domain Mark']]) {
      expect(openverseLicenceName(code, '2.0')).toBe(name)
      expect(openversePhotoCandidate({ ...metro, license: code }), code).not.toBeNull()
    }
    for (const refused of ['by-nc', 'by-nc-sa', 'by-nd', 'by-nc-nd', 'sampling+', 'nc-sampling+', '', null]) {
      expect(openverseLicenceName(refused, '2.0'), String(refused)).toBeNull()
      expect(openversePhotoCandidate({ ...metro, license: refused }), String(refused)).toBeNull()
    }
  })

  it('a ShareAlike photo says so in its credit, which is what keeps it from ever being redrawn', () => {
    const credit = openversePhotoCandidate({ ...metro, license: 'by-sa' })!.outlet!
    expect(isShareAlikePhoto({ asset: { credit } } as Parameters<typeof isShareAlikePhoto>[0])).toBe(true)
    expect(isShareAlikePhoto({ asset: { credit: openversePhotoCandidate(metro)!.outlet } } as Parameters<typeof isShareAlikePhoto>[0])).toBe(false)
  })

  it('never cuts the licence out of the credit: a long author name is shortened instead', () => {
    const credit = openversePhotoCandidate({ ...metro, license: 'by-sa', creator: 'A Very Long Photographer Name From The Flickr Stream Of A Transport Enthusiast Society Of Dubai' })!.outlet!
    expect(credit.endsWith(' / Flickr via Openverse, CC BY-SA 2.0')).toBe(true)
    expect(credit).toContain('…')
  })

  it('the published caption keeps the licence of a long credit (review, round 1: the caption cuts outlets at 80)', () => {
    for (const [creator, source] of [
      ['A Photographer With A Name Of Exactly Fifty Characters', 'flickr'],
      ['x'.repeat(200), 'flickr'],
      // An unmapped, long source code (review, round 2).
      ['x'.repeat(200), 'smithsonian_national_museum_of_american_history'],
    ]) {
      const candidate = openversePhotoCandidate({ ...metro, license: 'by-sa', creator, source })!
      const carouselCopy = { render_metadata: { qa_snapshot: { slides: [{
        position: 1,
        content_asset: { reason_code: 'web_search_relevant_image', credit: webPhotoCreditLine(candidate), source_url: candidate.sourceUrl },
      }] } } }
      const [line] = webPhotoCreditLines(carouselCopy)
      expect(line, source).toMatch(/ via Openverse, CC BY-SA 2\.0$/)
    }
  })

  it('drops mature or sensitive results, small files, non-photo file types and non-https addresses', () => {
    expect(openversePhotoCandidate({ ...metro, mature: true })).toBeNull()
    expect(openversePhotoCandidate({ ...metro, unstable__sensitivity: ['sensitive_text'] })).toBeNull()
    expect(openversePhotoCandidate({ ...metro, width: 500, height: 333 })).toBeNull()
    expect(openversePhotoCandidate({ ...metro, filetype: 'gif' })).toBeNull()
    expect(openversePhotoCandidate({ ...metro, url: 'http://live.staticflickr.com/x_b.jpg' })).toBeNull()
    // An unknown size is measured by the desk, not refused here.
    expect(openversePhotoCandidate({ ...metro, width: null, height: null })).not.toBeNull()
  })

  it('asks for the free licences only, without Wikimedia (searched on its own API), and one photo per photographer', async () => {
    vi.mocked(safeFetch).mockResolvedValueOnce(apiResponse([
      metro,
      { ...metro, url: 'https://live.staticflickr.com/1/burst_b.jpg', foreign_landing_url: 'https://www.flickr.com/photos/ex/2' },
      { ...metro, creator: 'Someone Else', url: 'https://live.staticflickr.com/2/other_b.jpg', foreign_landing_url: 'https://www.flickr.com/photos/se/3' },
      { ...metro, license: 'by-nc', creator: 'NC', url: 'https://live.staticflickr.com/3/nc_b.jpg', foreign_landing_url: 'https://www.flickr.com/photos/nc/4' },
    ]))
    const result = await searchOpenversePhotos({ queries: ['Dubai Metro'], limit: 4 })
    const url = new URL(vi.mocked(safeFetch).mock.calls[0][0])
    expect(url.hostname).toBe('api.openverse.org')
    expect(url.searchParams.get('license')).toBe('by,by-sa,cc0,pdm')
    expect(url.searchParams.get('excluded_source')).toBe('wikimedia')
    expect(url.searchParams.get('mature')).toBe('false')
    expect((vi.mocked(safeFetch).mock.calls[0][1]?.headers as Record<string, string>)['User-Agent']).toMatch(/A47/)
    expect(result.status).toBe('completed')
    expect(result.photos.map((photo) => photo.sourceUrl)).toEqual(['https://www.flickr.com/photos/ex/8973069052', 'https://www.flickr.com/photos/se/3'])
  })

  it('takes the queries\' photos in turn, and stops asking after a rate-limit refusal (fails open)', async () => {
    const photo = (creator: string, n: number) => ({ ...metro, creator, url: `https://live.staticflickr.com/${n}_b.jpg`, foreign_landing_url: `https://www.flickr.com/photos/${creator}/${n}` })
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(apiResponse([photo('a', 1), photo('b', 2)]))
      .mockResolvedValueOnce(apiResponse([photo('c', 3)]))
    const result = await searchOpenversePhotos({ queries: ['semiconductor wafer', 'robot arm'], limit: 3 })
    expect(result.photos.map((entry) => entry.imageUrl)).toEqual([1, 3, 2].map((n) => `https://live.staticflickr.com/${n}_b.jpg`))

    vi.mocked(safeFetch).mockReset()
    vi.mocked(safeFetch).mockResolvedValueOnce({ ok: false, status: 429, json: async () => ({}) } as unknown as Response)
    const limited = await searchOpenversePhotos({ queries: ['a b', 'c d', 'e f'], limit: 3 })
    expect(vi.mocked(safeFetch)).toHaveBeenCalledTimes(1)
    expect(limited).toMatchObject({ status: 'failed', photos: [], error: 'openverse search 429' })
  })

  it('is skipped with no usable query or no room', async () => {
    expect(await searchOpenversePhotos({ queries: [' ', 'ab'], limit: 3 })).toMatchObject({ status: 'skipped', photos: [] })
    expect(await searchOpenversePhotos({ queries: ['Dubai'], limit: 0 })).toMatchObject({ status: 'skipped', photos: [] })
    expect(vi.mocked(safeFetch)).not.toHaveBeenCalled()
  })
})
