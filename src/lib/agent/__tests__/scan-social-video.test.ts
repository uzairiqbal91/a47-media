// @vitest-environment node
/**
 * ENG-1369 (Andre, 20 Oct) — the trend scan for Instagram and TikTok, through Monid's TikHub search:
 * topics built only from the posts the search returned, inside the window by their own timestamps,
 * with traction counted from their real numbers.
 */
import { describe, expect, it, vi } from 'vitest'

import {
  parseInstagramReelSearch,
  parseTikTokSearch,
  postsInWindow,
  readGroupedTopics,
  readKeywords,
  scanSocialVideo,
  tiktokIdSeconds,
  tiktokRegion,
  tractionOf,
  groupingSystem,
  keywordsSystem,
  windowLabel,
  type SocialVideoPost,
} from '../scan-social-video'
import { BRAND_INSTAGRAM_WINDOW_HOURS, scanTrending } from '../scan-trending'

const NOW = new Date('2026-10-20T15:00:00Z')
const hoursAgo = (h: number) => Math.floor((NOW.getTime() - h * 3_600_000) / 1000)

// The shapes measured on 20 Oct ("bajet 2027"), trimmed to the fields read.
const tiktokReply = {
  search_item_list: [
    { aweme_info: { aweme_id: '7698588129078398229', create_time: hoursAgo(11), desc: 'Gaji minimum naik, happy tak? Belanjawan 2027', author: { unique_id: 'drmalarss' }, statistics: { play_count: 4224, digg_count: 161, comment_count: 4 } } },
    { aweme_info: { aweme_id: '7697599525711564050', create_time: hoursAgo(75), desc: 'Kadar pencen terendah dinaikkan', author: { unique_id: 'fanclip.soy' }, statistics: { play_count: 53657, digg_count: 532, comment_count: 149 } } },
    { aweme_info: { aweme_id: 'not-an-id', create_time: hoursAgo(2), desc: 'x', author: { unique_id: 'a' } } },
  ],
}
const instagramReply = {
  data: {
    count: 2,
    items: [
      { code: 'DeRUfsVEW8x', taken_at: hoursAgo(20), user: { username: 'tantannews' }, caption: { text: '2027财政预算懒人包' }, play_count: 368344, like_count: 3356, comment_count: 115 },
      { code: 'DdlR8XWNOIB', taken_at: hoursAgo(400), user: { username: 'telusmalaysia' }, caption: { text: 'Bajet 2027 mungkin bawa berita baik' }, play_count: 182, like_count: 2, comment_count: 0 },
    ],
  },
}

describe('reading the searches', () => {
  it('TikTok: each video as a post with its own link, date and numbers; an unreadable row is dropped', () => {
    const posts = parseTikTokSearch(tiktokReply)
    expect(posts).toHaveLength(2)
    expect(posts[0]).toMatchObject({ url: 'https://www.tiktok.com/@drmalarss/video/7698588129078398229', account: '@drmalarss', views: 4224, likes: 161, comments: 4 })
    // The earlier of the search's time (04:00) and the id's upload time.
    expect(posts[0].postedAt.toISOString()).toBe('2026-10-20T03:33:49.000Z')
  })
  it('staging, 20 Oct — a TikTok video re-dated by the search is dated by its id: a week-old upload stays out of the window', () => {
    // 7695979178910371093 was uploaded 13 Oct 02:49 UTC; the search said 19 Oct 04:00.
    expect(new Date(tiktokIdSeconds('7695979178910371093') * 1000).toISOString()).toBe('2026-10-13T02:49:45.000Z')
    const redated = { search_item_list: [{ aweme_info: { aweme_id: '7695979178910371093', create_time: Date.parse('2026-10-19T04:00:00Z') / 1000, desc: 'x', author: { unique_id: 'madeinvietnam.kvh' }, statistics: {} } }] }
    expect(postsInWindow(parseTikTokSearch(redated), NOW, 48)).toEqual([])
  })
  it('Instagram: each reel as a post, from `data.items`', () => {
    const posts = parseInstagramReelSearch(instagramReply)
    expect(posts.map((p) => [p.url, p.account, p.views, p.likes])).toEqual([
      ['https://www.instagram.com/reel/DeRUfsVEW8x/', '@tantannews', 368344, 3356],
      ['https://www.instagram.com/reel/DdlR8XWNOIB/', '@telusmalaysia', 182, 2],
    ])
  })
  it('the window is the posts\' own timestamps: older ones are dropped, the rest most-watched first, once each', () => {
    const posts = [...parseTikTokSearch(tiktokReply), ...parseInstagramReelSearch(instagramReply), ...parseTikTokSearch(tiktokReply)]
    expect(postsInWindow(posts, NOW, 48).map((p) => p.account)).toEqual(['@tantannews', '@drmalarss'])
  })
  it('TikTok searches the routine\'s country; a region of several countries, TikTok\'s default', () => {
    expect([tiktokRegion('MY'), tiktokRegion('UK'), tiktokRegion('UAE'), tiktokRegion('MENA'), tiktokRegion(null)]).toEqual(['MY', 'GB', 'AE', null, null])
  })
})

