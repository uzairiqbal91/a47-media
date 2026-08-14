import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mock the SSRF-safe fetcher so the cascade logic is tested without network.
vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: vi.fn() }))
// Mock the download-time photo validator (it pulls in sharp) so the cascade's "is this og:image a
// real photo?" gate can be steered per-URL without touching the network.
vi.mock('@/lib/content/source-photo-validation', () => ({ isUsableSourcePhoto: vi.fn() }))

import { safeFetch } from '@/lib/net/safe-fetch'
import { isUsableSourcePhoto } from '@/lib/content/source-photo-validation'
import {
  parseOgImage,
  extractSourceImageUrl,
  resolveSourceImageUrl,
  resolveSourceImageUrls,
  looksLikeLogoUrl,
} from './source-image'
import type { Source } from './sources'

const mockedFetch = vi.mocked(safeFetch)
const mockedUsable = vi.mocked(isUsableSourcePhoto)

/** A fake HTML Response whose body streams `html`, with the given status/content-type. */
function htmlResponse(html: string, opts: { status?: number; contentType?: string; url?: string } = {}) {
  const bytes = new TextEncoder().encode(html)
  let sent = false
  return {
    ok: (opts.status ?? 200) >= 200 && (opts.status ?? 200) < 300,
    status: opts.status ?? 200,
    url: opts.url ?? 'https://example.com/article',
    headers: { get: (k: string) => (k.toLowerCase() === 'content-type' ? opts.contentType ?? 'text/html' : null) },
    body: {
      getReader: () => ({
        read: async () => (sent ? { done: true, value: undefined } : ((sent = true), { done: false, value: bytes })),
        cancel: async () => {},
      }),
    },
  } as unknown as Response
}

const src = (url: string): Source => ({ url })

beforeEach(() => {
  mockedFetch.mockReset()
  // Default: any og:image that survives the URL denylist downloads to a real photo. Tests that
  // exercise the "share icon / logo bytes → keep walking" path override this per-URL.
  mockedUsable.mockReset()
  mockedUsable.mockResolvedValue(true)
})

describe('parseOgImage', () => {
  it('extracts og:image (property before content)', () => {
    const html = `<head><meta property="og:image" content="https://cdn.site/photo.jpg"></head>`
    expect(parseOgImage(html, 'https://site.com')).toBe('https://cdn.site/photo.jpg')
  })

  it('extracts og:image (content before property)', () => {
    const html = `<meta content="https://cdn.site/p.jpg" property="og:image"/>`
    expect(parseOgImage(html, 'https://site.com')).toBe('https://cdn.site/p.jpg')
  })

  it('falls back to twitter:image when no og:image', () => {
    const html = `<meta name="twitter:image" content="https://cdn.site/tw.png">`
    expect(parseOgImage(html, 'https://site.com')).toBe('https://cdn.site/tw.png')
  })

  it('resolves a relative content URL against the page URL', () => {
    const html = `<meta property="og:image" content="/media/hero.jpg">`
    expect(parseOgImage(html, 'https://news.com/story')).toBe('https://news.com/media/hero.jpg')
  })

  it('returns null when there is no image tag', () => {
    expect(parseOgImage(`<head><title>No image</title></head>`, 'https://site.com')).toBeNull()
  })

  it('rejects a non-http(s) content value', () => {
    const html = `<meta property="og:image" content="data:image/png;base64,AAAA">`
    expect(parseOgImage(html, 'https://site.com')).toBeNull()
  })
})

describe('looksLikeLogoUrl', () => {
  it('flags the ESPNcricinfo site-default logo (-og. token)', () => {
    expect(looksLikeLogoUrl('https://www.espncricinfo.com/static/images/v2/cricinfo-og.png')).toBe(true)
  })

  it('flags obvious placeholder/logo filenames', () => {
    expect(looksLikeLogoUrl('https://site.com/assets/logo.png')).toBe(true)
    expect(looksLikeLogoUrl('https://site.com/img/default-share.jpg')).toBe(true)
    expect(looksLikeLogoUrl('https://site.com/social-default.png')).toBe(true)
  })

  it('does NOT flag a real article photo URL', () => {
    expect(looksLikeLogoUrl('https://cdn.apnews.com/2026/07/england-india-final.jpg')).toBe(false)
  })

  it('returns false for a malformed URL', () => {
    expect(looksLikeLogoUrl('not a url')).toBe(false)
  })
})

describe('extractSourceImageUrl', () => {
  it('skips a source whose og:image is a site-default logo (→ null, cascade continues)', async () => {
    mockedFetch.mockResolvedValueOnce(
      htmlResponse(
        `<meta property="og:image" content="https://espncricinfo.com/static/images/v2/cricinfo-og.png">`,
        { url: 'https://espncricinfo.com/x' },
      ),
    )
    expect(await extractSourceImageUrl('https://espncricinfo.com/x')).toBeNull()
  })


  it('returns null on a 403 (bot-blocked) page', async () => {
    mockedFetch.mockResolvedValueOnce(htmlResponse('', { status: 403 }))
    expect(await extractSourceImageUrl('https://blocked.com/x')).toBeNull()
  })

  it('returns null when the response is not HTML', async () => {
    mockedFetch.mockResolvedValueOnce(htmlResponse('{}', { contentType: 'application/json' }))
    expect(await extractSourceImageUrl('https://api.com/x')).toBeNull()
  })

  it('returns null (not throw) when the fetch itself throws (SSRF/timeout)', async () => {
    mockedFetch.mockRejectedValueOnce(new Error('Internal or private URLs are not allowed'))
    expect(await extractSourceImageUrl('https://evil.com/x')).toBeNull()
  })

  it('extracts the og:image from a good article page', async () => {
    mockedFetch.mockResolvedValueOnce(
      htmlResponse(`<head><meta property="og:image" content="https://cdn/x.jpg"></head>`),
    )
    expect(await extractSourceImageUrl('https://news.com/a')).toBe('https://cdn/x.jpg')
  })
})

