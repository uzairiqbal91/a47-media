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
  parsePageText,
  extractSourcePhoto,
  extractSourceImageUrl,
  resolveSourceImageUrl,
  resolveSourceImageUrls,
  citedSourceOutlet,
  primarySourcePhotoRow,
  looksLikeLogoUrl,
  storyThumbnails,
  parseNamedPersonImage,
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

  it('ENG-891 — decodes an HTML-escaped query string (Gulf News writes &amp;), so the photo downloads', () => {
    const html = `<meta property="og:image" content="https://media.assettype.com/gulfnews%2Fx.jpg?w=1200&amp;ar=40%3A21&#38;auto=format">`
    expect(parseOgImage(html, 'https://gulfnews.com/a')).toBe('https://media.assettype.com/gulfnews%2Fx.jpg?w=1200&ar=40%3A21&auto=format')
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

describe('ENG-891 — the page\'s own words about its photo', () => {
  it('an out-of-range numeric entity is left as written, never thrown (review, 1 Oct)', () => {
    const html = `<head><meta property="og:image:alt" content="Crowds &#99999999; at &#xD800; the &#8216;opening&#8217;"></head>`
    expect(parsePageText(html)).toBe('Crowds &#99999999; at &#xD800; the \u2018opening\u2019')
  })

  it('reads a value to its own closing quote: a possessive does not cut it short (review, 1 Oct)', () => {
    const html = `<head><title>UAE's President Sheikh Mohamed opens the Blue Line | The National</title>
      <meta property="og:image:alt" content="UAE's President Sheikh Mohamed bin Zayed at the opening">
      <meta property='og:description' content='Sheikh Mohamed &#8216;proud&#8217; of the line &amp; its riders'>
      <meta property="og:title" content="UAE">
    </head>`
    // og:title is one word: the page's <title> says more, and is used.
    expect(parsePageText(html)).toBe("UAE's President Sheikh Mohamed bin Zayed at the opening — UAE's President Sheikh Mohamed opens the Blue Line | The National — Sheikh Mohamed \u2018proud\u2019 of the line & its riders")
    expect(parsePageText(`<meta content="Mohamed's visit" property="og:image:alt">`)).toBe("Mohamed's visit")
  })

  it('reads the image alt text, the title and the description from the head', () => {
    const html = `<head><title>Ignored when og:title exists</title>
      <meta property="og:title" content="Sheikh Mohammed opens the Blue Line">
      <meta content="Sheikh Mohammed bin Rashid at Al Jadaf station on Tuesday" property="og:image:alt">
      <meta name="description" content="The 30 km line links Mirdif &amp; Al Warqa.">
    </head>`
    expect(parsePageText(html)).toBe('Sheikh Mohammed bin Rashid at Al Jadaf station on Tuesday — Sheikh Mohammed opens the Blue Line — The 30 km line links Mirdif & Al Warqa.')
    expect(parsePageText('<head><title>Only a title</title></head>')).toBe('Only a title')
    expect(parsePageText('<head></head>')).toBe('')
  })

  it('extractSourcePhoto returns the page text beside the photo', async () => {
    mockedFetch.mockResolvedValueOnce(htmlResponse(`<head><meta property="og:image" content="https://cdn/x.jpg"><meta property="og:image:alt" content="The minister at the podium"></head>`))
    expect(await extractSourcePhoto('https://news.com/a')).toEqual({ imageUrl: 'https://cdn/x.jpg', pageText: 'The minister at the podium' })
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
      { imageUrl: 'https://cdn/one.jpg', sourceUrl: 'https://one.com', sourceName: 'One', outlet: 'One' },
      { imageUrl: 'https://cdn/two.jpg', sourceUrl: 'https://two.com', sourceName: 'Two', outlet: 'Two' },
      { imageUrl: 'https://cdn/three.jpg', sourceUrl: 'https://three.com', sourceName: 'Three', outlet: 'Three' },
    ])
  })

  it('ENG-2401 — a source with no publisher name is credited to its site, never its headline', async () => {
    mockedFetch.mockResolvedValueOnce(htmlResponse('<meta property="og:image" content="https://cdn/kanye.jpg">'))
    const headline = 'Kanye West’s January 2 Abu Dhabi Concert: Plans for a 360-Degree Stadium Show'
    const [row] = await resolveSourceImageUrls([{ url: 'https://www.thenationalnews.com/arts-culture/kanye', title: headline }], 1)
    // The headline still reaches the matcher as the page's name; the credit's outlet is the site.
    expect(row).toEqual({ imageUrl: 'https://cdn/kanye.jpg', sourceUrl: 'https://www.thenationalnews.com/arts-culture/kanye', sourceName: headline, outlet: 'thenationalnews.com' })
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

describe('ENG-2401 — citedSourceOutlet', () => {
  const headline = 'Rory McIlroy dedicates eighth Race to Dubai title to his father'
  it('names the publisher when the source has one', () => {
    expect(citedSourceOutlet({ url: 'https://www.skysports.com/golf/news/1', title: headline, source_name: 'Sky Sports' })).toBe('Sky Sports')
  })
  it('falls back to the site, never the headline', () => {
    expect(citedSourceOutlet({ url: 'https://www.skysports.com/golf/news/1', title: headline })).toBe('skysports.com')
    // A publisher name that is only the headline again is no publisher name.
    expect(citedSourceOutlet({ url: 'https://www.skysports.com/golf/news/1', title: headline, source_name: ` ${headline} ` })).toBe('skysports.com')
    expect(citedSourceOutlet({ url: 'not a url', title: headline })).toBeUndefined()
  })
  it('a near copy of the headline is no publisher name either: with the outlet tacked on, or cut short', () => {
    const url = 'https://gulfnews.com/sport/golf/1'
    expect(citedSourceOutlet({ url, title: headline, source_name: `${headline} - Gulf News` })).toBe('gulfnews.com')
    expect(citedSourceOutlet({ url, title: headline, source_name: `Gulf News: ${headline.toUpperCase()}` })).toBe('gulfnews.com')
    expect(citedSourceOutlet({ url, title: headline, source_name: 'Rory McIlroy dedicates eighth Race…' })).toBe('gulfnews.com')
    expect(citedSourceOutlet({ url, title: headline, source_name: 'Rory McIlroy dedicates eighth Race...' })).toBe('gulfnews.com')
    // A real name stays, and so does a headline that is cut short on the source itself.
    expect(citedSourceOutlet({ url, title: headline, source_name: 'Gulf News' })).toBe('Gulf News')
    expect(citedSourceOutlet({ url, title: `${headline.slice(0, 20)}…`, source_name: 'Gulf News' })).toBe('Gulf News')
  })
})

describe('ENG-2385 — primarySourcePhotoRow, the story\'s own scraped photo as a candidate', () => {
  const source = { url: 'https://gulfnews.com/entertainment/rupa-1.500758707', title: 'Rupa Biswas Sen\'s 44-year-old Bengali disco hit finds global fame in GTA 6', source_name: 'gulfnews.com' }
  const imageUrl = 'https://media.assettype.com/gulfnews/Rupa-Biswas-Retro-Collage.png'

  it('carries the words read off its page when that page\'s photo was resolved (production 05ae4797 had none)', () => {
    const row = primarySourcePhotoRow(imageUrl, source, [
      { sourceUrl: 'https://other.example/a', pageText: 'Someone else entirely' },
      { sourceUrl: source.url, pageText: 'She once scolded her son for playing GTA. Now Rupa Biswas Sen\'s song features in GTA 6' },
    ])
    expect(row).toEqual({ imageUrl, sourceUrl: source.url, sourceName: 'gulfnews.com', outlet: 'gulfnews.com', pageText: 'She once scolded her son for playing GTA. Now Rupa Biswas Sen\'s song features in GTA 6' })
  })

  it('else the article\'s title; with no source at all, no words', () => {
    expect(primarySourcePhotoRow(imageUrl, source, []).pageText).toBe(source.title)
    expect(primarySourcePhotoRow(imageUrl, undefined)).toEqual({ imageUrl, sourceUrl: imageUrl, sourceName: undefined, outlet: 'media.assettype.com' })
  })

  it('ENG-2478 — is the article photo only with words read off the page that shows this very photo', () => {
    const words = 'Rupa Biswas Sen\'s song features in GTA 6'
    expect(primarySourcePhotoRow(imageUrl, source, [{ sourceUrl: source.url, imageUrl, pageText: words }]).storyPhoto).toBe(true)
    expect(primarySourcePhotoRow(imageUrl, source, [{ sourceUrl: source.url, imageUrl: 'https://media.assettype.com/other.jpg', pageText: words }]).storyPhoto).toBeUndefined()
    expect(primarySourcePhotoRow(imageUrl, source, []).storyPhoto).toBeUndefined()
  })
})

describe('ENG-1486 — storyThumbnails, the morning card\'s story pictures', () => {
  it('maps each page to its https share picture, once per page', async () => {
    mockedFetch.mockResolvedValue(htmlResponse(`<head><meta property="og:image" content="https://cdn.news/pic.jpg"></head>`))
    const pictures = await storyThumbnails(['https://news.com/a', 'https://news.com/a', 'ftp://news.com/b'])
    expect(pictures).toEqual({ 'https://news.com/a': 'https://cdn.news/pic.jpg' })
    expect(mockedFetch).toHaveBeenCalledTimes(1)
  })

  it('counts an http:// picture as none (the card would block it as mixed content)', async () => {
    mockedFetch.mockResolvedValueOnce(htmlResponse(`<head><meta property="og:image" content="http://cdn.news/pic.jpg"></head>`))
    expect(await storyThumbnails(['https://news.com/a'])).toEqual({ 'https://news.com/a': null })
  })

  it('never downloads the picture: it is shown as a link preview, not put in a post', async () => {
    mockedFetch.mockResolvedValueOnce(htmlResponse(`<head><meta property="og:image" content="https://cdn.news/pic.jpg"></head>`))
    await storyThumbnails(['https://news.com/a'])
    expect(mockedUsable).not.toHaveBeenCalled()
  })

  it('gives up on a slow page at the budget instead of holding the card', async () => {
    mockedFetch.mockImplementationOnce(() => new Promise(() => {}))
    const started = Date.now()
    expect(await storyThumbnails(['https://slow.com/a'], 50)).toEqual({ 'https://slow.com/a': null })
    expect(Date.now() - started).toBeLessThan(1_000)
  })
})

describe('ENG-2245 — a named person\'s portrait on a page with no share photo', () => {
  // The RTA's own page for him (23 Nov): no og:image; the portrait is an <img> named in its alt text.
  const rta = `<html><head><title>HE Mattar Al Tayer</title></head><body>
    <img src="/logo.png" alt="RTA logo">
    <img src="/icons/share.svg" alt="Mattar Al Tayer share">
    <img class="profile-img" src="/wps/wcm/connect/rta/8124/Mattar.jpg?MOD=AJPERES&amp;CACHEID=X" alt='HE Mattar Al Tayer' title='HE Mattar Al Tayer'>
  </body></html>`
  const base = 'https://rta.ae/wps/portal/rta/ae/home/about-rta/details/he-mattar-al-tayer'

  it('takes the first picture whose alt, title or file name carries every word of the name; never a logo or an SVG', () => {
    expect(parseNamedPersonImage(rta, base, ['Mattar Al Tayer'])).toBe('https://rta.ae/wps/wcm/connect/rta/8124/Mattar.jpg?MOD=AJPERES&CACHEID=X')
    // The file name alone can name them.
    expect(parseNamedPersonImage('<img src="/media/colette-kress-portrait.jpg">', 'https://nvidia.example/', ['Colette Kress'])).toBe('https://nvidia.example/media/colette-kress-portrait.jpg')
  })

  it('never a picture that carries only part of the name, or someone else\'s', () => {
    expect(parseNamedPersonImage('<img src="/a.jpg" alt="Saeed Mohammed Al Tayer">', base, ['Mattar Al Tayer'])).toBeNull()
    expect(parseNamedPersonImage(rta, base, ['Jensen Huang'])).toBeNull()
    expect(parseNamedPersonImage(rta, base, [])).toBeNull()
  })

  it('extractSourcePhoto reads into the body for it, only when asked for people; a share photo still wins', async () => {
    mockedFetch.mockResolvedValueOnce(htmlResponse(rta, { url: base }))
    expect(await extractSourcePhoto(base, { people: ['Mattar Al Tayer'] })).toMatchObject({ imageUrl: 'https://rta.ae/wps/wcm/connect/rta/8124/Mattar.jpg?MOD=AJPERES&CACHEID=X' })
    mockedFetch.mockResolvedValueOnce(htmlResponse(rta, { url: base }))
    expect(await extractSourcePhoto(base)).toBeNull()
    mockedFetch.mockResolvedValueOnce(htmlResponse(`<html><head><meta property="og:image" content="https://rta.ae/share.jpg"></head><body>${rta}</body></html>`))
    expect(await extractSourcePhoto(base, { people: ['Mattar Al Tayer'] })).toMatchObject({ imageUrl: 'https://rta.ae/share.jpg' })
  })
})