describe('the topics', () => {
  const posts: SocialVideoPost[] = [
    { url: 'https://www.tiktok.com/@a/video/1', account: '@a', postedAt: NOW, caption: 'wage', views: 50_000, likes: 500, comments: 10 },
    { url: 'https://www.tiktok.com/@b/video/2', account: '@b', postedAt: NOW, caption: 'wage', views: 11_200, likes: 320, comments: 4 },
    { url: 'https://www.tiktok.com/@c/video/3', account: '@c', postedAt: NOW, caption: 'pension', views: 900, likes: 12, comments: 1 },
  ]
  it('each topic carries the links and the counted numbers of the posts the model named by number; a topic with none is dropped', () => {
    const { topics } = readGroupedTopics({ topics: [
      { topic: 'Minimum wage rise to RM2,000', why_trending: 'Budget 2027 raised it.', posts: [2, 1, 1] },
      { topic: 'Pension floor raised', why_trending: 'In the budget.', posts: [9] },
      { topic: 'Minimum wage rise to RM2,000', posts: [3] },
      { topic: 'Lowest pension', posts: [3], discussion_links: ['https://www.tiktok.com/@evil/video/666'] },
    ] }, posts, 48)
    expect(topics).toEqual([
      { topic: 'Minimum wage rise to RM2,000', why_trending: 'Budget 2027 raised it.', traction: '2 posts · 61.2k views · 820 likes in 48 h', discussion_links: ['https://www.tiktok.com/@a/video/1', 'https://www.tiktok.com/@b/video/2'] },
      { topic: 'Lowest pension', why_trending: '', traction: '1 post · 900 views · 12 likes in 48 h', discussion_links: ['https://www.tiktok.com/@c/video/3'] },
    ])
  })
  it('review of ENG-1369 — post numbers sent as numerals count; a caption\'s link never reaches the topic or its why', () => {
    const { topics } = readGroupedTopics({ topics: [{ topic: 'Pension www.evil.example rise', why_trending: 'See https://evil.example/x now', posts: ['3'] }] }, posts, 48)
    expect(topics).toEqual([{ topic: 'Pension rise', why_trending: 'See now', traction: '1 post · 900 views · 12 likes in 48 h', discussion_links: ['https://www.tiktok.com/@c/video/3'] }])
  })
  it('topics named with no post behind any of them are counted (the scan says uncorroborated, never quiet)', () => {
    expect(readGroupedTopics({ topics: [{ topic: 'Wage rise', posts: [9] }, { topic: 'Pension', posts: [] }] }, posts, 48)).toEqual({ topics: [], unbacked: 2 })
  })
  it('traction is counted, never written by the model', () => {
    expect(tractionOf(posts, 48)).toBe('3 posts · 62.1k views · 832 likes in 48 h')
  })
  it('keywords: short, distinct, at most two, no hashtag sign', () => {
    expect(readKeywords({ keywords: ['#Belanjawan 2027', 'belanjawan 2027', 'gaji minimum', 'third'] })).toEqual(['Belanjawan 2027', 'gaji minimum'])
    expect(readKeywords({})).toEqual([])
  })
})

