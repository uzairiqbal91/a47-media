import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: vi.fn() }))

import { safeFetch } from '@/lib/net/safe-fetch'
import { searchGoogleImages, serperImageCandidate, serperSocialPost } from '@/lib/content/serper-images'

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
    expect(JSON.parse(String(init?.body))).toEqual({ q: 'MS Dhoni batting', num: 10, tbs: 'isz:l' })
    // Three usable large photos each: no any-size search.
    expect(safeFetch).toHaveBeenCalledTimes(2)
    expect(result.status).toBe('completed')
    expect(result.photos.map((photo) => photo.imageUrl)).toEqual([1, 2, 4].map((n) => `https://img.example${n}.com/dhoni-${n}.jpg`))
    expect(result.sizes?.['https://img.example4.com/dhoni-4.jpg']).toEqual({ width: 1200, height: 800 })
    // ENG-2444 — and every usable photo each query found, in Google's order, for the desk's per-slide picks.
    expect(result.byQuery?.map((list) => list.map((photo) => photo.imageUrl))).toEqual([
      [1, 2, 3].map((n) => `https://img.example${n}.com/dhoni-${n}.jpg`),
      [1, 4, 5].map((n) => `https://img.example${n}.com/dhoni-${n}.jpg`),
    ])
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
      .mockResolvedValueOnce(apiResponse([image(7), image(8), image(9)]))
    const some = await searchGoogleImages({ queries: ['GTA VI gameplay', 'Worldwide FM radio'], limit: 3, apiKey: 'k' })
    expect(some.status).toBe('completed')
    expect(some.photos.map((photo) => photo.sourceUrl)).toEqual([7, 8, 9].map((n) => `https://www.example${n}.com/story-${n}`))
    expect(some.searches).toEqual([
      { query: 'GTA VI gameplay', photos: 0, error: 'serper images 500' },
      { query: 'Worldwide FM radio', photos: 3 },
    ])
    // A failed large search fails the query: no any-size retry for it.
    expect(safeFetch).toHaveBeenCalledTimes(2)
  })

  it('every query failing is a failed search, with the reason', async () => {
    vi.mocked(safeFetch).mockRejectedValueOnce(new Error('fetch failed')).mockRejectedValueOnce(new Error('fetch failed'))
    const none = await searchGoogleImages({ queries: ['GTA VI gameplay', 'Worldwide FM radio'], limit: 3, apiKey: 'k' })
    expect(none).toMatchObject({ status: 'failed', photos: [], error: 'fetch failed' })
  })
  it('review: drops paid stock before it takes a place, and tries once more after a 429', async () => {
    expect(serperImageCandidate(image(1, { link: 'https://www.istockphoto.com/photos/sharjah-skyline' }))).toBeNull()
    expect(serperImageCandidate(image(1, { imageUrl: 'https://media.gettyimages.com/x.jpg' }))).toBeNull()
    vi.useFakeTimers()
    try {
      vi.mocked(safeFetch)
        .mockResolvedValueOnce({ ok: false, status: 429, json: async () => ({}) } as unknown as Response)
        .mockResolvedValueOnce(apiResponse([image(1), image(2), image(3)]))
      const pending = searchGoogleImages({ queries: ['MS Dhoni batting'], limit: 3, apiKey: 'k' })
      await vi.advanceTimersByTimeAsync(1_000)
      const result = await pending
      expect(result.status).toBe('completed')
      expect(result.photos).toHaveLength(3)
      expect(safeFetch).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('review: runs at most three searches at once, keeping the query order', async () => {
    let inFlight = 0
    let peak = 0
    let started = 0
    vi.mocked(safeFetch).mockImplementation(async () => {
      // The queue starts the queries in order, so the n-th call is query n.
      const n = ++started
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight -= 1
      return apiResponse([image(n), image(n + 100), image(n + 200)])
    })
    const result = await searchGoogleImages({ queries: ['q 1', 'q 2', 'q 3', 'q 4', 'q 5', 'q 6'], limit: 6, apiKey: 'k' })
    expect(peak).toBe(3)
    expect(result.photos.map((photo) => photo.sourceUrl)).toEqual([1, 2, 3, 4, 5, 6].map((n) => `https://www.example${n}.com/story-${n}`))
  })
  it('review: starts no new search once its time budget is spent, and keeps what it found', async () => {
    vi.mocked(safeFetch).mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
      return apiResponse([image(Math.floor(Math.random() * 1e6))])
    })
    const result = await searchGoogleImages({ queries: ['q 1', 'q 2', 'q 3', 'q 4', 'q 5', 'q 6'], limit: 6, apiKey: 'k', maxMs: 10 })
    expect(safeFetch).toHaveBeenCalledTimes(3)
    expect(result.status).toBe('completed')
    expect(result.photos).toHaveLength(3)
  })
  it('phase 2b: asks for large photos first and, with fewer than three usable, once more at any size, deduped', async () => {
    vi.mocked(safeFetch)
      // Large: two usable (one tiny one dropped).
      .mockResolvedValueOnce(apiResponse([image(1, { imageWidth: 2000, imageHeight: 1400 }), image(2, { imageWidth: 1600, imageHeight: 1100 }), image(3, { imageWidth: 300, imageHeight: 200 })]))
      // Any size: the same photo again, a second photo on the first one's page, and two new ones.
      .mockResolvedValueOnce(apiResponse([image(1), image(4, { link: 'https://www.example1.com/story-1' }), image(5, { imageWidth: 530, imageHeight: 420 }), image(6)]))
    const result = await searchGoogleImages({ queries: ['Mattar Al Tayer'], limit: 5, apiKey: 'k' })
    expect(safeFetch).toHaveBeenCalledTimes(2)
    const bodies = vi.mocked(safeFetch).mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
    expect(bodies).toEqual([{ q: 'Mattar Al Tayer', num: 10, tbs: 'isz:l' }, { q: 'Mattar Al Tayer', num: 10 }])
    expect(result.photos.map((photo) => photo.imageUrl)).toEqual([1, 2, 5, 6].map((n) => `https://img.example${n}.com/dhoni-${n}.jpg`))
    expect(result.searches).toEqual([{ query: 'Mattar Al Tayer', photos: 4 }])
    expect(result.sizes?.['https://img.example1.com/dhoni-1.jpg']).toEqual({ width: 2000, height: 1400 })
  })

  it('phase 2b: a failing any-size search keeps the large photos', async () => {
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(apiResponse([image(1)]))
      .mockRejectedValueOnce(new Error('fetch failed'))
    const result = await searchGoogleImages({ queries: ['Mattar Al Tayer'], limit: 5, apiKey: 'k' })
    expect(result.status).toBe('completed')
    expect(result.photos.map((photo) => photo.imageUrl)).toEqual(['https://img.example1.com/dhoni-1.jpg'])
  })

  it('phase 2b: the any-size search takes the query\'s place in the queue (three at once) and stops at the budget', async () => {
    let inFlight = 0
    let peak = 0
    vi.mocked(safeFetch).mockImplementation(async () => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight -= 1
      return apiResponse([image(Math.floor(Math.random() * 1e6))])
    })
    await searchGoogleImages({ queries: ['q 1', 'q 2', 'q 3', 'q 4'], limit: 8, apiKey: 'k' })
    expect(peak).toBe(3)
    // One large and one any-size search per query.
    expect(safeFetch).toHaveBeenCalledTimes(8)

    vi.mocked(safeFetch).mockReset()
    vi.mocked(safeFetch).mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
      return apiResponse([image(Math.floor(Math.random() * 1e6))])
    })
    const late = await searchGoogleImages({ queries: ['q 1', 'q 2'], limit: 8, apiKey: 'k', maxMs: 10 })
    // The budget ran out during the large searches: no any-size search starts.
    expect(safeFetch).toHaveBeenCalledTimes(2)
    expect(late.photos).toHaveLength(2)
  })
})

