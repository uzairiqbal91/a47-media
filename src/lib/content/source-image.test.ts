import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mock the SSRF-safe fetcher so the cascade logic is tested without network.
vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: vi.fn() }))

import { safeFetch } from '@/lib/net/safe-fetch'
import { parseOgImage, extractSourceImageUrl, resolveSourceImageUrl, looksLikeLogoUrl } from './source-image'
import type { Source } from './sources'

const mockedFetch = vi.mocked(safeFetch)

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

beforeEach(() => mockedFetch.mockReset())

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
