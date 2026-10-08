/**
 * ENG-83 — TikTok through Apify, and the host classification every watch starts with.
 *
 * The TikTok row is a RECORDING (fixtures/tiktok-post.json, 2026-09-07): `clockworks/tiktok-scraper`
 * with `postURLs` + `shouldDownloadVideos` + `shouldDownloadSubtitles`. The two facts that shaped
 * this module came from that run — the MP4 lives in Apify's key-value store, not on TikTok's CDN,
 * and the actor refuses a per-run cap under $0.50.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const runMock = vi.fn()
const itemsMock = vi.fn()
vi.mock('@/lib/ingest/apify', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/apify')>()
  return {
    ...actual,
    isApifyConfigured: () => true,
    runActorBounded: (...a: unknown[]) => runMock(...a),
    fetchDatasetItems: (...a: unknown[]) => itemsMock(...a),
  }
})
const downloadMock = vi.fn()
vi.mock('@/lib/net/download-bounded-video', () => ({
  downloadBoundedVideo: (...a: unknown[]) => downloadMock(...a),
}))
const safeFetchMock = vi.fn()
vi.mock('@/lib/net/safe-fetch', async (orig) => {
  const actual = await orig<typeof import('@/lib/net/safe-fetch')>()
  return { ...actual, safeFetch: (...a: unknown[]) => safeFetchMock(...a) }
})
const opsAlertMock = vi.fn(async (..._a: unknown[]) => ({ ok: true }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: (...a: unknown[]) => opsAlertMock(...a) }))
const monidMock = vi.fn(async (..._args: unknown[]): Promise<unknown> => null)
vi.mock('@/lib/ingest/monid-run', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/monid-run')>()
  return { ...actual, runMonidJson: (...a: unknown[]) => monidMock(...a) }
})

import {
  acquireSocialVideo,
  classifyWatchUrl,
  fetchTikTokPostVideo,
  isTikTokPostUrl,
  isTikTokShortLink,
  parseTikTokItem,
  parseTikTokMonidVideo,
  resolveTikTokShortLink,
  TIKTOK_ACTOR,
  TIKTOK_RUN_MAX_CHARGE_USD,
} from '@/lib/ingest/social-post-media'

const ROW = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'tiktok-post.json'), 'utf8'))
const POST = 'https://www.tiktok.com/@tiktok/video/7680721699171601694'

beforeEach(() => {
  vi.clearAllMocks()
  runMock.mockResolvedValue({ status: 'SUCCEEDED', datasetId: 'ds-tt', costUsd: 0.001, runId: 'run-tt' })
  itemsMock.mockResolvedValue([ROW])
  downloadMock.mockResolvedValue({ ok: true, path: '/tmp/x/source.mp4', bytes: 7_384_384, contentType: 'video/mp4' })
  process.env.APIFY_TOKEN = 'apify-test-token'
})

describe('classifyWatchUrl — free, before any spend', () => {
  it.each([
    ['https://www.youtube.com/watch?v=jNQXAC9IVRw', 'youtube'],
    ['https://youtu.be/jNQXAC9IVRw', 'youtube'],
    [POST, 'tiktok'],
    ['https://m.tiktok.com/v/7680721699171601694.html', 'tiktok'],
    ['https://www.instagram.com/reel/DVBOpRPgc9Q/', 'instagram'],
    ['https://www.instagram.com/p/DVBOpRPgc9Q/', 'instagram'],
    ['https://www.instagram.com/a47news.ai/reel/DVBOpRPgc9Q/', 'instagram'],
  ])('%s → %s', (url, platform) => {
    expect(classifyWatchUrl(url)).toMatchObject({ ok: true, platform })
  })

  it('a TikTok short link is accepted but flagged for resolution', () => {
    expect(classifyWatchUrl('https://vm.tiktok.com/ZMabc123/')).toMatchObject({ ok: true, platform: 'tiktok', needsResolve: true })
    expect(classifyWatchUrl('https://www.tiktok.com/t/ZTRabc/')).toMatchObject({ ok: true, platform: 'tiktok', needsResolve: true })
  })

  it.each([
    ['https://www.tiktok.com/@tiktok', /profile or page/],
    ['https://www.tiktok.com/tag/news', /profile or page/],
    ['https://www.instagram.com/a47news.ai/', /profile, not one post/],
    ['https://vimeo.com/12345', /Only YouTube, TikTok, Instagram and Facebook/],
    ['https://tiktok.com.evil.example/@x/video/1', /Only YouTube, TikTok, Instagram and Facebook/],
    ['https://www.tiktok.com.evil.example/video/1', /Only YouTube, TikTok, Instagram and Facebook/],
    ['https://www.facebook.com/NASA', /Facebook page, group or short link/],
    ['https://fb.watch/abc123/', /Only YouTube, TikTok, Instagram and Facebook/],
  ])('refuses %s', (url, message) => {
    const r = classifyWatchUrl(url)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.message).toMatch(message)
  })

  it('refuses non-http schemes and garbage as invalid_url', () => {
    expect(classifyWatchUrl('javascript:alert(1)')).toMatchObject({ ok: false, code: 'invalid_url' })
    expect(classifyWatchUrl('not a url')).toMatchObject({ ok: false, code: 'invalid_url' })
    expect(classifyWatchUrl('')).toMatchObject({ ok: false, code: 'invalid_url' })
  })

  it('isTikTokPostUrl / isTikTokShortLink are exact about the host', () => {
    expect(isTikTokPostUrl(POST)).toBe(true)
    expect(isTikTokPostUrl('https://www.tiktok.com/@tiktok')).toBe(false)
    expect(isTikTokPostUrl('https://tiktok.com.evil.example/@x/video/1')).toBe(false)
    expect(isTikTokShortLink('https://vt.tiktok.com/ZS123/')).toBe(true)
    expect(isTikTokShortLink('https://vm.tiktok.com/')).toBe(false)
    expect(isTikTokShortLink(POST)).toBe(false)
  })
})

describe('parseTikTokItem — the recorded shape', () => {
  it('reads the KV-store video URL, caption, author, duration and English captions link', () => {
    const parsed = parseTikTokItem(ROW)
    expect(parsed && 'video' in parsed).toBe(true)
    if (!parsed || !('video' in parsed)) return
    expect(parsed.video.videoUrl).toMatch(/^https:\/\/api\.apify\.com\/v2\/key-value-stores\//)
    expect(parsed.video.postUrl).toBe(POST)
    expect(parsed.video.authorHandle).toBe('@tiktok')
    expect(parsed.video.durationSeconds).toBe(56)
    expect(parsed.video.caption).toContain('Something amazing')
    expect(parsed.video.captionsUrl).toMatch(/captions\.vtt$/)
    // The date is what makes a cited video source datable in a footnote; without it every watched
    // video publishes undated. `createTimeISO` is the key the 2026-09-07 recording actually carries.
    expect(parsed.video.postedAt).toBe('2026-09-02T00:03:08.000Z')
  })

  it('a hostile webVideoUrl cannot become the cited source URL', async () => {
    // `webVideoUrl` is a string from a third-party actor and it ends up in the published footnote.
    // A row that reports someone else's domain must not be able to put that domain in a citation.
    itemsMock.mockResolvedValueOnce([{ ...ROW, webVideoUrl: 'https://evil.example/looks-legit' }])
    const res = await acquireSocialVideo(
      { ok: true, platform: 'tiktok', url: POST },
      { destDir: '/tmp/x', maxBytes: 200 * 1024 * 1024 },
    )
    expect(res.ok).toBe(true)
    if (!res.ok) return
    // Falls back to the URL we actually asked for, which was validated before any request went out.
    expect(res.sourceUrl).toBe(POST)
  })

  it('a photo slideshow is named as such, not misread as a video', () => {
    expect(parseTikTokItem({ ...ROW, isSlideshow: true })).toEqual({ slideshow: true })
  })

  it('a row with no media URL is null (an undownloaded run), never a guessed CDN address', () => {
    const { mediaUrls: _m, ...rest } = ROW
    expect(parseTikTokItem({ ...rest, videoMeta: { ...ROW.videoMeta, downloadAddr: undefined } })).toBeNull()
  })
})

describe('fetchTikTokPostVideo', () => {
  it('runs the actor with download + subtitles on, at the actor-minimum cap, and returns the video', async () => {
    const res = await fetchTikTokPostVideo(POST)
    expect(res.ok).toBe(true)
    expect(runMock).toHaveBeenCalledTimes(1)
    const [actor, input, opts] = runMock.mock.calls[0] as [string, Record<string, unknown>, Record<string, unknown>]
    expect(actor).toBe(TIKTOK_ACTOR)
    expect(input).toMatchObject({ postURLs: [POST], shouldDownloadVideos: true, shouldDownloadSubtitles: true })
    // ENG-558 — the paired negatives. This is a THIRD vendor namespace (`clockworks/`), and the two
    // Instagram actors this repo also drives take `directUrls` and `username` respectively. All three
    // go through one `runActorBounded(actorId, Record<string, unknown>, …)`, so passing a neighbour's
    // field typechecks, is accepted, is BILLED, and comes back with an empty dataset — which this
    // suite's own next test reads as a legitimately unavailable post. Only the negatives can tell
    // "we asked correctly and TikTok had nothing" from "we asked in a language it does not speak".
    expect(input).not.toHaveProperty('directUrls')
    expect(input).not.toHaveProperty('username')
    expect(opts.maxChargeUsd).toBe(TIKTOK_RUN_MAX_CHARGE_USD)
    expect(TIKTOK_RUN_MAX_CHARGE_USD).toBe(0.5) // the actor refuses less
  })

  it('an EMPTY dataset is "unavailable" (private / removed / geo-blocked), not a vendor error', async () => {
    itemsMock.mockResolvedValueOnce([])
    const res = await fetchTikTokPostVideo(POST)
    expect(res).toMatchObject({ ok: false, code: 'unavailable' })
  })

  it('an empty Apify dataset falls through to Monid when a CDN mp4 is present', async () => {
    itemsMock.mockResolvedValueOnce([])
    monidMock.mockResolvedValueOnce({
      desc: 'From Monid',
      author: { unique_id: 'tiktok' },
      video_url: 'https://v16-webapp.tiktokcdn.com/obj/video.mp4',
    })
    const res = await fetchTikTokPostVideo(POST)
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.video.videoUrl).toBe('https://v16-webapp.tiktokcdn.com/obj/video.mp4')
      expect(res.video.caption).toBe('From Monid')
    }
  })

  it('parseTikTokMonidVideo only accepts tiktok CDN hosts', () => {
    expect(parseTikTokMonidVideo({ video_url: 'https://evil.example/x.mp4' }, POST)).toBeNull()
    expect(parseTikTokMonidVideo({
      desc: 'hi',
      video_url: 'https://v16-webapp.tiktokcdn-us.com/obj/clip.mp4',
    }, POST)?.videoUrl).toBe('https://v16-webapp.tiktokcdn-us.com/obj/clip.mp4')
  })

  it('a slideshow is refused as unsupported_post', async () => {
    itemsMock.mockResolvedValueOnce([{ ...ROW, isSlideshow: true }])
    expect(await fetchTikTokPostVideo(POST)).toMatchObject({ ok: false, code: 'unsupported_post' })
  })

  it('an indeterminate run is escalated to ops and reported as such, never retried here', async () => {
    runMock.mockResolvedValueOnce({ status: 'TIMING-OUT', datasetId: null, costUsd: 0.001, runId: 'run-x', indeterminate: true })
    const insertMock = vi.fn(async () => ({ error: null }))
    const sink = { service: { from: () => ({ insert: insertMock }) } as never, workspaceId: 'ws', actorUserId: 'u' }
    const res = await fetchTikTokPostVideo(POST, sink)
    expect(res).toMatchObject({ ok: false, code: 'indeterminate' })
    expect(opsAlertMock).toHaveBeenCalledTimes(1)
    expect(runMock).toHaveBeenCalledTimes(1)
  })

  it('a profile link never reaches the actor', async () => {
    const res = await fetchTikTokPostVideo('https://www.tiktok.com/@tiktok')
    expect(res.ok).toBe(false)
    expect(runMock).not.toHaveBeenCalled()
  })
})

describe('resolveTikTokShortLink', () => {
  it('follows the redirect and keeps only a clean TikTok POST url', async () => {
    safeFetchMock.mockImplementationOnce(async (_u: string, _i: unknown, o: { onFinalUrl?: (u: string) => void }) => {
      o.onFinalUrl?.(`${POST}?_r=1&_t=abc`)
      return { body: { cancel: async () => undefined } }
    })
    expect(await resolveTikTokShortLink('https://vm.tiktok.com/ZMabc/')).toBe(POST)
  })

  it('a short link that lands on a profile or off-host is null', async () => {
    safeFetchMock.mockImplementationOnce(async (_u: string, _i: unknown, o: { onFinalUrl?: (u: string) => void }) => {
      o.onFinalUrl?.('https://www.tiktok.com/@tiktok')
      return { body: { cancel: async () => undefined } }
    })
    expect(await resolveTikTokShortLink('https://vm.tiktok.com/ZMabc/')).toBeNull()
    safeFetchMock.mockRejectedValueOnce(new Error('Blocked: private address'))
    expect(await resolveTikTokShortLink('https://vt.tiktok.com/ZSxyz/')).toBeNull()
  })
})

describe('acquireSocialVideo — TikTok', () => {
  it('downloads ONLY from api.apify.com, with the bearer token, and returns the platform facts', async () => {
    // Captions fetch: a small WEBVTT body.
    safeFetchMock.mockResolvedValueOnce({
      ok: true,
      headers: new Headers({ 'content-length': '120' }),
      text: async () => 'WEBVTT\n\n00:00:00.000 --> 00:00:01.100\nHi, it is Katy Perry,\n',
      body: { cancel: async () => undefined },
    })
    const res = await acquireSocialVideo(
      { ok: true, platform: 'tiktok', url: POST },
      { destDir: '/tmp/x', maxBytes: 200 * 1024 * 1024 },
    )
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.platform).toBe('tiktok')
    expect(res.sourceUrl).toBe(POST)
    expect(res.authorHandle).toBe('@tiktok')
    expect(res.durationSeconds).toBe(56)
    // Forwarded, not re-derived — this is the hop that used to drop the date on the floor.
    expect(res.postedAt).toBe('2026-09-02T00:03:08.000Z')
    expect(res.bytes).toBe(7_384_384)
    expect(res.seedTranscript).toContain('Katy Perry')

    const [videoUrl, opts] = downloadMock.mock.calls[0] as [string, Record<string, unknown>]
    expect(videoUrl).toMatch(/^https:\/\/api\.apify\.com\//)
    expect(opts.allowHostSuffixes).toEqual(['api.apify.com'])
    expect(opts.headers).toEqual({ authorization: 'Bearer apify-test-token' })
    expect(opts.connectTimeIpCheck).toBe(true)
    expect(opts.maxBytes).toBe(200 * 1024 * 1024)
  })

  it('an over-cap download is too_large; any other download failure is a vendor error', async () => {
    downloadMock.mockResolvedValueOnce({ ok: false, reason: 'That clip is over the 200 MB limit.' })
    expect(await acquireSocialVideo({ ok: true, platform: 'tiktok', url: POST }, { destDir: '/tmp/x', maxBytes: 1 }))
      .toMatchObject({ ok: false, code: 'too_large' })
    downloadMock.mockResolvedValueOnce({ ok: false, reason: 'That link did not return a video.' })
    expect(await acquireSocialVideo({ ok: true, platform: 'tiktok', url: POST }, { destDir: '/tmp/x', maxBytes: 1 }))
      .toMatchObject({ ok: false, code: 'vendor_error' })
  })

  it('a short link that cannot be resolved is unavailable, and nothing is run or downloaded', async () => {
    safeFetchMock.mockRejectedValueOnce(new Error('nope'))
    const res = await acquireSocialVideo(
      { ok: true, platform: 'tiktok', url: 'https://vm.tiktok.com/ZMabc/', needsResolve: true },
      { destDir: '/tmp/x', maxBytes: 1 },
    )
    expect(res).toMatchObject({ ok: false, code: 'unavailable' })
    expect(runMock).not.toHaveBeenCalled()
    expect(downloadMock).not.toHaveBeenCalled()
  })

  it('captions are best-effort: a non-VTT body is simply omitted', async () => {
    safeFetchMock.mockResolvedValueOnce({
      ok: true,
      headers: new Headers({}),
      text: async () => '<html>login</html>',
      body: { cancel: async () => undefined },
    })
    const res = await acquireSocialVideo({ ok: true, platform: 'tiktok', url: POST }, { destDir: '/tmp/x', maxBytes: 1e9 })
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.seedTranscript).toBeUndefined()
  })
})
