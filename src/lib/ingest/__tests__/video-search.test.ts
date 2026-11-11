// @vitest-environment node
/**
 * ENG-1170 — the topic video search: X and TikTok at once, recent videos only, reach on every row,
 * every run's cost written (a run that found nothing still billed), Instagram never searched.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const recorded = vi.hoisted(() => [] as Array<{ runId: string; costUsd: number | null; operation: string }>)
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: async () => undefined }))
vi.mock('@/lib/clip-reel/fetch-instagram-clip', async (orig) => ({
  ...(await orig<typeof import('@/lib/clip-reel/fetch-instagram-clip')>()),
  recordApifyCost: async (_sink: unknown, run: { runId: string; costUsd: number | null }, operation: string) => { recorded.push({ runId: run.runId, costUsd: run.costUsd, operation }) },
}))

import { classifyReelSourceUrl, classifyWatchUrl, classifyWatchVideoUrl } from '../social-post-media'
import { parseTikTokSearchItem, parseXItem, searchTopicVideos, X_SEARCH_ACTOR } from '../video-search'

const NOW = new Date('2026-10-09T06:00:00.000Z')
const SINK = { service: {} as never, workspaceId: 'ws-1' }

const xRow = (id: string, at = 'Thu Oct 09 01:00:00 +0000 2026', extra: Record<string, unknown> = {}) => ({
  url: `https://x.com/GulfNews/status/${id}`,
  fullText: 'Rain over Dubai Creek',
  createdAt: at,
  viewCount: 120_000,
  likeCount: 3_400,
  replyCount: 80,
  author: { userName: 'GulfNews', followers: 1_900_000, isVerified: false, isBlueVerified: true },
  extendedEntities: { media: [{ type: 'video', original_info: { width: 720, height: 1280 }, video_info: { duration_millis: 29_833 } }] },
  ...extra,
})
const ttRow = (id: string, extra: Record<string, unknown> = {}) => ({
  webVideoUrl: `https://www.tiktok.com/@dubai.weather/video/${id}`,
  text: 'Storm in Dubai',
  createTimeISO: '2026-10-09T02:00:00.000Z',
  playCount: 50_000,
  diggCount: 2_000,
  commentCount: 40,
  authorMeta: { name: 'dubai.weather', fans: 300_000, verified: true },
  videoMeta: { duration: 15.3, width: 576, height: 1024 },
  ...extra,
})

beforeEach(() => { recorded.length = 0 })

describe('the rows', () => {
  it('an X post with a video carries its reach, owner, followers and the blue tick', () => {
    expect(parseXItem(xRow('1843567890123456789'))).toEqual({
      platform: 'x', postUrl: 'https://x.com/GulfNews/status/1843567890123456789', account: '@GulfNews', caption: 'Rain over Dubai Creek',
      postedAt: '2026-10-09T01:00:00.000Z', views: 120_000, likes: 3_400, comments: 80, followers: 1_900_000, verified: true,
      durationSeconds: 29.833, width: 720, height: 1280,
    })
  })

  it('review: a post that SHARES someone else\'s video is the ORIGINAL — its creator, its own date, one result', () => {
    const shared = xRow('2107959247590048018', undefined, {
      url: 'https://x.com/Xnews_yemen/status/2107959247590048018',
      author: { userName: 'Xnews_yemen', followers: 50_000, isBlueVerified: true },
      extendedEntities: { media: [{ type: 'video', source_status_id_str: '2035362793696727219', expanded_url: 'https://x.com/iraninarabic_ir/status/2035362793696727219/video/1', video_info: { duration_millis: 20_000 } }] },
    })
    const found = parseXItem(shared)!
    expect(found).toMatchObject({ postUrl: 'https://x.com/iraninarabic_ir/status/2035362793696727219', account: '@iraninarabic_ir', followers: null, verified: false, sharedBy: '@Xnews_yemen' })
    // Its date is the ORIGINAL's (March), so a 24-hour search leaves it out.
    expect(found.postedAt!.slice(0, 7)).toBe('2026-03')
  })

  it('an X post with no video, or no owner, is not a result', () => {
    expect(parseXItem(xRow('1843567890123456789', undefined, { extendedEntities: { media: [{ type: 'photo' }] } }))).toBeNull()
    expect(parseXItem(xRow('1843567890123456789', undefined, { author: {} }))).toBeNull()
    expect(parseXItem({ url: 'https://x.com/GulfNews' })).toBeNull()
  })

  it('a TikTok ad, sponsored post or slideshow is never a result', () => {
    expect(parseTikTokSearchItem(ttRow('7694249437643689237'))).toMatchObject({ platform: 'tiktok', account: '@dubai.weather', views: 50_000, followers: 300_000, verified: true })
    expect(parseTikTokSearchItem(ttRow('7694249437643689237', { isAd: true }))).toBeNull()
    expect(parseTikTokSearchItem(ttRow('7694249437643689237', { isSponsored: true }))).toBeNull()
    expect(parseTikTokSearchItem(ttRow('7694249437643689237', { isSlideshow: true }))).toBeNull()
  })
})

describe('searchTopicVideos', () => {
  const datasets: Record<string, unknown[]> = {}
  const runActor = vi.fn(async (actor: string, input: Record<string, unknown>) => {
    const id = `${actor === X_SEARCH_ACTOR ? `x-${String(input.sort)}` : 'tt'}`
    return { status: 'SUCCEEDED', datasetId: id, costUsd: actor === X_SEARCH_ACTOR ? 0.008 : 0.045, runId: `run-${id}`, indeterminate: false }
  })
  const readDataset = vi.fn(async (id: string) => datasets[id] ?? [])

  beforeEach(() => {
    runActor.mockClear()
    for (const key of Object.keys(datasets)) delete datasets[key]
  })

  it('ENG-1617 — YouTube when asked for: its short recent clips as found videos (no follower count), under the caller\'s operation', async () => {
    datasets.tt = [
      { url: 'https://www.youtube.com/shorts/yD4hVSRanuY', channelUsername: 'MuseMeta', title: 'Muse', duration: '00:00:58', date: '2026-10-09T01:00:00.000Z', type: 'shorts', viewCount: 40_000 },
      { url: 'https://www.youtube.com/watch?v=S6l3aRsecuE', channelUsername: 'DavidSenra', title: 'Podcast', duration: '01:12:17', date: '2026-10-09T01:00:00.000Z', type: 'video', viewCount: 9 },
    ]
    recorded.length = 0
    const result = await searchTopicVideos({ topic: 'Dubai weather', platforms: ['youtube'], sinceHours: 24, operation: 'reel_search', sink: SINK, now: NOW, runActor: runActor as never, readDataset })
    expect(result.videos).toEqual([expect.objectContaining({ platform: 'youtube', postUrl: 'https://www.youtube.com/shorts/yD4hVSRanuY', account: '@MuseMeta', views: 40_000, followers: null, durationSeconds: 58 })])
    expect(result.searches).toEqual([expect.objectContaining({ platform: 'youtube', ok: true, found: 1 })])
    expect(recorded.map((r) => r.operation)).toEqual(['reel_search'])
  })

  it('searches X and TikTok at once, keeps only the last 24 h, and records every run under the caller\'s operation', async () => {
    datasets['x-Latest'] = [xRow('1'.repeat(19)), xRow('2'.repeat(19)), xRow('3'.repeat(19)), xRow('4'.repeat(19)), xRow('5'.repeat(19)), xRow('6'.repeat(19), 'Mon Oct 06 01:00:00 +0000 2026')]
    datasets.tt = [ttRow('7694249437643689237'), ttRow('7694249437643689238', { createTimeISO: '2026-10-01T00:00:00.000Z' })]
    const result = await searchTopicVideos({ topic: '  Dubai   weather ', sinceHours: 24, operation: 'reel_search', sink: SINK, now: NOW, runActor: runActor as never, readDataset })
    expect(result.videos.filter((v) => v.platform === 'x')).toHaveLength(5)
    expect(runActor).toHaveBeenCalledWith(X_SEARCH_ACTOR, expect.objectContaining({ sort: 'Top' }), expect.anything())
    expect(result.videos.filter((v) => v.platform === 'tiktok')).toHaveLength(1)
    expect(runActor).toHaveBeenCalledWith(X_SEARCH_ACTOR, { searchTerms: ['Dubai weather filter:videos since:2026-10-08'], sort: 'Latest', maxItems: 20 }, expect.anything())
    expect(runActor).toHaveBeenCalledWith('clockworks/tiktok-scraper', expect.objectContaining({ searchQueries: ['Dubai weather'], searchSection: '/video', videoSearchDateFilter: 'PAST_24_HOURS', shouldDownloadVideos: false }), expect.anything())
    expect(recorded.map((r) => r.runId).sort()).toEqual(['run-tt', 'run-x-Latest', 'run-x-Top'])
    expect(recorded.every((r) => r.operation === 'reel_search')).toBe(true)
    expect(result.searches[1]).toEqual({ platform: 'tiktok', ok: true, found: 1, costUsd: 0.045, runIds: ['run-tt'] })
  })

  it('X asks newest-first and "Top" at once, and never repeats a post', async () => {
    datasets['x-Latest'] = [xRow('1'.repeat(19))]
    datasets['x-Top'] = [xRow('1'.repeat(19)), xRow('2'.repeat(19))]
    const result = await searchTopicVideos({ topic: 'Dubai food', platforms: ['x'], sinceHours: 24, operation: 'reel_search', sink: SINK, now: NOW, runActor: runActor as never, readDataset })
    expect(result.videos.map((v) => v.postUrl)).toEqual([`https://x.com/GulfNews/status/${'1'.repeat(19)}`, `https://x.com/GulfNews/status/${'2'.repeat(19)}`])
    expect(result.searches[0]).toMatchObject({ found: 2, runIds: ['run-x-Latest', 'run-x-Top'] })
    expect(result.searches[0].costUsd).toBeCloseTo(0.016)
  })

  it('a run that found nothing still records its cost; a failed run is reported, not thrown', async () => {
    runActor.mockImplementationOnce(async () => ({ status: 'FAILED', datasetId: null, costUsd: 0.002, runId: 'run-bad', indeterminate: false }) as never)
    const result = await searchTopicVideos({ topic: 'Saudi Pro League', platforms: ['tiktok'], sinceHours: 24, operation: 'reel_search', sink: SINK, now: NOW, runActor: runActor as never, readDataset })
    expect(result.videos).toEqual([])
    expect(result.searches[0]).toMatchObject({ ok: false, found: 0, error: 'search failed' })
    expect(recorded).toEqual([{ runId: 'run-bad', costUsd: 0.002, operation: 'reel_search' }])
  })
})

describe('reel source links', () => {
  it('an X post is a reel source, but chat and research keep reading X posts as text (never the paid video reader)', () => {
    expect(classifyReelSourceUrl('https://x.com/GulfNews/status/1843567890123456789')).toEqual({ ok: true, platform: 'x', url: 'https://x.com/GulfNews/status/1843567890123456789' })
    expect(classifyWatchUrl('https://x.com/GulfNews/status/1843567890123456789').ok).toBe(false)
    expect(classifyReelSourceUrl('https://www.instagram.com/reel/abc/')).toMatchObject({ ok: true, platform: 'instagram' })
  })
})

describe('ENG-1924 — watch_video reads X; the shared classifier still does not', () => {
  const X_POST = 'https://twitter.com/GulfNews/status/1843567890123456789?s=20'

  it('watch_video claims one X post, canonicalised', () => {
    expect(classifyWatchVideoUrl(X_POST)).toEqual({ ok: true, platform: 'x', url: 'https://x.com/GulfNews/status/1843567890123456789' })
    expect(classifyWatchVideoUrl('https://x.com/i/status/1843567890123456789')).toMatchObject({ ok: true, platform: 'x' })
  })

  it('the shared classifier still refuses X, so a pasted X post in chat or research goes to the X text reader', () => {
    expect(classifyWatchUrl(X_POST).ok).toBe(false)
  })

  it('an X profile is refused by name; an unknown host names X among what can be watched', () => {
    const profile = classifyWatchVideoUrl('https://x.com/GulfNews')
    expect(profile).toMatchObject({ ok: false, code: 'bad_host' })
    if (!profile.ok) expect(profile.message).toMatch(/X profile or page/)
    const vimeo = classifyWatchVideoUrl('https://vimeo.com/1')
    if (!vimeo.ok) expect(vimeo.message).toMatch(/Only YouTube, TikTok, Instagram, Facebook and X/)
    expect(vimeo.ok).toBe(false)
  })

  it('every other platform is classified exactly as the shared classifier does', () => {
    for (const url of ['https://www.youtube.com/watch?v=jNQXAC9IVRw', 'https://www.instagram.com/reel/abc/', 'https://www.tiktok.com/@tiktok', 'not a url']) {
      expect(classifyWatchVideoUrl(url)).toEqual(classifyWatchUrl(url))
    }
  })
})
