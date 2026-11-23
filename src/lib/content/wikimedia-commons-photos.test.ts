import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: vi.fn() }))

import { safeFetch } from '@/lib/net/safe-fetch'
import { commonsPhotoCandidate, isFreeLicence, searchWikimediaCommonsPhotos, wikipediaPersonPhoto } from '@/lib/content/wikimedia-commons-photos'

/** A Commons `imageinfo` row, as the API returns it for the Blue Line photo the feasibility run used. */
const blueLine = {
  url: 'https://upload.wikimedia.org/wikipedia/commons/4/47/Dubai_Blue_Line.jpg',
  thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/47/Dubai_Blue_Line.jpg/1600px-Dubai_Blue_Line.jpg',
  width: 5791,
  height: 3853,
  mime: 'image/jpeg',
  descriptionurl: 'https://commons.wikimedia.org/wiki/File:Dubai_Blue_Line.jpg',
  extmetadata: {
    ObjectName: { value: 'Dubai Blue Line stel 5112 to Creek' },
    ImageDescription: { value: '<p>A Dubai Metro <b>Blue Line</b> train near Creek station</p>' },
    Artist: { value: '<a href="//www.flickr.com/people/x">Rob Dammers</a>' },
    LicenseShortName: { value: 'CC BY 2.0' },
  },
}

function apiResponse(pages: Record<string, unknown>) {
  return { ok: true, status: 200, json: async () => ({ query: { pages } }) } as unknown as Response
}

