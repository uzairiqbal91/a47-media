// @vitest-environment node
/**
 * ENG-1182 — a chat reel's find step: search X and TikTok (or the pasted link), keep credible
 * accounts off the never-repost list, watch the best two for brand fit, keep the best fit on the row
 * (credited to its creator) and hand the make step on; nothing fits → failed with the reason, refunded.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  updates: [] as Array<Record<string, unknown>>,
  acquire: vi.fn(),
  watch: vi.fn(),
  probe: vi.fn(async () => ({ durationSeconds: 40, width: 1080, height: 1920, hasAudio: true })),
  keep: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ kept: { source_storage_path: 'u/k.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/k.mp4' }, cut: null, path: '/tmp/x.mp4' })),
  refund: vi.fn(async () => undefined),
  tell: vi.fn(async () => undefined),
  blocked: new Set<string>(),
  copy: vi.fn(async (..._a: unknown[]): Promise<unknown> => null),
}))
vi.mock('../clean-copy-watch', () => ({ findAndWatchCleanCopy: m.copy }))
vi.mock('@/lib/ingest/social-post-media', () => ({
  classifyReelSourceUrl: (url: string) => ({ ok: true, platform: url.includes('tiktok') ? 'tiktok' : url.includes('x.com') ? 'x' : url.includes('youtube.com') ? 'youtube' : 'instagram', url }),
  acquireSocialVideo: m.acquire,
}))
vi.mock('../reel-watch', async (orig) => ({ ...(await orig<typeof import('../reel-watch')>()), watchReel: m.watch }))
vi.mock('../compose-seventy-thirty', async (orig) => ({ ...(await orig<typeof import('../compose-seventy-thirty')>()), probeMedia: m.probe }))
vi.mock('../prepare-reel', () => ({ keepSource: m.keep, recordComposeCost: vi.fn(async () => ({ provider: 'ffmpeg', externalId: 'k', costUsd: 0.001, recorded: true })), apifyRef: () => ({ provider: 'apify', externalId: 'run', costUsd: 0.01, recorded: false }) }))
vi.mock('../chat-reel-store', () => ({ refundChatReel: m.refund, tellChatVideoFailed: m.tell }))
vi.mock('@/lib/editorial/never-repost', async (orig) => ({ ...(await orig<typeof import('@/lib/editorial/never-repost')>()), loadNeverRepostKeys: async () => m.blocked }))
vi.mock('@/lib/editorial/morning-pack-loader', () => ({ readGuidelineGuardrails: async () => ({ bannedBeats: [], redLines: [], thingsWeNeverDo: [] }) }))
vi.mock('@/lib/agent/workspace-beat-loader', () => ({ loadWorkspaceBeat: async () => 'Dubai life' }))
vi.mock('@/lib/brand/brand-identity', () => ({ loadBrandIdentity: async () => ({ name: 'Torchlight 10', lensVoiceBrief: 'Warm.' }) }))
vi.mock('@/lib/storage/upload-video', () => ({ deleteVideoFromStorage: vi.fn(async () => undefined) }))

import type { FoundVideo } from '@/lib/ingest/video-search'
import { chatShortlist, cleanestSourcesFirst, findChatReelClip, usableYouTube, watchCandidate } from '../chat-reel'
import { currentCostAttribution } from '@/lib/ai/cost-attribution-context'

function service() {
  return {
    from: () => {
      const chain: Record<string, unknown> = {}
      let patch: Record<string, unknown> | null = null
      const self = () => chain
      for (const name of ['select', 'eq', 'in']) chain[name] = self
      chain.update = (p: Record<string, unknown>) => { patch = p; m.updates.push(p); return chain }
      // The claim (→ making) returns the row; the hand-off (→ queued, guarded on making) returns it too.
      chain.maybeSingle = async () => ({ data: patch && (patch.status === 'making' || patch.status === 'queued') ? m.row : null, error: null })
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null })
      return chain
    },
  } as never
}

const found = (id: string, extra: Record<string, unknown> = {}): FoundVideo => ({
  platform: 'x' as const, postUrl: `https://x.com/acct${id}/status/${id.padStart(19, '1')}`, account: `@acct${id}`, caption: `clip ${id}`, postedAt: '2026-10-08T03:00:00.000Z',
  views: 80_000, likes: 2_000, comments: 10, followers: 200_000, verified: false, durationSeconds: 30, width: 720, height: 1280, ...extra,
}) as FoundVideo
const fitWatch = (score: number, fits = true) => ({
  window: { startSeconds: 2, endSeconds: 30, reason: 'r', trimChecked: true, adjustments: [] },
  analysis: { story_point: 's', keepClear: [], clutter: [], sentence_end_seconds: [] },
  costRefs: [{ provider: 'openrouter', externalId: 'gen', costUsd: 0.01, recorded: true }],
  attempts: 1,
  fit: { fits, score, viralScore: 6, reason: fits ? 'fits' : 'an advert for a gym', hardRule: null },
})

beforeEach(() => {
  vi.clearAllMocks()
  m.updates = []
  m.blocked = new Set()
  m.row = {
    id: 'reel-1', client_workspace_id: 'ws-1', requested_by: 'user-1', conversation_id: 'conv-1',
    chat_request: { story: 'Rain floods a Dubai Mall car park' }, chat_charge: { status: 'ok' }, cost_refs: [],
  }
  m.acquire.mockResolvedValue({ ok: true, platform: 'x', path: '/tmp/x.mp4', bytes: 1000, caption: 'cap' })
  m.copy.mockResolvedValue(null)
})

describe('chatShortlist', () => {
  it('credible accounts only, never one on the never-repost list, most watched first', () => {
    const list = chatShortlist([found('1', { views: 90_000 }), found('2', { followers: 50 }), found('3', { views: 300_000 }), found('4', { account: '@banned' })], new Set(['x:@banned']))
    expect(list.map((v) => v.account)).toEqual(['@acct3', '@acct1'])
  })
})

describe('ENG-1617 — X and YouTube first (Andre, 23 Oct)', () => {
  it('X and YouTube before Instagram and TikTok, each in the order it came', () => {
    const order = cleanestSourcesFirst([
      { platform: 'instagram', id: 1 }, { platform: 'tiktok', id: 2 }, { platform: 'x', id: 3 }, { platform: 'youtube', id: 4 }, { platform: 'x', id: 5 },
    ])
    expect(order.map((c) => c.id)).toEqual([3, 4, 5, 1, 2])
  })

  it('a YouTube clip may be used unless it is long, has no real audience, or its channel is on the never-repost list (by handle, on any platform); most watched first', () => {
    const yt = (account: string, extra: Record<string, unknown> = {}) => ({ platform: 'youtube' as const, postUrl: `https://www.youtube.com/shorts/${account.slice(1).padEnd(11, 'y')}`, account, channelName: account, caption: 'c', postedAt: null, durationSeconds: 40, views: 20_000, short: true, ...extra })
    expect(usableYouTube([yt('@ok'), yt('@long', { long: true }), yt('@banned'), yt('@tiny', { views: 200 }), yt('@big', { views: 900_000 })], new Set(['tiktok:@banned'])).map((c) => c.account)).toEqual(['@big', '@ok'])
  })

  it('a chat reel searches YouTube too, under its own operation, and watches X and YouTube before a watched Instagram account', async () => {
    m.watch.mockImplementation(async () => fitWatch(8))
    const searchYouTube = vi.fn(async () => [{ platform: 'youtube' as const, postUrl: 'https://www.youtube.com/shorts/yyyyyyyyyy1', account: '@ytcreator', channelName: 'YT', caption: 'c', postedAt: null, durationSeconds: 40, views: 50_000, short: true }])
    const watchList = vi.fn(async (_s: unknown, p: { stories: string[] }) => new Map(p.stories.map((st) => [st, [{ postUrl: 'https://www.instagram.com/reel/ig1/', account: '@lovindubai', platform: 'instagram' as const, caption: 'c', views: 9, likes: 1 }]])))
    await findChatReelClip(service(), 'reel-1', { search: (async () => ({ videos: [found('1')], searches: [] })) as never, searchYouTube: searchYouTube as never, watchList: watchList as never, dispatchMake: vi.fn(async () => undefined) })
    expect(searchYouTube).toHaveBeenCalledWith(expect.objectContaining({ topic: 'Rain floods a Dubai Mall car park', operation: 'chat_reel_search' }))
    const watchedAccounts = (m.watch.mock.calls as unknown as Array<[{ account: string }]>).map(([p]) => p.account)
    expect(watchedAccounts).toEqual(expect.arrayContaining(['@acct1', '@ytcreator']))
    expect(watchedAccounts).not.toContain('@lovindubai')
    // The YouTube clip is downloaded (paid): this hunt may, and its slot stretches for the wait (review).
    expect(m.acquire).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ allowYouTube: true }))
    const ytCall = (m.acquire.mock.calls as unknown as Array<[{ url: string }, { youtubeWaitMs?: number }]>).find(([, o]) => o.youtubeWaitMs != null)
    expect(ytCall?.[1].youtubeWaitMs).toBeGreaterThan(200_000)
  })
})

describe('review of #2035 — a clip credited to someone else knows the post it was watched as', () => {
  const ctx = () => ({
    service: service(), reelId: 'reel-1', workspaceId: 'ws-1', requestedBy: 'user-1',
    sink: { service: service(), workspaceId: 'ws-1', actorUserId: 'user-1' },
    blocked: new Set<string>(), brief: {} as never, costRefs: [], reasons: [] as string[], brandRejected: new Set<string>(), tooLarge: new Set<string>(),
    workDirs: [] as string[], timeLeft: () => 400_000, keepWhole: true,
  })
  const poster = { postUrl: 'https://www.instagram.com/p/DezkCi_scAh/', account: '@poster', platform: 'instagram' as const, caption: '' }

  it('credited to the original creator; `picked` is the poster\'s post that was watched', async () => {
    m.acquire.mockResolvedValue({ ok: true, platform: 'instagram', path: '/tmp/x.mp4', bytes: 1000, caption: 'cap', authorHandle: '@poster' })
    m.watch.mockResolvedValue(fitWatch(8))
    const credit = { postUrl: 'https://www.tiktok.com/@maker/video/1', account: '@maker', platform: 'tiktok' as const }
    const watched = await watchCandidate(ctx(), { ...poster, credit }, null, true)
    expect(watched?.video).toMatchObject({ postUrl: credit.postUrl, account: '@maker', platform: 'tiktok' })
    expect(watched?.picked).toEqual({ postUrl: poster.postUrl, account: '@poster', platform: 'instagram' })
  })

  it('no credit, or one naming the same post: no `picked`', async () => {
    m.acquire.mockResolvedValue({ ok: true, platform: 'instagram', path: '/tmp/x.mp4', bytes: 1000, caption: 'cap', authorHandle: '@poster' })
    m.watch.mockResolvedValue(fitWatch(8))
    expect((await watchCandidate(ctx(), poster, null, true))?.picked).toBeUndefined()
    expect((await watchCandidate(ctx(), { ...poster, credit: { postUrl: poster.postUrl, account: '@poster', platform: 'instagram' } }, null, true))?.picked).toBeUndefined()
  })
})

describe('findChatReelClip', () => {
  it('watches the best two, keeps the best FIT on the row (credited to its creator) and hands the make step on', async () => {
    const search = vi.fn(async () => ({ videos: [found('1', { views: 500_000 }), found('2', { views: 400_000 }), found('3')], searches: [] }))
    // By account, not call order (the two are watched at once).
    m.watch.mockImplementation(async (p: { account: string }) => (p.account === '@acct1' ? fitWatch(5, false) : fitWatch(8)))
    const dispatchMake = vi.fn(async () => undefined)
    const out = await findChatReelClip(service(), 'reel-1', { search: search as never, dispatchMake })
    expect(out).toMatchObject({ status: 'found', postUrl: found('2').postUrl })
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ topic: 'Rain floods a Dubai Mall car park', platforms: ['x', 'tiktok'], operation: 'chat_reel_search' }))
    expect(m.watch).toHaveBeenCalledTimes(2)
    // A searched clip must show the story asked for (staging, 9 Oct: an off-story clip was used).
    expect(m.watch).toHaveBeenCalledWith(expect.objectContaining({ brandFit: expect.objectContaining({ brandName: 'Torchlight 10', beat: 'Dubai life', story: 'Rain floods a Dubai Mall car park' }) }))
    const kept = m.updates.at(-1)!
    expect(kept).toMatchObject({ status: 'queued', chat_stage: 'making', source_post_url: found('2').postUrl, account: '@acct2', platform: 'x', window_start: 2, window_end: 30 })
    expect(dispatchMake).toHaveBeenCalledWith('reel-1')
    expect(m.refund).not.toHaveBeenCalled()
  })

  it('ENG-1609 — the search and the watches run inside the reel\'s cost attribution (workspace, user, chat task)', async () => {
    m.row = { ...m.row!, chat_request: { story: 'Rain floods a Dubai Mall car park', taskId: 'task-1' } }
    const seen: unknown[] = []
    m.watch.mockImplementation(async () => { seen.push(currentCostAttribution()); return fitWatch(8) })
    const search = vi.fn(async () => { seen.push(currentCostAttribution()); return { videos: [found('1')], searches: [] } })
    await findChatReelClip(service(), 'reel-1', { search: search as never, dispatchMake: vi.fn(async () => undefined) })
    expect(seen.length).toBeGreaterThanOrEqual(2)
    for (const attribution of seen) expect(attribution).toEqual({ workspaceId: 'ws-1', publisherId: 'user-1', taskId: 'task-1' })
    expect(currentCostAttribution()).toBeNull()
  })

  it('ENG-1196 — a watched Instagram account\'s video of the story is watched first, beside the search\'s best', async () => {
    m.watch.mockImplementation(async () => fitWatch(8))
    const watchList = vi.fn(async (_s: unknown, p: { stories: string[] }) => new Map(p.stories.map((st) => [st, [{ postUrl: 'https://www.instagram.com/reel/ig1/', account: '@lovindubai', platform: 'instagram' as const, caption: 'c', views: 9, likes: 1 }]])))
    await findChatReelClip(service(), 'reel-1', { search: (async () => ({ videos: [found('1')], searches: [] })) as never, watchList: watchList as never, dispatchMake: vi.fn(async () => undefined) })
    expect(watchList).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ workspaceId: 'ws-1', stories: ['Rain floods a Dubai Mall car park'] }))
    const watchedAccounts = (m.watch.mock.calls as unknown as Array<[{ account: string }]>).map(([p]) => p.account)
    expect(watchedAccounts).toContain('@lovindubai')
    // No X/TikTok result at all is not a failure when the watch list had one.
    vi.clearAllMocks()
    m.watch.mockImplementation(async () => fitWatch(8))
    const out = await findChatReelClip(service(), 'reel-1', { search: (async () => { throw new Error('down') }) as never, watchList: watchList as never, dispatchMake: vi.fn(async () => undefined) })
    expect(out.status).not.toBe('failed')
  })

  it('nothing fits: failed with the reasons, and refunded', async () => {
    m.watch.mockResolvedValue(fitWatch(3, false))
    const out = await findChatReelClip(service(), 'reel-1', { search: (async () => ({ videos: [found('1'), found('2')], searches: [] })) as never })
    expect(out).toMatchObject({ status: 'failed', reason: expect.stringMatching(/No clip fit the brand.*advert for a gym/) })
    expect(m.updates.at(-1)).toMatchObject({ status: 'failed' })
    expect(m.refund).toHaveBeenCalledTimes(1)
    // Andre, 15 Oct — and the chat that asked is told, with the reason.
    expect(m.tell).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'reel-1' }), expect.stringMatching(/No clip fit the brand/))
  })

  it('ENG-1229 — a clip whose watch was held for times past its end is not used, and the reason says why', async () => {
    const held = 'The agent\'s timings for this clip ran past the end of the video (it named 443 s in a 285 s clip), so it is not used.'
    m.watch.mockResolvedValue({ ...fitWatch(8), analysis: null, fit: null, held })
    const out = await findChatReelClip(service(), 'reel-1', { search: (async () => ({ videos: [found('1')], searches: [] })) as never })
    expect(out).toMatchObject({ status: 'failed', reason: expect.stringContaining('ran past the end of the video') })
    expect(m.refund).toHaveBeenCalledTimes(1)
  })

  it('nothing found: a plain answer that says how to give a video instead', async () => {
    const out = await findChatReelClip(service(), 'reel-1', { search: (async () => ({ videos: [], searches: [] })) as never })
    expect(out).toMatchObject({ status: 'failed', reason: expect.stringMatching(/Paste a video link/) })
    expect(m.refund).toHaveBeenCalledTimes(1)
  })

  it('a pasted link is used as given (no search), credited to the creator the platform names', async () => {
    m.row = { ...m.row, chat_request: { story: null, postUrl: 'https://www.instagram.com/reel/abc/' } }
    m.acquire.mockResolvedValueOnce({ ok: true, platform: 'instagram', path: '/tmp/i.mp4', bytes: 1000, caption: 'cap', authorHandle: '@creator' })
    m.watch.mockResolvedValueOnce(fitWatch(8))
    const search = vi.fn()
    const out = await findChatReelClip(service(), 'reel-1', { search: search as never })
    expect(out.status).toBe('found')
    expect(search).not.toHaveBeenCalled()
    expect(m.updates.at(-1)).toMatchObject({ account: '@creator', platform: 'instagram' })
    // Andre, 10 Oct: the operator chose it, so it is judged on the hard rules and red lines, not the beat.
    const fit = ((m.watch.mock.calls.at(-1) as unknown[])[0] as { brandFit: { operatorChose?: boolean; story?: string } }).brandFit
    expect(fit.operatorChose).toBe(true)
    expect(fit.story).toBeUndefined()
  })

  it('ENG-1294 — a pasted clip keeps its own graphics (never dropped or cropped for them); a searched one is still dropped (Andre, 14 Oct)', async () => {
    const banner = { kind: 'graphic', top: 0.4, bottom: 0.6, from_seconds: null, to_seconds: null }
    // ENG-1317 — its own words on screen too (staging, 15 Oct: an app demo's typed prompt read as "captions").
    const caption = { kind: 'captions', top: 0.45, bottom: 0.55, from_seconds: null, to_seconds: null }
    const withBanner = () => { const w = fitWatch(8); return { ...w, analysis: { ...w.analysis, clutter: [banner, caption] } } }
    m.row = { ...m.row, chat_request: { story: null, postUrl: 'https://www.instagram.com/reel/abc/' } }
    m.acquire.mockResolvedValueOnce({ ok: true, platform: 'instagram', path: '/tmp/i.mp4', bytes: 1000, caption: 'cap', authorHandle: '@creator' })
    m.watch.mockResolvedValueOnce(withBanner())
    expect((await findChatReelClip(service(), 'reel-1', { search: vi.fn() as never })).status).toBe('found')
    const analysis = (m.updates.find((u) => u.analysis) as { analysis: { clutter: unknown[]; graphics_kept?: boolean; clean_plan?: unknown } }).analysis
    // ENG-1442 — its own banner is dropped from the list; its captions stay, so our subtitles stay off for it.
    expect(analysis.clutter).toEqual([caption])
    expect(analysis.graphics_kept).toBe(true)
    expect(analysis.clean_plan).toBeUndefined()
    // ENG-1442 — marked pasted, so its reel cover keeps its own captions.
    expect((analysis as { pasted?: boolean }).pasted).toBe(true)
    // The same banner on a clip the search found: dropped, as before.
    vi.clearAllMocks()
    m.updates = []
    m.row = { ...m.row, chat_request: { story: 'Rain floods a Dubai Mall car park' } }
    // ENG-1322 — its own banner is not clutter any more; ENG-1442 — nor is the caption bar across the
    // middle. Another outlet's logo bar there still drops it.
    const logoBar = { kind: 'outlet_logo', top: 0.45, bottom: 0.55, from_seconds: null, to_seconds: null }
    m.watch.mockResolvedValue({ ...withBanner(), analysis: { ...withBanner().analysis, clutter: [banner, caption, logoBar] } })
    const out = await findChatReelClip(service(), 'reel-1', { search: vi.fn(async () => ({ videos: [found('1')] })) as never, watchList: vi.fn(async () => new Map()) as never })
    // ENG-1617 (Andre, 24 Oct) — a searched repost with no clean original is not used.
    expect(out).toMatchObject({ status: 'failed', reason: expect.stringMatching(/repost, and its clean original could not be found/) })
  })

  it('ENG-1442 — a searched clip with captions burned in is used as it is, the captions kept for our subtitles to stay off (Andre, 19 Oct)', async () => {
    const caption = { kind: 'captions', top: 0.45, bottom: 0.55, from_seconds: null, to_seconds: null }
    m.row = { ...m.row, chat_request: { story: 'Rain floods a Dubai Mall car park' } }
    m.watch.mockResolvedValue((() => { const w = fitWatch(8); return { ...w, analysis: { ...w.analysis, clutter: [caption] } } })())
    const out = await findChatReelClip(service(), 'reel-1', { search: vi.fn(async () => ({ videos: [found('1')] })) as never, watchList: vi.fn(async () => new Map()) as never })
    expect(out.status).toBe('found')
    const analysis = (m.updates.find((u) => u.analysis) as { analysis: { clutter: unknown[]; graphics_kept?: boolean; clean_plan?: unknown } }).analysis
    expect(analysis.clutter).toEqual([caption])
    expect(analysis.clean_plan).toBeUndefined()
    expect(analysis.graphics_kept).toBeUndefined()
    // A searched clip is ours: its cover is cleaned as before.
    expect((analysis as { pasted?: boolean }).pasted).toBeUndefined()
  })

  it('ENG-1317 — a pasted clip is never dropped: another outlet\'s logo that cannot be cropped stays, flagged', async () => {
    const logo = { kind: 'outlet_logo', top: 0.4, bottom: 0.6, from_seconds: null, to_seconds: null }
    m.row = { ...m.row, chat_request: { story: null, postUrl: 'https://www.instagram.com/reel/abc/' } }
    m.acquire.mockResolvedValueOnce({ ok: true, platform: 'instagram', path: '/tmp/i.mp4', bytes: 1000, caption: 'cap', authorHandle: '@creator' })
    m.watch.mockResolvedValueOnce((() => { const w = fitWatch(8); return { ...w, analysis: { ...w.analysis, clutter: [logo] } } })())
    expect((await findChatReelClip(service(), 'reel-1', { search: vi.fn() as never })).status).toBe('found')
    const analysis = (m.updates.find((u) => u.analysis) as { analysis: { clutter: unknown[]; graphics_kept?: boolean; clean_plan?: unknown } }).analysis
    expect(analysis.clutter).toEqual([logo])
    expect(analysis.graphics_kept).toBe(true)
    expect(analysis.clean_plan).toBeUndefined()
  })

  it('review: a pasted link from an account on the never-repost list is not used', async () => {
    m.row = { ...m.row, chat_request: { story: null, postUrl: 'https://www.instagram.com/reel/abc/' } }
    m.blocked = new Set(['instagram:@creator'])
    m.acquire.mockResolvedValueOnce({ ok: true, platform: 'instagram', path: '/tmp/i.mp4', bytes: 1000, caption: 'cap', authorHandle: '@creator' })
    const out = await findChatReelClip(service(), 'reel-1', { search: vi.fn() as never })
    expect(out).toMatchObject({ status: 'failed', reason: expect.stringMatching(/never-repost list/) })
    expect(m.watch).not.toHaveBeenCalled()
    expect(m.refund).toHaveBeenCalledTimes(1)
  })

  it('ENG-1183 — a roundup: each story searched, its best clip kept; a story with none is left out (and said)', async () => {
    m.row = { ...m.row, chat_request: { story: 'a | b | c', stories: ['Garden reopens', 'Metro opens', 'Quiet story'] } }
    const search = vi.fn(async ({ topic }: { topic: string }) => ({ videos: topic === 'Quiet story' ? [] : [found(topic === 'Garden reopens' ? '1' : '2')], searches: [] }))
    m.watch.mockResolvedValue(fitWatch(8))
    const dispatchMake = vi.fn(async () => undefined)
    const out = await findChatReelClip(service(), 'reel-1', { search: search as never, dispatchMake })
    expect(out.status).toBe('found')
    expect(search).toHaveBeenCalledTimes(3)
    // Each story's clips are judged against THAT story.
    const judgedFor = (m.watch.mock.calls as unknown as Array<[{ brandFit: { story?: string } }]>).map(([p]) => p.brandFit.story)
    expect(judgedFor.length).toBeGreaterThan(0)
    for (const story of judgedFor) expect(['Garden reopens', 'Metro opens', 'Quiet story']).toContain(story)
    const kept = m.updates.at(-1)!.chat_request as { roundup_clips: Array<{ story: string; account: string }>; left_out: Array<{ story: string; reason: string }> }
    expect(kept.roundup_clips.map((c) => c.story)).toEqual(['Garden reopens', 'Metro opens'])
    expect(kept.left_out).toEqual([{ story: 'Quiet story', reason: 'no recent video from a credible account' }])
    expect(dispatchMake).toHaveBeenCalled()
  })

  it('ENG-1442 — a roundup clip showing captions burned in is used with ours off over it; one without them keeps ours', async () => {
    m.row = { ...m.row, chat_request: { story: 'a | b', stories: ['Garden reopens', 'Metro opens'] } }
    const search = vi.fn(async ({ topic }: { topic: string }) => ({ videos: [found(topic === 'Garden reopens' ? '1' : '2')], searches: [] }))
    const captions = { kind: 'captions', top: 0.75, bottom: 0.85, from_seconds: null, to_seconds: null }
    const watched = (clutter: unknown[]) => { const w = fitWatch(8); return { ...w, analysis: { ...w.analysis, clutter } } }
    m.watch.mockResolvedValueOnce(watched([captions])).mockResolvedValue(watched([]))
    expect((await findChatReelClip(service(), 'reel-1', { search: search as never, dispatchMake: vi.fn(async () => undefined) })).status).toBe('found')
    const kept = m.updates.at(-1)!.chat_request as { roundup_clips: Array<{ story: string; ownSubtitles?: boolean; crop: unknown }> }
    expect(kept.roundup_clips).toHaveLength(2)
    const withCaptions = kept.roundup_clips.filter((c) => c.ownSubtitles)
    expect(withCaptions).toHaveLength(1)
    // Used as it is: not cropped for them.
    expect(withCaptions[0].crop).toBeNull()
    expect(kept.roundup_clips.filter((c) => !c.ownSubtitles)).toHaveLength(1)
  })

  it('ENG-1183 — fewer than two usable stories: no roundup, refunded, and it says what to do instead', async () => {
    m.row = { ...m.row, chat_request: { story: 'a | b', stories: ['Garden reopens', 'Quiet story'] } }
    const search = vi.fn(async ({ topic }: { topic: string }) => ({ videos: topic === 'Quiet story' ? [] : [found('1')], searches: [] }))
    m.watch.mockResolvedValue(fitWatch(8))
    const out = await findChatReelClip(service(), 'reel-1', { search: search as never })
    expect(out).toMatchObject({ status: 'failed', reason: expect.stringMatching(/Fewer than two.*separate reels/) })
    expect(m.refund).toHaveBeenCalledTimes(1)
  })

  describe('ENG-1230 — a clip over the video bucket\'s 50 MB limit', () => {
    const pasted = 'https://x.com/Nafees_22/status/2108399972819632200'
    const longWatch = () => ({
      ...fitWatch(8),
      window: { startSeconds: 200, endSeconds: 230, reason: 'r', trimChecked: true, adjustments: [] },
      analysis: { story_point: 's', keepClear: [], clutter: [], main_action_seconds: 215, sentence_end_seconds: [120, 229.5] },
    })
    beforeEach(() => {
      m.row = { ...m.row, chat_request: { story: null, postUrl: pasted } }
      m.probe.mockResolvedValue({ durationSeconds: 285, width: 960, height: 720, hasAudio: true })
      m.acquire.mockResolvedValue({ ok: true, platform: 'x', path: '/tmp/x.mp4', bytes: 62_893_481, caption: 'cap', authorHandle: '@Nafees_22' })
      m.watch.mockResolvedValue(longWatch())
    })
    afterEach(() => {
      m.probe.mockResolvedValue({ durationSeconds: 40, width: 1080, height: 1920, hasAudio: true })
      m.watch.mockReset()
    })

    it('is kept as a smaller copy cut to its window: the row\'s times are the copy\'s, and the cut is recorded', async () => {
      m.keep.mockResolvedValueOnce({ kept: { source_storage_path: 'u/cut.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/cut.mp4' }, cut: { fromSeconds: 170, seconds: 90, originalSeconds: 285, width: 640, height: 480 }, path: '/tmp/x.mp4.kept.mp4' })
      const out = await findChatReelClip(service(), 'reel-1', { search: vi.fn() as never, dispatchMake: vi.fn(async () => undefined) })
      expect(out.status).toBe('found')
      // The keep is given the chosen window, so it can cut to it.
      // ENG-1600 — and the frame's pixels, so a full-HD copy is costed at a server's pace (ENG-1463).
      expect((m.keep.mock.calls[0] as unknown[])[4]).toMatchObject({ durationSeconds: 285, pixels: 960 * 720, window: { startSeconds: 200, endSeconds: 230 } })
      const row = m.updates.at(-1)!
      // ENG-1600 — and its frame is the copy's own (a smaller copy is not the source's size).
      expect(row).toMatchObject({ status: 'queued', source_storage_path: 'u/cut.mp4', source_seconds: 90, source_width: 640, source_height: 480, window_start: 30, window_end: 60 })
      // The cover's moment and the sentence ends move with it; a sentence end the cut left out is dropped.
      expect(row.analysis).toMatchObject({ main_action_seconds: 45, sentence_end_seconds: [59.5], kept_cut: { from_seconds: 170, seconds: 90, original_seconds: 285 } })
    })

    it('ENG-1600 — that cannot be kept before the reel is still used: handed on unkept, on its own timeline, to be kept (720p) once the reel is made', async () => {
      // Production, 22 Oct: @DXBMediaOffice's 85.7 s full-HD clip was dropped as "too large to store".
      m.keep.mockResolvedValueOnce({ kept: null, why: 'too_large' })
      const dispatchMake = vi.fn(async () => undefined)
      const out = await findChatReelClip(service(), 'reel-1', { search: vi.fn() as never, dispatchMake })
      expect(out).toMatchObject({ status: 'found', postUrl: pasted })
      const row = m.updates.at(-1)!
      expect(row).toMatchObject({ status: 'queued', chat_stage: 'making', source_post_url: pasted, account: '@Nafees_22', source_seconds: 285, window_start: 200, window_end: 230 })
      expect(row).not.toHaveProperty('source_storage_path')
      // Nothing was cut: the times are the clip's own, and the make step knows to download it again.
      expect(row.analysis).toMatchObject({ main_action_seconds: 215, sentence_end_seconds: [120, 229.5], keep_after_reel: true })
      expect(row.analysis).not.toHaveProperty('kept_cut')
      expect(dispatchMake).toHaveBeenCalledWith('reel-1')
      expect(m.refund).not.toHaveBeenCalled()
    })

    it('that could not be kept for another reason: the reason is plain and true, never "No clip fit the brand"', async () => {
      m.keep.mockResolvedValueOnce({ kept: null, why: 'failed' })
      const out = await findChatReelClip(service(), 'reel-1', { search: vi.fn() as never })
      expect(out).toMatchObject({ status: 'failed', reason: 'No clip could be used. @Nafees_22: the clip could not be kept.' })
      expect((out as { reason: string }).reason).not.toMatch(/fit the brand/)
      expect(m.refund).toHaveBeenCalledTimes(1)
    })

    it('a roundup story whose clip is too large says so', async () => {
      m.row = { ...m.row, chat_request: { story: 'a | b', stories: ['Garden reopens', 'Metro opens', 'Big story'] } }
      const search = vi.fn(async ({ topic }: { topic: string }) => ({ videos: [found(topic === 'Garden reopens' ? '1' : topic === 'Metro opens' ? '2' : '3')], searches: [] }))
      // One clip per story, watched at once: whichever is kept third is the one too large.
      const ok = { kept: { source_storage_path: 'u/k.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/k.mp4' }, cut: null, path: '/tmp/x.mp4' }
      m.keep.mockResolvedValueOnce(ok).mockResolvedValueOnce(ok).mockResolvedValueOnce({ kept: null, why: 'too_large' })
      const out = await findChatReelClip(service(), 'reel-1', { search: search as never, dispatchMake: vi.fn(async () => undefined) })
      expect(out.status).toBe('found')
      const kept = m.updates.at(-1)!.chat_request as { left_out: Array<{ story: string; reason: string }> }
      expect(kept.left_out).toEqual([{ story: expect.any(String), reason: 'its video is too large to store' }])
      // A roundup's clips are not kept after the reel: a large one's copy is the smaller one (at most
      // 720 px on its shorter side; this 960×720 clip already is), costed for that frame (ENG-1600,
      // staging 22 Oct: a full-HD copy was started and killed).
      for (const call of m.keep.mock.calls) {
        expect((call as unknown[])[4]).toMatchObject({ pixels: Math.round(960 * 720 * 1.25) })
        expect((call as unknown[])[4]).not.toHaveProperty('shortSide')
      }
    })
  })

  it('ENG-1600 — a large full-HD roundup clip is kept as the 720 px copy, costed for that frame, and the clip reports the copy\'s size', async () => {
    m.row = { ...m.row, chat_request: { story: 'a | b', stories: ['Garden reopens', 'Metro opens'] } }
    m.probe.mockResolvedValue({ durationSeconds: 85.4, width: 1920, height: 1080, hasAudio: true })
    m.acquire.mockResolvedValue({ ok: true, platform: 'x', path: '/tmp/x.mp4', bytes: 56_532_141, caption: 'cap' })
    m.watch.mockResolvedValue(fitWatch(8))
    // The copy's frame could not be read: the size ffmpeg gives it is used.
    const copied = { kept: { source_storage_path: 'u/k.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/k.mp4' }, cut: { fromSeconds: 0, seconds: 60, originalSeconds: 85.4 }, path: '/tmp/x.mp4.kept.mp4' }
    m.keep.mockResolvedValueOnce(copied).mockResolvedValueOnce(copied)
    const search = vi.fn(async ({ topic }: { topic: string }) => ({ videos: [found(topic === 'Garden reopens' ? '1' : '2')], searches: [] }))
    try {
      const out = await findChatReelClip(service(), 'reel-1', { search: search as never, dispatchMake: vi.fn(async () => undefined) })
      expect(out.status).toBe('found')
      for (const call of m.keep.mock.calls) expect((call as unknown[])[4]).toMatchObject({ shortSide: 720, pixels: Math.round(1280 * 720 * 1.25) })
      const clips = (m.updates.at(-1)!.chat_request as { roundup_clips: Array<{ width: number; height: number }> }).roundup_clips
      expect(clips.map((c) => [c.width, c.height])).toEqual([[1280, 720], [1280, 720]])
    } finally {
      m.probe.mockResolvedValue({ durationSeconds: 40, width: 1080, height: 1920, hasAudio: true })
      m.watch.mockReset()
    }
  })

  describe('ENG-1617 — the cleanest copy first (Andre, 23 Oct)', () => {
    const logo = { kind: 'outlet_logo', top: 0.02, bottom: 0.1, left: 0.02, right: 0.2, from_seconds: null, to_seconds: null }
    const captions = { kind: 'captions', top: 0.8, bottom: 0.9, left: 0, right: 1, from_seconds: null, to_seconds: null }
    const withClutter = (clutter: unknown[]) => ({ ...fitWatch(8), analysis: { ...fitWatch(8).analysis, clutter } })
    const copied = {
      copy: { postUrl: 'https://www.youtube.com/shorts/yyyyyyyyyy1', account: '@reup', platform: 'youtube', path: '/tmp/copy.mp4', bytes: 900, caption: 'clean caption', creditAccount: '@creator', creditPostUrl: 'https://www.youtube.com/shorts/yyyyyyyyyy1', creditPlatform: 'youtube' },
      probed: { durationSeconds: 28, width: 1080, height: 1920 },
      window: { startSeconds: 1, endSeconds: 26, reason: 'copy', trimChecked: true, adjustments: [] },
      analysis: { story_point: 's', keepClear: [], clutter: [], sentence_end_seconds: [] },
      plan: { kind: 'clean' },
    }

    it('a clip with another outlet\'s logo is searched for; a clean copy replaces it, credited to the original creator, with the plan line', async () => {
      m.watch.mockResolvedValue(withClutter([logo]))
      m.copy.mockResolvedValueOnce(copied)
      const out = await findChatReelClip(service(), 'reel-1', { search: (async () => ({ videos: [found('1')], searches: [] })) as never, dispatchMake: vi.fn(async () => undefined) })
      expect(out.status).toBe('found')
      const params = m.copy.mock.calls[0][0] as { searchOperation: string; timeLeft: () => number; original: { postUrl: string; width: number } }
      expect(params).toMatchObject({ searchOperation: 'chat_reel_search', original: { postUrl: found('1').postUrl, width: 1080 } })
      // The find slot stretches to 420 s for the hunt (the route allows 450 s).
      expect(params.timeLeft()).toBeGreaterThan(300_000)
      // The copy's file is kept, not the cluttered download.
      expect(m.keep).toHaveBeenCalledWith(expect.anything(), 'user-1', expect.any(String), '/tmp/copy.mp4', expect.objectContaining({ durationSeconds: 28 }))
      expect(m.updates.at(-1)).toMatchObject({
        source_post_url: 'https://www.youtube.com/shorts/yyyyyyyyyy1', account: '@creator', platform: 'youtube', source_seconds: 28, window_start: 1, window_end: 26,
        analysis: { clean_copy: { post_url: 'https://www.youtube.com/shorts/yyyyyyyyyy1', platform: 'youtube', note: "Using a clean copy from YouTube (@reup, credited to @creator). The first copy found had another outlet's logo on it." } },
      })
      expect(m.updates.at(-1)!.analysis).not.toHaveProperty('clean_plan')
    })

    it('a pasted link with a reposter\'s captions: a cleaner copy of the same clip is looked for and used', async () => {
      m.row = { ...m.row!, chat_request: { story: null, postUrl: 'https://www.instagram.com/reel/abc/' } }
      m.acquire.mockResolvedValue({ ok: true, platform: 'instagram', path: '/tmp/x.mp4', bytes: 1000, caption: 'cap', authorHandle: '@lovindubai' })
      m.watch.mockResolvedValue(withClutter([captions]))
      m.copy.mockResolvedValueOnce({ ...copied, copy: { ...copied.copy, platform: 'x', postUrl: 'https://x.com/creator/status/1111111111111111111', account: '@creator', creditPlatform: 'x', creditPostUrl: 'https://x.com/creator/status/1111111111111111111' } })
      await findChatReelClip(service(), 'reel-1', { dispatchMake: vi.fn(async () => undefined) })
      expect(m.copy).toHaveBeenCalledTimes(1)
      expect(m.updates.at(-1)).toMatchObject({
        account: '@creator', platform: 'x',
        analysis: { pasted: true, clean_copy: { note: 'Using a clean copy from X (@creator). The copy you sent had captions burned in.' } },
      })
    })

    it('ENG-1617 (Andre, 24 Oct) — no clean original of a searched repost: not used; a pasted one keeps today\'s clean-up', async () => {
      m.watch.mockResolvedValue(withClutter([logo]))
      const out = await findChatReelClip(service(), 'reel-1', { search: (async () => ({ videos: [found('1')], searches: [] })) as never, dispatchMake: vi.fn(async () => undefined) })
      expect(m.copy).toHaveBeenCalledTimes(1)
      expect(out).toMatchObject({ status: 'failed', reason: expect.stringMatching(/repost, and its clean original could not be found/) })
      vi.clearAllMocks()
      m.updates = []
      m.row = { ...m.row!, chat_request: { story: null, postUrl: 'https://www.instagram.com/reel/abc/' } }
      m.acquire.mockResolvedValue({ ok: true, platform: 'instagram', path: '/tmp/x.mp4', bytes: 1000, caption: 'cap', authorHandle: '@lovindubai' })
      m.watch.mockResolvedValue(withClutter([logo]))
      expect((await findChatReelClip(service(), 'reel-1', { dispatchMake: vi.fn(async () => undefined) })).status).toBe('found')
      expect(m.updates.at(-1)).toMatchObject({ analysis: { clean_plan: { kind: 'blur' } } })
      expect(m.updates.at(-1)!.analysis).not.toHaveProperty('clean_copy')
    })

    it('review: when the first two are reposts with no clean original, the next two are watched', async () => {
      m.watch.mockImplementation(async (p: { account: string }) => (['@acct1', '@acct2'].includes(p.account) ? withClutter([logo]) : fitWatch(8)))
      const out = await findChatReelClip(service(), 'reel-1', { search: (async () => ({ videos: [found('1', { views: 900_000 }), found('2', { views: 800_000 }), found('3', { views: 700_000 }), found('4', { views: 600_000 })], searches: [] })) as never, dispatchMake: vi.fn(async () => undefined) })
      expect(out.status).toBe('found')
      const watchedAccounts = (m.watch.mock.calls as unknown as Array<[{ account: string }]>).map(([p]) => p.account)
      expect(watchedAccounts).toEqual(expect.arrayContaining(['@acct1', '@acct2', '@acct3', '@acct4']))
      expect(m.updates.at(-1)).toMatchObject({ account: '@acct3' })
    })

    it('review: a copy that cannot be kept falls back to the pasted original, cleaned up as before', async () => {
      m.row = { ...m.row!, chat_request: { story: null, postUrl: 'https://www.instagram.com/reel/abc/' } }
      m.acquire.mockResolvedValue({ ok: true, platform: 'instagram', path: '/tmp/x.mp4', bytes: 1000, caption: 'cap', authorHandle: '@lovindubai' })
      m.watch.mockResolvedValue(withClutter([logo]))
      m.copy.mockResolvedValueOnce(copied)
      m.keep.mockResolvedValueOnce({ kept: null, why: 'failed', cut: null })
      const out = await findChatReelClip(service(), 'reel-1', { dispatchMake: vi.fn(async () => undefined) })
      expect(out.status).toBe('found')
      expect((m.keep.mock.calls as unknown[][]).map((c) => c[3])).toEqual(['/tmp/copy.mp4', '/tmp/x.mp4'])
      expect(m.updates.at(-1)).toMatchObject({ analysis: { clean_plan: { kind: 'blur' } } })
      expect(m.updates.at(-1)!.analysis).not.toHaveProperty('clean_copy')
    })

    it('a clean clip is never searched for', async () => {
      m.watch.mockResolvedValue(fitWatch(8))
      await findChatReelClip(service(), 'reel-1', { search: (async () => ({ videos: [found('1')], searches: [] })) as never, dispatchMake: vi.fn(async () => undefined) })
      expect(m.copy).not.toHaveBeenCalled()
    })
  })

  it('another slot has it: nothing happens', async () => {
    m.row = null
    expect(await findChatReelClip(service(), 'reel-1')).toEqual({ status: 'not_claimed', reelId: 'reel-1' })
  })
})
