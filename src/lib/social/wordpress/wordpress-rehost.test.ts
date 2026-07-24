import { describe, it, expect, vi, beforeEach } from 'vitest'

// safeFetch downloads the off-site image bytes; mock it so no network is touched.
vi.mock('@/lib/net/safe-fetch', () => ({
  safeFetch: vi.fn(),
  assertUrlSafeToFetch: vi.fn(async () => {}),
}))

import { safeFetch } from '@/lib/net/safe-fetch'
import { rehostInBodyImages } from './wordpress-client'
import type { WordPressFeaturedImage } from './wordpress-client'

const mockedFetch = vi.mocked(safeFetch)

/** A fake image response for a given URL. */
function imageResponse(bytes = new Uint8Array([1, 2, 3, 4])) {
  return {
    ok: true,
    headers: { get: (h: string) => (h.toLowerCase() === 'content-type' ? 'image/png' : null) },
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  } as unknown as Response
}

beforeEach(() => mockedFetch.mockReset())

describe('rehostInBodyImages', () => {
  const DOMAIN = 'example.com'

  it('downloads each off-site body image and rewrites its src to the returned WP URL', async () => {
    mockedFetch.mockResolvedValue(imageResponse())
    const uploaded: WordPressFeaturedImage[] = []
    const html =
      '<p>Intro</p>' +
      '<figure><img src="https://cdn.supa.co/hero-images/run/body-1.png" alt="Story image" /></figure>' +
      '<p>Middle</p>' +
      '<figure><img src="https://cdn.supa.co/hero-images/run/body-2.png" alt="Story image" /></figure>'

    const out = await rehostInBodyImages(html, DOMAIN, async (img) => {
      uploaded.push(img)
      return `https://example.com/wp-content/uploads/${img.filename}`
    })

    // Both CDN URLs are gone, replaced by the WP-hosted URLs.
    expect(out).not.toContain('cdn.supa.co')
    expect(out).toContain('https://example.com/wp-content/uploads/body-1.png')
    expect(out).toContain('https://example.com/wp-content/uploads/body-2.png')
    // Two distinct images downloaded + uploaded, filenames derived from the URL tail.
    expect(uploaded.map((i) => i.filename).sort()).toEqual(['body-1.png', 'body-2.png'])
    expect(mockedFetch).toHaveBeenCalledTimes(2)
  })

  it('leaves an image on the WP host untouched (no re-upload of the featured image)', async () => {
    const html = '<figure class="a47-featured-image"><img src="https://example.com/wp-content/uploads/hero.jpg" /></figure>'
    const upload = vi.fn(async () => 'https://example.com/x.jpg')
    const out = await rehostInBodyImages(html, DOMAIN, upload)
    expect(out).toBe(html)
    expect(upload).not.toHaveBeenCalled()
    expect(mockedFetch).not.toHaveBeenCalled()
  })

  it('keeps the original URL when the download fails (non-fatal)', async () => {
    mockedFetch.mockResolvedValue({ ok: false, headers: { get: () => null } } as unknown as Response)
    const upload = vi.fn(async () => 'https://example.com/should-not-be-used.png')
    const html = '<img src="https://cdn.supa.co/run/body-1.png" />'
    const out = await rehostInBodyImages(html, DOMAIN, upload)
    expect(out).toContain('https://cdn.supa.co/run/body-1.png')
    expect(upload).not.toHaveBeenCalled()
  })

  it('keeps the original URL when the upload fails (non-fatal)', async () => {
    mockedFetch.mockResolvedValue(imageResponse())
    const html = '<img src="https://cdn.supa.co/run/body-1.png" />'
    const out = await rehostInBodyImages(html, DOMAIN, async () => {
      throw new Error('media write blocked')
    })
    expect(out).toContain('https://cdn.supa.co/run/body-1.png')
  })

  it('rewrites every occurrence of a repeated image URL', async () => {
    mockedFetch.mockResolvedValue(imageResponse())
    const html =
      '<img src="https://cdn.supa.co/run/body-1.png" /> ... <img src="https://cdn.supa.co/run/body-1.png" />'
    const out = await rehostInBodyImages(html, DOMAIN, async () => 'https://example.com/up/body-1.png')
    expect(out).not.toContain('cdn.supa.co')
    expect(out.match(/example\.com\/up\/body-1\.png/g)).toHaveLength(2)
    // Deduped: one distinct URL → one download.
    expect(mockedFetch).toHaveBeenCalledTimes(1)
  })
})
