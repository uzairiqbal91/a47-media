import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'

// safeFetch downloads the off-site image bytes; mock it so no network is touched. Spread the REAL
// module first so constants (MAX_IMAGE_SIZE, …) stay real and this factory cannot drift out of sync
// with the module under test — a missing export throws on access, and because that access happens
// inside a try/catch the only symptom is rehosting silently doing nothing.
vi.mock('@/lib/net/safe-fetch', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/net/safe-fetch')>()),
  safeFetch: vi.fn(),
  assertUrlSafeToFetch: vi.fn(async () => {}),
}))

import sharp from 'sharp'
import { safeFetch } from '@/lib/net/safe-fetch'
import { rehostInBodyImages } from './wordpress-client'
import type { WordPressFeaturedImage } from './wordpress-client'

const mockedFetch = vi.mocked(safeFetch)

// Rehosting is restricted to images WE host, so the tests must run with a configured storage origin.
// `cdn.supa.co` is the fixture host used throughout this file.
const ORIGINAL_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://cdn.supa.co'
})
afterAll(() => {
  if (ORIGINAL_SUPABASE_URL === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
  else process.env.NEXT_PUBLIC_SUPABASE_URL = ORIGINAL_SUPABASE_URL
})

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

  it('NEVER uploads a third-party image into the client media library', async () => {
    // Rehosting copies bytes into the customer's live WordPress under their credentials. Restricting
    // it to our own storage origin stops an arbitrary `![](url)` in the body — an operator edit, or a
    // source-derived string — from turning publish into a fetch-and-store proxy for any URL.
    const upload = vi.fn(async () => 'https://example.com/up/evil.png')
    const html = '<figure><img src="https://evil.example.net/tracker.png" alt="x" /></figure>'
    const out = await rehostInBodyImages(html, DOMAIN, upload)
    expect(out).toBe(html) // left hotlinked, untouched
    expect(upload).not.toHaveBeenCalled()
    expect(mockedFetch).not.toHaveBeenCalled()
  })

  it('does not treat an attacker domain that merely CONTAINS the site domain as on-host', async () => {
    // The old check was `!raw.includes(domain)`. It is now a parsed-hostname comparison, so this URL
    // is judged on its real host — and rejected because it is not our storage origin either.
    const upload = vi.fn(async () => 'https://example.com/up/x.png')
    const html = '<img src="https://example.com.attacker.net/x.png" />'
    const out = await rehostInBodyImages(html, DOMAIN, upload)
    expect(out).toBe(html)
    expect(upload).not.toHaveBeenCalled()
  })

  // The ceiling is 30 MB, NOT the 5 MB generic download cap: in-body images are the same
  // full-resolution 2880x2160 watermarked PNGs as the hero and measure ~10 MB, so a 5 MB bound
  // rejects every real image and silently turns rehosting off. These fixtures must therefore be
  // over 30 MB to exercise the reject path at all.
  const OVER_CEILING = 31 * 1024 * 1024

  it('accepts a realistically-sized (10 MB) in-body image — the ceiling is not the 5 MB cap', async () => {
    // Body images are the same full-resolution 2880x2160 watermarked PNGs as the hero and measure
    // ~10 MB, so a 5 MB bound rejected every real one and silently disabled rehosting. A REAL image
    // body with a 10 MB declared Content-Length exercises the size branch that used to reject.
    const png = await sharp({
      create: { width: 1200, height: 900, channels: 3, background: { r: 10, g: 20, b: 30 } },
    }).png().toBuffer()
    mockedFetch.mockResolvedValue({
      ok: true,
      headers: {
        get: (h: string) => {
          const k = h.toLowerCase()
          if (k === 'content-type') return 'image/png'
          if (k === 'content-length') return String(10 * 1024 * 1024) // over the old 5 MB cap
          return null
        },
      },
      arrayBuffer: async () => png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength),
    } as unknown as Response)
    const upload = vi.fn(async () => 'https://example.com/up/body-1.jpg')
    const out = await rehostInBodyImages('<img src="https://cdn.supa.co/run/body-1.png" />', DOMAIN, upload)
    expect(upload).toHaveBeenCalledTimes(1)
    expect(out).toContain('https://example.com/up/body-1.jpg')
  }, 20_000)

  it('rejects an image over the ceiling instead of buffering it (byte cap)', async () => {
    mockedFetch.mockResolvedValue({
      ok: true,
      headers: {
        get: (h: string) => {
          const k = h.toLowerCase()
          if (k === 'content-type') return 'image/png'
          if (k === 'content-length') return String(OVER_CEILING)
          return null
        },
      },
      arrayBuffer: async () => new ArrayBuffer(OVER_CEILING),
    } as unknown as Response)
    const upload = vi.fn(async () => 'https://example.com/up/big.png')
    const html = '<img src="https://cdn.supa.co/run/body-1.png" />'
    const out = await rehostInBodyImages(html, DOMAIN, upload)
    expect(out).toContain('https://cdn.supa.co/run/body-1.png') // original kept, non-fatal
    expect(upload).not.toHaveBeenCalled()
  })

  it('rejects an oversized body even when Content-Length lies', async () => {
    mockedFetch.mockResolvedValue({
      ok: true,
      headers: { get: (h: string) => (h.toLowerCase() === 'content-type' ? 'image/png' : null) },
      arrayBuffer: async () => new ArrayBuffer(OVER_CEILING),
    } as unknown as Response)
    const upload = vi.fn(async () => 'https://example.com/up/big.png')
    const out = await rehostInBodyImages('<img src="https://cdn.supa.co/run/body-1.png" />', DOMAIN, upload)
    expect(upload).not.toHaveBeenCalled()
    expect(out).toContain('cdn.supa.co')
  })

  it('stops rehosting once the aggregate budget is spent, leaving the rest hotlinked', async () => {
    // Each image can take up to 2 x WORDPRESS_MEDIA_TIMEOUT_MS; seven of them far exceed the publish
    // route's 300s ceiling, and a hard kill mid-loop strands the publish claim row at 'uploading'.
    // Simulate slow images by advancing the clock inside the download.
    const realNow = Date.now
    let clock = realNow()
    vi.spyOn(Date, 'now').mockImplementation(() => clock)
    try {
      mockedFetch.mockImplementation(async () => {
        clock += 70_000 // each image burns 70s of the 120s budget
        return imageResponse()
      })
      const upload = vi.fn(async (img: WordPressFeaturedImage) => `https://example.com/up/${img.filename}`)
      const html = ['body-1', 'body-2', 'body-3', 'body-4']
        .map((n) => `<img src="https://cdn.supa.co/run/${n}.png" />`)
        .join('')

      const out = await rehostInBodyImages(html, DOMAIN, upload)

      // It yields rather than running all four to completion past the budget…
      expect(upload.mock.calls.length).toBeLessThan(4)
      expect(upload.mock.calls.length).toBeGreaterThan(0)
      // …and every image it did not reach keeps its original URL, so the post still publishes.
      expect(out).toContain('cdn.supa.co/run/body-4.png')
    } finally {
      vi.mocked(Date.now).mockRestore()
    }
  })

  it('shrinks each image’s own timeout to the REMAINING budget, not just skipping late starts', async () => {
    // The defect this guards: checking the clock between awaits bounds when work STARTS, not how
    // long it runs, so an image begun just under the deadline could still burn its own full 120s.
    // Assert the per-call bound actually shrinks as the shared budget is consumed.
    const realNow = Date.now
    let clock = realNow()
    vi.spyOn(Date, 'now').mockImplementation(() => clock)
    // Spy on AbortSignal.timeout so the DOWNLOAD's bound is observable too. Asserting only the value
    // handed to the upload callback would leave the download half unproven — the mocked fetch
    // ignores the signal, so nothing else in the test can see it.
    const realTimeout = AbortSignal.timeout.bind(AbortSignal)
    const signalTimeouts: number[] = []
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
      signalTimeouts.push(ms)
      return realTimeout(ms)
    })
    try {
      const uploadTimeouts: number[] = []
      mockedFetch.mockImplementation(async () => {
        clock += 50_000 // each download eats 50s of the 120s budget
        return imageResponse()
      })
      const html = ['body-1', 'body-2', 'body-3']
        .map((n) => `<img src="https://cdn.supa.co/run/${n}.png" />`)
        .join('')

      await rehostInBodyImages(html, DOMAIN, async (img, timeoutMs) => {
        uploadTimeouts.push(timeoutMs)
        return `https://example.com/up/${img.filename}`
      })

      // The upload bound is passed, and it tightens as the budget drains rather than staying 120s.
      expect(uploadTimeouts.length).toBeGreaterThan(0)
      expect(uploadTimeouts[0]).toBeLessThanOrEqual(120_000)
      if (uploadTimeouts.length > 1) {
        expect(uploadTimeouts[1]).toBeLessThan(uploadTimeouts[0])
      }
      // And no upload is ever started below the skip floor — a sub-floor POST only times out.
      expect(uploadTimeouts.every((t) => t >= 10_000)).toBe(true)

      // The DOWNLOAD is bounded too, and by a value that shrinks with the budget — not a constant
      // 120s. Without this the "threads the budget in" claim covers only half the work per image.
      expect(signalTimeouts.length).toBeGreaterThan(0)
      expect(signalTimeouts.every((t) => t <= 120_000)).toBe(true)
      expect(Math.min(...signalTimeouts)).toBeLessThan(120_000)
    } finally {
      vi.mocked(AbortSignal.timeout).mockRestore()
      vi.mocked(Date.now).mockRestore()
    }
  })

  it('downscales a real PNG to a web-sized JPEG before upload', async () => {
    // The 4-byte fixtures elsewhere always fall back (sharp rejects them), so this is the only case
    // that exercises the downscale the WP upload actually depends on.
    const png = await sharp({
      create: { width: 2880, height: 2160, channels: 3, background: { r: 30, g: 90, b: 160 } },
    }).png().toBuffer()
    mockedFetch.mockResolvedValue({
      ok: true,
      headers: { get: (h: string) => (h.toLowerCase() === 'content-type' ? 'image/png' : null) },
      arrayBuffer: async () => png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength),
    } as unknown as Response)

    const uploaded: WordPressFeaturedImage[] = []
    await rehostInBodyImages('<img src="https://cdn.supa.co/run/body-1.png" />', DOMAIN, async (img) => {
      uploaded.push(img)
      return 'https://example.com/up/body-1.jpg'
    })

    expect(uploaded).toHaveLength(1)
    expect(uploaded[0].contentType).toBe('image/jpeg')
    expect(uploaded[0].filename).toBe('body-1.jpg')
    const meta = await sharp(Buffer.from(uploaded[0].bytes)).metadata()
    expect(meta.format).toBe('jpeg')
    expect(meta.width).toBe(1600) // downscaled from 2880
  }, 20_000)

  it('rewrites the src attribute only, never the same URL appearing as article text', async () => {
    mockedFetch.mockResolvedValue(imageResponse())
    const html =
      '<p>We published it at https://cdn.supa.co/run/body-1.png last week.</p>' +
      '<figure><img src="https://cdn.supa.co/run/body-1.png" /></figure>'
    const out = await rehostInBodyImages(html, DOMAIN, async () => 'https://example.com/up/body-1.png')
    // The <img> got rehosted…
    expect(out).toContain('src="https://example.com/up/body-1.png"')
    // …and the sentence the author wrote is untouched.
    expect(out).toContain('at https://cdn.supa.co/run/body-1.png last week')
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