describe('ENG-891 — Wikimedia Commons photos for the photo desk', () => {
  beforeEach(() => vi.mocked(safeFetch).mockReset())

  it('keeps a free-licence photo, credited to its author, Commons and the licence, with its description as page text', () => {
    expect(commonsPhotoCandidate('File:Dubai_Blue_Line.jpg', blueLine)).toEqual({
      imageUrl: blueLine.thumburl,
      sourceUrl: blueLine.descriptionurl,
      sourceName: 'Dubai Blue Line stel 5112 to Creek',
      outlet: 'Rob Dammers / Wikimedia Commons, CC BY 2.0',
      pageText: 'Dubai Blue Line stel 5112 to Creek — A Dubai Metro Blue Line train near Creek station',
    })
  })

  it('keeps only CC0, public domain, CC BY and CC BY-SA; refuses NonCommercial and NoDerivatives in every spelling (review, 1 Oct)', () => {
    const licensed = (licence: string) => ({ ...blueLine, extmetadata: { ...blueLine.extmetadata, LicenseShortName: { value: licence } } })
    for (const ok of ['CC0', 'CC0 1.0', 'Public domain', 'PD-US', 'CC BY 2.0', 'CC BY 4.0', 'CC BY-SA 3.0', 'CC BY-SA 4.0', 'CC-BY-SA-4.0', 'CC BY-SA 3.0 de', 'Attribution', 'Attribution-ShareAlike 4.0']) {
      expect(isFreeLicence(ok), ok).toBe(true)
      expect(commonsPhotoCandidate('File:x.jpg', licensed(ok)), ok).not.toBeNull()
    }
    for (const refused of ['CC BY-NC 4.0', 'CC BY-NC-SA 4.0', 'CC BY-NC-ND 3.0', 'CC BY-ND 4.0', 'CC BY-SA-NC 2.0', 'Attribution-NonCommercial', 'Attribution-NoDerivatives 4.0', 'Attribution-NonCommercial-ShareAlike', 'GFDL', 'Fair use', '']) {
      expect(isFreeLicence(refused), refused).toBe(false)
      expect(commonsPhotoCandidate('File:x.jpg', licensed(refused)), refused).toBeNull()
    }
  })

  it('never cuts the licence out of the credit: a long author name is shortened instead', () => {
    const long = { ...blueLine, extmetadata: { ...blueLine.extmetadata, Artist: { value: 'A Very Long Photographer Name From The Flickr Stream Of A Transport Enthusiast Society' }, LicenseShortName: { value: 'CC BY-SA 4.0' } } }
    const credit = commonsPhotoCandidate('File:x.jpg', long)!.outlet!
    expect(credit.endsWith(' / Wikimedia Commons, CC BY-SA 4.0')).toBe(true)
    expect(credit.startsWith('A Very Long')).toBe(true)
    expect(credit).toContain('…')
  })

  it('decodes every entity in the metadata, so an accented name reads as written (review, 1 Oct)', () => {
    const accented = { ...blueLine, extmetadata: { ...blueLine.extmetadata, Artist: { value: 'Jos&#233; Mar&#237;a L&oacute;pez' }, ImageDescription: { value: 'Sheikh Mohammed&rsquo;s visit to Al&#8209;Jadaf' } } }
    const candidate = commonsPhotoCandidate('File:x.jpg', accented)!
    expect(candidate.outlet?.startsWith('José María L')).toBe(true)
    expect(candidate.pageText).toContain("Sheikh Mohammed's visit")
  })

  it('drops non-free licences, small files and non-photos', () => {
    const licensed = (value: string) => ({ ...blueLine, extmetadata: { ...blueLine.extmetadata, LicenseShortName: { value } } })
    expect(commonsPhotoCandidate('File:x.jpg', licensed('Fair use'))).toBeNull()
    expect(commonsPhotoCandidate('File:x.jpg', licensed('CC BY-SA 4.0'))).not.toBeNull()
    expect(commonsPhotoCandidate('File:x.jpg', licensed('Public domain'))).not.toBeNull()
    expect(commonsPhotoCandidate('File:x.jpg', licensed('CC0'))).not.toBeNull()
    expect(commonsPhotoCandidate('File:x.jpg', { ...blueLine, width: 800, height: 500 })).toBeNull()
    expect(commonsPhotoCandidate('File:x.svg', { ...blueLine, mime: 'image/svg+xml' })).toBeNull()
  })

  it('searches the queries one at a time, most specific first, and a failed query leaves the rest', async () => {
    vi.mocked(safeFetch)
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValueOnce(apiResponse({ 1: { title: 'File:Dubai_Blue_Line.jpg', index: 1, imageinfo: [blueLine] } }))
    const result = await searchWikimediaCommonsPhotos({ queries: ['Al Jadaf station', 'Dubai Metro', 'Dubai Metro'], limit: 4 })
    expect(result.status).toBe('completed')
    expect(result.searches).toEqual([
      { query: 'Al Jadaf station', photos: 0, error: 'fetch failed' },
      { query: 'Dubai Metro', photos: 1 },
    ])
    expect(result.photos.map((photo) => photo.sourceUrl)).toEqual([blueLine.descriptionurl])
    const url = new URL(vi.mocked(safeFetch).mock.calls[1][0])
    expect(url.hostname).toBe('commons.wikimedia.org')
    expect(url.searchParams.get('gsrsearch')).toBe('Dubai Metro filetype:bitmap')
    expect((vi.mocked(safeFetch).mock.calls[1][1]?.headers as Record<string, string>)['User-Agent']).toMatch(/A47/)
  })

  it('ENG-982 — takes the queries\' photos in turn, so the first query (one slide\'s subject) never fills every place', async () => {
    const file = (name: string) => ({ ...blueLine, thumburl: `https://upload.wikimedia.org/${name}.jpg`, descriptionurl: `https://commons.wikimedia.org/wiki/File:${name}.jpg` })
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(apiResponse({ 1: { title: 'File:a1.jpg', index: 1, imageinfo: [file('a1')] }, 2: { title: 'File:a2.jpg', index: 2, imageinfo: [file('a2')] }, 3: { title: 'File:a3.jpg', index: 3, imageinfo: [file('a3')] } }))
      .mockResolvedValueOnce(apiResponse({ 1: { title: 'File:b1.jpg', index: 1, imageinfo: [file('b1')] } }))
      .mockResolvedValueOnce(apiResponse({ 1: { title: 'File:c1.jpg', index: 1, imageinfo: [file('c1')] } }))
      .mockResolvedValueOnce(apiResponse({ 1: { title: 'File:d1.jpg', index: 1, imageinfo: [file('d1')] } }))
    const result = await searchWikimediaCommonsPhotos({ queries: ['semiconductor wafer', 'robot arm', 'data centre', 'Dubai'], limit: 5 })
    expect(vi.mocked(safeFetch)).toHaveBeenCalledTimes(4)
    expect(result.photos.map((photo) => photo.sourceUrl.split(':').pop())).toEqual(['a1.jpg', 'b1.jpg', 'c1.jpg', 'd1.jpg', 'a2.jpg'])
  })

  it('is skipped with no query, and fails open when every query fails', async () => {
    expect(await searchWikimediaCommonsPhotos({ queries: [' ', ''], limit: 3 })).toMatchObject({ status: 'skipped', photos: [] })
    vi.mocked(safeFetch).mockRejectedValueOnce(new Error('down'))
    expect(await searchWikimediaCommonsPhotos({ queries: ['Dubai'], limit: 3 })).toMatchObject({ status: 'failed', photos: [], error: 'down' })
  })
})