describe('scanSocialVideo', () => {
  const reply = (body: unknown) => ({ content: JSON.stringify(body), finishReason: 'stop' as const })
  const call = () => vi.fn(async (system: string) => (system.includes('search keywords')
    ? reply({ keywords: ['Belanjawan 2027', 'gaji minimum'] })
    : reply({ topics: [{ topic: 'Minimum wage rise', why_trending: 'Budget 2027.', posts: [1] }] })))

  it('two keyword searches side by side, held to the window, grouped into topics with real links', async () => {
    const search = vi.fn(async () => parseTikTokSearch(tiktokReply))
    const c = call()
    const { topics } = await scanSocialVideo({ platform: 'tiktok', subject: 'Malaysian budget and wages', beat: 'Malaysian economy', hours: 48, region: 'MY', deps: { call: c as never, search, now: () => NOW } })
    expect(search).toHaveBeenCalledTimes(2)
    expect(search).toHaveBeenCalledWith('tiktok', 'Belanjawan 2027', 'MY')
    // Only the post inside 48 h reached the grouping call.
    expect((c.mock.calls[1] as unknown as [string, string])[1]).toContain('@drmalarss')
    expect((c.mock.calls[1] as unknown as [string, string])[1]).not.toContain('@fanclip.soy')
    expect(topics).toEqual([{ topic: 'Minimum wage rise', why_trending: 'Budget 2027.', traction: '1 post · 4.2k views · 161 likes in 48 h', discussion_links: ['https://www.tiktok.com/@drmalarss/video/7698588129078398229'] }])
  })
  it('nothing inside the window: no topics, and no grouping call', async () => {
    const c = call()
    const { topics } = await scanSocialVideo({ platform: 'instagram', subject: 'x', beat: null, hours: 2, deps: { call: c as never, search: async () => parseInstagramReelSearch(instagramReply), now: () => NOW } })
    expect(topics).toEqual([])
    expect(c).toHaveBeenCalledTimes(1)
  })
  it('no search answered: a failure, never "nothing found"', async () => {
    await expect(scanSocialVideo({ platform: 'instagram', subject: 'x', beat: null, hours: 48, deps: { call: call() as never, search: async () => null, now: () => NOW } })).rejects.toThrow('Instagram did not answer the search')
  })
  it('review of ENG-1369 — one search failed and the other found nothing: a failure, not a quiet platform', async () => {
    let n = 0
    const search = async () => (n++ === 0 ? null : [])
    await expect(scanSocialVideo({ platform: 'tiktok', subject: 'x', beat: null, hours: 48, deps: { call: call() as never, search, now: () => NOW } })).rejects.toThrow('did not answer in time, and the other found no posts')
  })
  it('review of ENG-1369 — the whole scan is held to its wall clock (the chat tool\'s lease is 120 s)', async () => {
    const search = () => new Promise<null>(() => undefined)
    await expect(scanSocialVideo({ platform: 'tiktok', subject: 'x', beat: null, hours: 48, deps: { call: call() as never, search, now: () => NOW, maxMs: 50 } })).rejects.toThrow('TikTok took too long to answer')
  })
})

describe('scanTrending — Instagram and TikTok are scanned, LinkedIn still refused', () => {
  it('an Instagram scan of the beat returns found topics, window enforced', async () => {
    const result = await scanTrending({ platform: 'instagram', beat: 'Malaysian economy', socialDeps: {
      call: vi.fn(async (system: string) => ({ content: JSON.stringify(system.includes('search keywords') ? { keywords: ['bajet 2027'] } : { topics: [{ topic: 'Budget explainers', why_trending: 'Everyone is explaining it.', posts: [1] }] }), finishReason: 'stop' })) as never,
      search: async () => parseInstagramReelSearch(instagramReply),
      now: () => NOW,
    } })
    expect(result).toMatchObject({ status: 'found', platform_label: 'Instagram', window_enforced: true, subject_source: 'workspace_beat' })
    expect(result.topics).toEqual([{ rank: 1, topic: 'Budget explainers', why_trending: 'Everyone is explaining it.', traction: '1 post · 368.3k views · 3.4k likes in 48 h', discussion_links: ['https://www.instagram.com/reel/DeRUfsVEW8x/'] }])
  })
  it('LinkedIn is answered from the table, with no call', async () => {
    const result = await scanTrending({ platform: 'linkedin', beat: 'Malaysian economy' })
    expect(result.status).toBe('platform_unreadable')
    expect(result.unreadable_reason).toContain('X, Reddit, Instagram and TikTok')
  })
})