describe('resolveSourceImageUrl cascade', () => {
  it('skips failing sources and returns the first that yields a photo', async () => {
    mockedFetch
      .mockResolvedValueOnce(htmlResponse('', { status: 403 })) // source 1 blocked
      .mockResolvedValueOnce(htmlResponse('<head></head>')) // source 2 no tag
      .mockResolvedValueOnce(
        htmlResponse(`<meta property="og:image" content="https://cdn/win.jpg">`),
      ) // source 3 hits

    const result = await resolveSourceImageUrl([
      src('https://one.com'),
      src('https://two.com'),
      src('https://three.com'),
    ])
    expect(result).toBe('https://cdn/win.jpg')
    expect(mockedFetch).toHaveBeenCalledTimes(3)
  })

  it('skips a source whose og:image is not a real photo and walks to the next that is', async () => {
    // Source 1 carries an og:image, but its bytes are a tiny share icon (the World Bank 150×150
    // social-share case) — isUsableSourcePhoto rejects it, so the cascade must keep going.
    // Source 2 carries a genuine photo that passes.
    mockedFetch
      .mockResolvedValueOnce(
        htmlResponse(`<meta property="og:image" content="https://cdn/icon.png">`),
      )
      .mockResolvedValueOnce(
        htmlResponse(`<meta property="og:image" content="https://cdn/real.jpg">`),
      )
    mockedUsable.mockImplementation(async (url: string) => url === 'https://cdn/real.jpg')

    const result = await resolveSourceImageUrl([src('https://one.com'), src('https://two.com')])
    expect(result).toBe('https://cdn/real.jpg')
    expect(mockedFetch).toHaveBeenCalledTimes(2)
    expect(mockedUsable).toHaveBeenCalledWith('https://cdn/icon.png')
    expect(mockedUsable).toHaveBeenCalledWith('https://cdn/real.jpg')
  })

  it('returns null when every og:image fails the photo-bytes check', async () => {
    mockedFetch.mockResolvedValue(
      htmlResponse(`<meta property="og:image" content="https://cdn/icon.png">`),
    )
    mockedUsable.mockResolvedValue(false)
    expect(await resolveSourceImageUrl([src('https://a.com'), src('https://b.com')])).toBeNull()
  })

  it('returns null when no source yields a photo', async () => {
    mockedFetch.mockResolvedValue(htmlResponse('<head></head>'))
    expect(await resolveSourceImageUrl([src('https://a.com'), src('https://b.com')])).toBeNull()
  })

  it('stops early once a source hits (does not fetch later sources)', async () => {
    mockedFetch.mockResolvedValueOnce(
      htmlResponse(`<meta property="og:image" content="https://cdn/first.jpg">`),
    )
    const result = await resolveSourceImageUrl([src('https://a.com'), src('https://b.com')])
    expect(result).toBe('https://cdn/first.jpg')
    expect(mockedFetch).toHaveBeenCalledTimes(1)
  })

  it('returns null for an empty source list', async () => {
    expect(await resolveSourceImageUrl([])).toBeNull()
    expect(mockedFetch).not.toHaveBeenCalled()
  })
})

describe('resolveSourceImageUrls carousel set', () => {
  it('returns ordered, distinct usable images up to the requested slide count', async () => {
    mockedFetch
      .mockResolvedValueOnce(htmlResponse('<meta property="og:image" content="https://cdn/one.jpg">'))
      .mockResolvedValueOnce(htmlResponse('<meta property="og:image" content="https://cdn/two.jpg">'))
      .mockResolvedValueOnce(htmlResponse('<meta property="og:image" content="https://cdn/three.jpg">'))
      .mockResolvedValueOnce(htmlResponse('<meta property="og:image" content="https://cdn/four.jpg">'))

    const result = await resolveSourceImageUrls([
      { url: 'https://one.com', source_name: 'One' },
      { url: 'https://two.com', source_name: 'Two' },
      { url: 'https://three.com', source_name: 'Three' },
      { url: 'https://four.com', source_name: 'Four' },
    ], 3)

    expect(result).toEqual([
      { imageUrl: 'https://cdn/one.jpg', sourceUrl: 'https://one.com', sourceName: 'One' },
      { imageUrl: 'https://cdn/two.jpg', sourceUrl: 'https://two.com', sourceName: 'Two' },
      { imageUrl: 'https://cdn/three.jpg', sourceUrl: 'https://three.com', sourceName: 'Three' },
    ])
  })

  it('drops failed and duplicate photos without changing source order', async () => {
    mockedFetch
      .mockResolvedValueOnce(htmlResponse('<meta property="og:image" content="https://cdn/shared.jpg">'))
      .mockResolvedValueOnce(htmlResponse('', { status: 403 }))
      .mockResolvedValueOnce(htmlResponse('<meta property="og:image" content="https://cdn/shared.jpg">'))
      .mockResolvedValueOnce(htmlResponse('<meta property="og:image" content="https://cdn/last.jpg">'))

    const result = await resolveSourceImageUrls([
      src('https://one.com'),
      src('https://blocked.com'),
      src('https://duplicate.com'),
      src('https://last.com'),
    ], 3)

    expect(result.map((item) => item.imageUrl)).toEqual([
      'https://cdn/shared.jpg',
      'https://cdn/last.jpg',
    ])
  })
})