describe('ENG-2245 — a named person\'s own Wikipedia photo', () => {
  beforeEach(() => vi.mocked(safeFetch).mockReset())
  const kress = { ...blueLine, descriptionurl: 'https://commons.wikimedia.org/wiki/File:Colette_Kress_(1).png', extmetadata: { ...blueLine.extmetadata, ObjectName: { value: 'Colette Kress (1)' }, LicenseShortName: { value: 'CC BY-SA 4.0' } } }

  it('takes the page photo when it is a free-licence Commons file, with the person named in its page text', async () => {
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(apiResponse({ 83502113: { title: 'Colette Kress', pageimage: 'Colette_Kress_(1).png' } }))
      .mockResolvedValueOnce(apiResponse({ '-1': { title: 'File:Colette_Kress_(1).png', imageinfo: [kress] } }))
    const photo = await wikipediaPersonPhoto('Colette Kress')
    expect(photo).toMatchObject({ sourceName: 'Colette Kress', sourceUrl: kress.descriptionurl, outlet: 'Rob Dammers / Wikimedia Commons, CC BY-SA 4.0' })
    expect(photo?.pageText).toMatch(/^Colette Kress \(Wikipedia\)/)
    expect(String(vi.mocked(safeFetch).mock.calls[0][0])).toContain('titles=Colette+Kress')
  })

  it('takes nothing with no page, no photo, a Wikipedia-only (fair use) file, or a non-free licence', async () => {
    vi.mocked(safeFetch).mockResolvedValueOnce(apiResponse({ '-1': { title: 'Mattar Al Tayer', missing: '' } }))
    expect(await wikipediaPersonPhoto('Mattar Al Tayer')).toBeNull()
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(apiResponse({ 1: { title: 'Someone', pageimage: 'Local.jpg' } }))
      .mockResolvedValueOnce(apiResponse({ '-1': { title: 'File:Local.jpg', missing: '' } }))
    expect(await wikipediaPersonPhoto('Someone')).toBeNull()
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(apiResponse({ 1: { title: 'Someone', pageimage: 'Nc.jpg' } }))
      .mockResolvedValueOnce(apiResponse({ 2: { title: 'File:Nc.jpg', imageinfo: [{ ...kress, extmetadata: { ...kress.extmetadata, LicenseShortName: { value: 'CC BY-NC 4.0' } } }] } }))
    expect(await wikipediaPersonPhoto('Someone')).toBeNull()
  })

  it('puts the people\'s photos first in the Commons search, and a failed lookup leaves the rest', async () => {
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(apiResponse({ 1: { title: 'Colette Kress', pageimage: 'Colette_Kress_(1).png' } }))
      .mockResolvedValueOnce(apiResponse({ 2: { title: 'File:Colette_Kress_(1).png', imageinfo: [kress] } }))
      .mockRejectedValueOnce(new Error('wikipedia down'))
      .mockResolvedValueOnce(apiResponse({ 3: { title: 'File:Dubai_Blue_Line.jpg', index: 1, imageinfo: [blueLine] } }))
    const result = await searchWikimediaCommonsPhotos({ queries: ['Dubai Metro'], limit: 4, people: ['Colette Kress', 'Jensen Huang'] })
    expect(result.status).toBe('completed')
    expect(result.photos.map((photo) => photo.sourceUrl)).toEqual([kress.descriptionurl, blueLine.descriptionurl])
    expect(result.searches).toEqual([
      { query: 'wikipedia:Colette Kress', photos: 1 },
      { query: 'wikipedia:Jensen Huang', photos: 0, error: 'wikipedia down' },
      { query: 'Dubai Metro', photos: 1 },
    ])
  })
})