describe('ENG-2444 2b follow-up — no video thumbnails', () => {
  it('leaves out YouTube thumbnails and pages', () => {
    expect(serperImageCandidate(image(1, { imageUrl: 'https://i.ytimg.com/vi/abc/maxresdefault.jpg' }))).toBeNull()
    expect(serperImageCandidate(image(1, { link: 'https://www.youtube.com/watch?v=abc' }))).toBeNull()
    expect(serperImageCandidate(image(1))).not.toBeNull()
  })
})

describe('ENG-2444 phase 2c — Instagram and Facebook photo posts kept aside', () => {
  beforeEach(() => vi.mocked(safeFetch).mockReset())

  it('keeps a photo post (never a reel, a video, TikTok or Threads), a Facebook post with the page its address names', () => {
    expect(serperSocialPost(image(1, { link: 'https://www.instagram.com/p/DYSXzsEjrJb/', title: 'Mattar Al Tayer said' })))
      .toEqual({ postUrl: 'https://www.instagram.com/p/DYSXzsEjrJb/', platform: 'instagram', title: 'Mattar Al Tayer said' })
    expect(serperSocialPost(image(1, { link: 'https://www.facebook.com/ShkHamdan/posts/mattar-al-tayer/1034194198066408/' })))
      .toMatchObject({ platform: 'facebook', ownerHint: 'ShkHamdan' })
    for (const link of [
      'https://www.instagram.com/reel/abc/',
      'https://www.facebook.com/dubaionetv/videos/x/1663968588699953/',
      'https://www.tiktok.com/@a/video/1',
      'https://www.threads.net/@a/post/1',
      'https://www.instagram.com/mattaraltayer/',
      'https://www.example1.com/story-1',
    ]) expect(serperSocialPost(image(1, { link }))).toBeNull()
    expect(serperSocialPost(image(1, { link: 'https://www.instagram.com/p/abc/', imageWidth: 300, imageHeight: 300 }))).toBeNull()
    // Review — a malformed %-escape in the page name keeps it as written, never throws.
    expect(serperSocialPost(image(1, { link: 'https://www.facebook.com/%E0%A4%A/posts/1/' }))).toMatchObject({ platform: 'facebook', ownerHint: '%E0%A4%A' })
  })

  it('each query\'s posts come back aligned with the queries, never as photos', async () => {
    const post = image(9, { link: 'https://www.instagram.com/p/POST9/', imageUrl: 'https://lookaside.instagram.com/seo/google_widget/crawler/?media_id=9' })
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(apiResponse([image(1), image(2), image(3), post]))
      .mockResolvedValueOnce(apiResponse([image(4), image(5), image(6)]))
    const result = await searchGoogleImages({ queries: ['Mattar Al Tayer', 'RTA Dubai'], limit: 6, apiKey: 'k' })
    expect(result.photos.map((photo) => photo.sourceUrl)).not.toContain('https://www.instagram.com/p/POST9/')
    expect(result.socialByQuery).toEqual([[{ postUrl: 'https://www.instagram.com/p/POST9/', platform: 'instagram', title: 'MS Dhoni batting 9' }], []])
    vi.mocked(safeFetch).mockReset()
    vi.mocked(safeFetch).mockResolvedValue(apiResponse([image(1), image(2), image(3)]))
    expect((await searchGoogleImages({ queries: ['x query'], limit: 3, apiKey: 'k' })).socialByQuery).toBeUndefined()
  })
})
