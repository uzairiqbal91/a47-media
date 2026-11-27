import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: vi.fn() }))

import { safeFetch } from '@/lib/net/safe-fetch'
import { searchGoogleImages, serperImageCandidate } from '@/lib/content/serper-images'

const image = (n: number, extra: Record<string, unknown> = {}) => ({
  title: `MS Dhoni batting ${n}`,
  imageUrl: `https://img.example${n}.com/dhoni-${n}.jpg`,
  imageWidth: 1200,
  imageHeight: 800,
  source: `Outlet ${n}`,
  domain: `www.example${n}.com`,
  link: `https://www.example${n}.com/story-${n}`,
  position: n,
  ...extra,
})
const apiResponse = (images: unknown[]) => ({ ok: true, status: 200, json: async () => ({ images }) } as unknown as Response)

describe('ENG-2444 — Google Images (Serper) for the photo desk', () => {
  beforeEach(() => vi.mocked(safeFetch).mockReset())

  it('a result: the page is its source, its site the credit', () => {
    expect(serperImageCandidate(image(1))).toEqual({
      imageUrl: 'https://img.example1.com/dhoni-1.jpg',
      sourceUrl: 'https://www.example1.com/story-1',
      sourceName: 'MS Dhoni batting 1',
      outlet: 'Outlet 1',
      pageText: 'MS Dhoni batting 1',
    })
    expect(serperImageCandidate(image(1, { source: '' }))?.outlet).toBe('example1.com')
  })

  it('leaves out social posts, their CDNs, tiny photos and non-https addresses', () => {
    for (const blocked of [
      { link: 'https://www.instagram.com/p/abc/' },
      { imageUrl: 'https://scontent.cdninstagram.com/v/x.jpg' },
      { link: 'https://m.facebook.com/story.php' },
      { imageUrl: 'https://scontent-lhr8-1.xx.fbcdn.net/x.jpg' },
      { imageUrl: 'https://lookaside.fbsbx.com/lookaside/crawler/media/?x' },
      { link: 'https://www.tiktok.com/@a/video/1' },
      { link: 'https://www.threads.net/@a/post/1' },
      { link: 'https://x.com/a/status/1' },
      { link: 'https://twitter.com/a/status/1' },
      { imageUrl: 'https://pbs.twimg.com/media/x.jpg' },
      { link: 'https://www.pinterest.co.uk/pin/1/' },
      { imageUrl: 'https://i.pinimg.com/736x/x.jpg' },
      { imageWidth: 600, imageHeight: 399 },
      { imageUrl: 'http://img.example.com/x.jpg' },
    ]) expect(serperImageCandidate(image(1, blocked))).toBeNull()
    // An unknown size is measured by the desk, not refused here; a news site with "x" in it is not X.
    expect(serperImageCandidate(image(1, { imageWidth: null, imageHeight: null }))).not.toBeNull()
    expect(serperImageCandidate(image(1, { link: 'https://www.dex.com/a' }))).not.toBeNull()
  })

  it('posts each query with the key, takes the queries\' results in turn, one per image and page, up to the limit', async () => {
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(apiResponse([image(1), image(2), image(3, { link: 'https://www.example1.com/story-1' })]))
      .mockResolvedValueOnce(apiResponse([image(1), image(4), image(5)]))
    const result = await searchGoogleImages({ queries: ['MS Dhoni batting', 'Dhoni India 2004'], limit: 3, apiKey: 'k' })
    const [url, init] = vi.mocked(safeFetch).mock.calls[0]
    expect(url).toBe('https://google.serper.dev/images')
    expect(init?.method).toBe('POST')
    expect((init?.headers as Record<string, string>)['X-API-KEY']).toBe('k')
    expect(JSON.parse(String(init?.body))).toEqual({ q: 'MS Dhoni batting', num: 10 })
    expect(result.status).toBe('completed')
    expect(result.photos.map((photo) => photo.imageUrl)).toEqual([1, 2, 4].map((n) => `https://img.example${n}.com/dhoni-${n}.jpg`))
    expect(result.sizes?.['https://img.example4.com/dhoni-4.jpg']).toEqual({ width: 1200, height: 800 })
  })

  it('no key: skipped, never fetched', async () => {
    const previous = process.env.SERPER_API_KEY
    delete process.env.SERPER_API_KEY
    try {
      expect(await searchGoogleImages({ queries: ['MS Dhoni batting'], limit: 3 })).toEqual({ status: 'skipped', queries: ['MS Dhoni batting'], photos: [] })
      expect(await searchGoogleImages({ queries: ['MS Dhoni batting'], limit: 3, apiKey: ' ' })).toMatchObject({ status: 'skipped' })
    } finally {
      if (previous !== undefined) process.env.SERPER_API_KEY = previous
    }
    expect(vi.mocked(safeFetch)).not.toHaveBeenCalled()
  })

  it('one failing query keeps the others\' photos', async () => {
    vi.mocked(safeFetch)
      .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) } as unknown as Response)
      .mockResolvedValueOnce(apiResponse([image(7)]))
    const some = await searchGoogleImages({ queries: ['GTA VI gameplay', 'Worldwide FM radio'], limit: 3, apiKey: 'k' })
    expect(some.status).toBe('completed')
    expect(some.photos.map((photo) => photo.sourceUrl)).toEqual(['https://www.example7.com/story-7'])
    expect(some.searches).toEqual([
      { query: 'GTA VI gameplay', photos: 0, error: 'serper images 500' },
      { query: 'Worldwide FM radio', photos: 1 },
    ])
  })

  it('every query failing is a failed search, with the reason', async () => {
    vi.mocked(safeFetch).mockRejectedValueOnce(new Error('fetch failed')).mockRejectedValueOnce(new Error('fetch failed'))
    const none = await searchGoogleImages({ queries: ['GTA VI gameplay', 'Worldwide FM radio'], limit: 3, apiKey: 'k' })
    expect(none).toMatchObject({ status: 'failed', photos: [], error: 'fetch failed' })
  })
})