describe('ENG-2138 — brand scans', () => {
  const reel = (url: string, days: number): SocialVideoPost => ({
    url, account: '@maker', postedAt: new Date(NOW.getTime() - days * 86_400_000), caption: 'insulated bottle at the beach', views: 50_000, likes: 900, comments: 20,
  })
  const reply = (body: unknown) => ({ content: JSON.stringify(body), finishReason: 'stop' as const })

  it('brand keywords name the product type, and brand grouping keeps product videos and creator ads', () => {
    expect(keywordsSystem('Instagram', 'brand')).toContain('Name the product type itself')
    expect(keywordsSystem('Instagram')).toContain("a newsroom's beat")
    const brand = groupingSystem('Instagram', BRAND_INSTAGRAM_WINDOW_HOURS, 'Insulated bottles', 'brand')
    expect(brand).toContain('the last 90 days')
    expect(brand).toContain('Product videos, reviews and creator ads count.')
    expect(brand).not.toContain('Leave out posts that are ads')
  })

  it('a 90-day window keeps a month-old reel, and the reply says the words searched', async () => {
    const c = vi.fn(async (system: string) => (system.includes('search keywords')
      ? reply({ keywords: ['insulated water bottle', 'steel bottle'] })
      : reply({ topics: [{ topic: 'Ice-cold pour at a campsite', why_trending: 'Satisfying.', posts: [1] }] })))
    const search = vi.fn(async () => [reel('https://www.instagram.com/reel/A1/', 30), reel('https://www.instagram.com/reel/OLD/', 200)])
    const scan = await scanSocialVideo({ platform: 'instagram', subject: 'Insulated bottles', beat: null, hours: BRAND_INSTAGRAM_WINDOW_HOURS, audience: 'brand', deps: { call: c as never, search, now: () => NOW } })
    expect(scan.keywords).toEqual(['insulated water bottle', 'steel bottle'])
    expect(scan.topics).toHaveLength(1)
    expect(scan.topics[0].discussion_links).toEqual(['https://www.instagram.com/reel/A1/'])
    expect(scan.topics[0].traction).toMatch(/in 90 days$/)
    expect(String(c.mock.calls[0][0])).toContain('Name the product type itself')
  })

  it('a brand Instagram scan uses the 90-day window and names the words when nothing is found; TikTok keeps 48 h', async () => {
    const c = vi.fn(async () => reply({ keywords: ['sourdough loaf', 'sourdough bread'] }))
    const search = vi.fn(async () => [reel('https://www.instagram.com/reel/OLD/', 200)])
    const result = await scanTrending({ platform: 'instagram', subject: null, beat: 'Sourdough bakery', audience: 'brand', socialDeps: { call: c as never, search, now: () => NOW } })
    expect(result.window_hours).toBe(BRAND_INSTAGRAM_WINDOW_HOURS)
    expect(result.status).toBe('nothing_found')
    expect(result.nothing_found_reason).toBe('No Instagram posts from the last 90 days for "sourdough loaf" or "sourdough bread".')
    const tiktok = await scanTrending({ platform: 'tiktok', subject: null, beat: 'Sourdough bakery', audience: 'brand', socialDeps: { call: c as never, search, now: () => NOW } })
    expect(tiktok.window_hours).toBe(48)
    const newsroom = await scanTrending({ platform: 'instagram', subject: null, beat: 'Malaysian economy', socialDeps: { call: c as never, search, now: () => NOW } })
    expect(newsroom.window_hours).toBe(48)
  })

  it('window labels read as people say them', () => {
    expect(windowLabel(48)).toBe('48 h')
    expect(windowLabel(BRAND_INSTAGRAM_WINDOW_HOURS)).toBe('90 days')
  })
})
