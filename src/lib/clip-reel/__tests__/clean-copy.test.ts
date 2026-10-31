// @vitest-environment node
/**
 * ENG-1173 — always the cleanest copy: a clean copy of the SAME footage replaces a cluttered one and
 * the earliest poster is credited; otherwise crop a top or bottom band (never a face, never most of
 * the picture), or start after opening clutter; otherwise drop, with the reason.
 */
import { describe, expect, it, vi } from 'vitest'

const frames = vi.hoisted(() => ({ fail: false }))
vi.mock('../compose-seventy-thirty', async (orig) => ({
  ...(await orig<typeof import('../compose-seventy-thirty')>()),
  extractClipFrame: async () => (frames.fail ? null : Buffer.from('png')),
  probeMedia: async () => ({ durationSeconds: 31, width: 1080, height: 1920, hasAudio: true }),
}))
vi.mock('sharp', () => ({ default: () => ({ resize: () => ({ jpeg: () => ({ toBuffer: async () => Buffer.from('jpg') }) }) }) }))
vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: async () => ({ recorded: true }) }))

import { type CopyHuntReport, CLEAN_COPY_MIN_SHORT_SIDE, REPOST_FALLBACK_NOTE, creditedHandles, frameRelation, isRepost, isRepostFallback, repostCreditedHandles, postedAtOfUrl, spreadTimes, COPY_SEARCH_HOURS, MAX_COPIES_COMPARED, cleanClipFilter, cleanCopyNote, copySearchQuery, findCleanCopy, pickCleanCopy, planAroundClutter, planPatches, rankCopies, shiftBands, wantsCleanCopy, withoutPatched } from '../clean-copy'

const WINDOW = { startSeconds: 2, endSeconds: 30 }
// A wide bar of another outlet's branding across the bottom (ENG-1442: captions no longer count).
const bar = { kind: 'outlet_logo' as const, top: 0.8, bottom: 0.9, left: 0, right: 1, from_seconds: null, to_seconds: null }
const captions = { kind: 'captions' as const, top: 0.8, bottom: 0.9, left: 0, right: 1, from_seconds: null, to_seconds: null }

describe('planAroundClutter', () => {
  it('nothing in the window is clean', () => {
    expect(planAroundClutter([], [], WINDOW, 40)).toEqual({ kind: 'clean' })
    expect(planAroundClutter([{ ...bar, from_seconds: 35, to_seconds: 40 }], [], WINDOW, 40)).toEqual({ kind: 'clean' })
  })

  it('a bar at the bottom is cropped off when no face is in it', () => {
    const plan = planAroundClutter([bar], [{ top: 0.2, bottom: 0.6, kind: 'face' }], WINDOW, 40)
    expect(plan).toMatchObject({ kind: 'crop', top: 0, bottom: 0.22, note: "Cropped to remove another outlet's logo on it." })
  })

  it('a logo at the top and a bar at the bottom: both cropped', () => {
    expect(planAroundClutter([bar, { kind: 'outlet_logo', top: 0.02, bottom: 0.1, left: 0, right: 1, from_seconds: null, to_seconds: null }], [], WINDOW, 40))
      .toMatchObject({ kind: 'crop', top: 0.12, bottom: 0.22 })
  })

  it('a face inside the band to crop, clutter mid-frame, or too much lost: dropped with the reason', () => {
    expect(planAroundClutter([bar], [{ top: 0.6, bottom: 0.85, kind: 'face' }], WINDOW, 40)).toEqual({ kind: 'drop', reason: "Dropped: another outlet's logo on it, and no clean copy was found." })
    expect(planAroundClutter([{ ...bar, top: 0.4, bottom: 0.55 }], [], WINDOW, 40)).toMatchObject({ kind: 'drop', reason: expect.stringMatching(/another outlet's logo/) })
    expect(planAroundClutter([{ ...bar, top: 0.72 }, { kind: 'watermark', top: 0, bottom: 0.25, left: 0, right: 1, from_seconds: null, to_seconds: null }], [], WINDOW, 40)).toMatchObject({ kind: 'drop' })
  })

  it('review: clutter that appears MID-way is not "opening" clutter (never a 30-second cut)', () => {
    expect(planAroundClutter([{ ...bar, top: 0.4, bottom: 0.6, from_seconds: 20, to_seconds: 25 }], [], { startSeconds: 0, endSeconds: 60 }, 60)).toMatchObject({ kind: 'drop' })
  })

  it('review: a band reaching the crop limit is not cut flush; the drop names what blocked it', () => {
    expect(planAroundClutter([{ ...bar, top: 0.71, bottom: 0.9 }], [], WINDOW, 40)).toEqual({ kind: 'drop', reason: "Dropped: another outlet's logo on it, and no clean copy was found." })
    expect(planAroundClutter([bar, { kind: 'outlet_logo', top: 0.45, bottom: 0.5, left: 0, right: 1, from_seconds: null, to_seconds: null }], [], WINDOW, 40)).toMatchObject({ reason: expect.stringMatching(/another outlet's logo/) })
  })

  it('clutter only in the opening seconds: the reel starts after it', () => {
    expect(planAroundClutter([{ ...bar, top: 0.4, bottom: 0.6, from_seconds: 0, to_seconds: 5 }], [], WINDOW, 40)).toEqual({ kind: 'trim', startSeconds: 5.3, note: 'Starts after the clutter in the opening seconds.' })
  })

  it('opening clutter that leaves too little after it is not trimmed away', () => {
    expect(planAroundClutter([{ ...bar, top: 0.4, bottom: 0.6, from_seconds: 0, to_seconds: 20 }], [], WINDOW, 40)).toMatchObject({ kind: 'drop' })
  })

  it('ENG-1442 — captions burned in never crop, trim, blur or drop a clip (Andre, 19 Oct: used as they are, ours off)', () => {
    // Production, 10–19 Oct: A47 social posts' @lovindubai / @khaleejtimes / @timeoutdubai clips were
    // dropped "captions burned in, and no clean copy was found" — 16 in ten days.
    expect(planAroundClutter([captions], [{ top: 0.6, bottom: 0.85, kind: 'face' }], WINDOW, 40)).toEqual({ kind: 'clean' })
    expect(planAroundClutter([{ ...captions, top: 0.4, bottom: 0.55 }], [], WINDOW, 40)).toEqual({ kind: 'clean' })
    expect(planAroundClutter([{ ...captions, top: 0.05, bottom: 0.3, left: 0.1, right: 0.6 }], [], WINDOW, 40)).toEqual({ kind: 'clean' })
    expect(planAroundClutter([{ ...captions, top: 0.4, bottom: 0.6, from_seconds: 0, to_seconds: 5 }], [], WINDOW, 40)).toEqual({ kind: 'clean' })
    // Another outlet's logo beside them is still handled as before (blurred here); the captions stay.
    const logo = { kind: 'outlet_logo' as const, top: 0.03, bottom: 0.11, left: 0.04, right: 0.2, from_seconds: null, to_seconds: null }
    expect(planAroundClutter([{ ...captions, top: 0.4, bottom: 0.55 }, logo], [], WINDOW, 40)).toEqual({ kind: 'blur', patches: [{ left: 0.04, top: 0.03, right: 0.2, bottom: 0.11, from_seconds: null, to_seconds: null }], note: "Blurred another outlet's logo on it where it sits." })
    // ...and a watermark bar across the middle still drops it.
    expect(planAroundClutter([captions, { kind: 'watermark', top: 0.4, bottom: 0.55, left: 0, right: 1, from_seconds: null, to_seconds: null }], [], WINDOW, 40)).toEqual({ kind: 'drop', reason: 'Dropped: a watermark on it, and no clean copy was found.' })
  })

  it('ENG-1322 — the creator\'s own graphics are never clutter (Andre, 15 Oct)', () => {
    expect(planAroundClutter([{ kind: 'graphic', top: 0.4, bottom: 0.6, left: 0, right: 1, from_seconds: null, to_seconds: null }], [], WINDOW, 40)).toEqual({ kind: 'clean' })
  })

  it('ENG-1322 — a corner logo or watermark is blurred where it sits, the frame kept whole', () => {
    const tiktok = { kind: 'watermark' as const, top: 0.86, bottom: 0.94, left: 0.62, right: 0.95, from_seconds: 4, to_seconds: 30 }
    expect(planAroundClutter([tiktok], [{ top: 0.3, bottom: 0.9, kind: 'face' }], WINDOW, 40)).toEqual({ kind: 'blur', patches: [{ left: 0.62, top: 0.86, right: 0.95, bottom: 0.94, from_seconds: 4, to_seconds: 30 }], note: 'Blurred a watermark on it where it sits.' })
    // With a bar cropped off the bottom, a mark in the kept picture is still blurred.
    const logo = { kind: 'outlet_logo' as const, top: 0.03, bottom: 0.11, left: 0.04, right: 0.2, from_seconds: null, to_seconds: null }
    expect(planAroundClutter([bar, logo], [], WINDOW, 40)).toMatchObject({ kind: 'crop', bottom: 0.22, patches: [{ left: 0.04, top: 0.03 }] })
    // A mark too big to be a logo is not blurred: the clip is not used.
    expect(planAroundClutter([{ ...logo, top: 0.2, bottom: 0.7, left: 0.1, right: 0.5 }], [], WINDOW, 40)).toMatchObject({ kind: 'drop', reason: expect.stringMatching(/another outlet's logo/) })
  })
})

describe('the bands the layout avoids follow the crop', () => {
  it('are re-expressed in the cropped frame, and dropped when cropped away', () => {
    expect(shiftBands([{ top: 0.2, bottom: 0.6, kind: 'face' }, { top: 0.8, bottom: 0.9, kind: 'text' }], { top: 0, bottom: 0.22 }))
      .toEqual([{ top: 0.2 / 0.78, bottom: 0.6 / 0.78, kind: 'face' }, { top: 0.8 / 0.78, bottom: 1, kind: 'text' }].filter((b) => b.bottom > b.top))
  })
})

describe('copySearchQuery', () => {
  it('distinctive words from the story and the caption, no links, handles or filler', () => {
    expect(copySearchQuery('WATCH: rain floods #Dubai Mall car park https://t.co/x @gulfnews', 'Rain floods a Dubai Mall car park')).toBe('rain floods dubai mall car park')
  })
})

describe('findCleanCopy', () => {
  const original = { postUrl: 'https://www.instagram.com/reel/orig/', account: '@cluttered', platform: 'instagram' as const, postedAt: '2026-10-09T03:00:00.000Z', path: '/tmp/o.mp4', durationSeconds: 30, caption: 'Rain floods Dubai Mall car park', storyPoint: 'Rain floods a car park' }
  const copy = (id: string, extra: Record<string, unknown> = {}) => ({
    platform: 'x', postUrl: `https://x.com/acct${id}/status/${id.padStart(19, '1')}`, account: `@acct${id}`, caption: 'c', postedAt: '2026-10-09T01:00:00.000Z',
    views: 50_000, likes: 1, comments: 1, followers: 1, verified: false, durationSeconds: 31, width: 1080, height: 1920, ...extra,
  })
  const base = () => ({
    service: {} as never, workspaceId: 'ws-1', actorUserId: 'owner-1', original, workDir: '/tmp/clean-copy-test', timeLeft: () => 280_000, costRefs: [] as never[],
    acquire: vi.fn(async () => ({ ok: true, path: '/tmp/c.mp4', bytes: 10, caption: 'copy caption' })) as never,
    searchYouTube: vi.fn(async () => []) as never,
    neverRepost: vi.fn(async () => new Set<string>()) as never,
    shortQueries: vi.fn(async () => []) as never,
    lens: vi.fn(async () => []) as never,
  })
  const verdict = (same: boolean, clutter: boolean) => ({ content: JSON.stringify({ same_footage: same, copy_has_clutter: clutter, clutter: '' }), finishReason: 'stop', requestId: 'gen-c', costUsd: 0.001 })

  it('a clean copy of the same footage is returned, credited to the EARLIEST poster', async () => {
    const params = { ...base(), search: vi.fn(async () => ({ videos: [copy('1')], searches: [] })) as never, compare: vi.fn(async () => verdict(true, false)) as never }
    const found = await findCleanCopy(params)
    expect(found).toMatchObject({ postUrl: copy('1').postUrl, account: '@acct1', creditAccount: '@acct1', creditPlatform: 'x' })
    expect(params.costRefs).toEqual([{ provider: 'openrouter', externalId: 'gen-c', costUsd: 0.001, recorded: true }])
  })

  it('review: an UNDATED original keeps the credit (a dated re-upload is no proof it came first)', async () => {
    const params = { ...base(), original: { ...original, postedAt: null }, search: vi.fn(async () => ({ videos: [copy('1')], searches: [] })) as never, compare: vi.fn(async () => verdict(true, false)) as never }
    expect(await findCleanCopy(params)).toMatchObject({ account: '@acct1', creditAccount: '@cluttered' })
  })

  it('review: the same post under another link spelling is not a copy of itself', async () => {
    const compare = vi.fn(async () => verdict(true, false))
    const params = { ...base(), original: { ...original, postUrl: 'https://twitter.com/acct1/status/1111111111111111111?s=20' }, search: vi.fn(async () => ({ videos: [copy('1')], searches: [] })) as never, compare: compare as never }
    expect(await findCleanCopy(params)).toBeNull()
    expect(compare).not.toHaveBeenCalled()
  })

  it('the original is credited when it was posted first', async () => {
    const params = { ...base(), search: vi.fn(async () => ({ videos: [copy('1', { postedAt: '2026-10-09T05:00:00.000Z' })], searches: [] })) as never, compare: vi.fn(async () => verdict(true, false)) as never }
    expect(await findCleanCopy(params)).toMatchObject({ creditAccount: '@cluttered', creditPostUrl: original.postUrl })
  })

  it('a different clip, a cluttered copy, a different length or no time: no copy', async () => {
    expect(await findCleanCopy({ ...base(), search: vi.fn(async () => ({ videos: [copy('1')], searches: [] })) as never, compare: vi.fn(async () => verdict(false, false)) as never })).toBeNull()
    expect(await findCleanCopy({ ...base(), search: vi.fn(async () => ({ videos: [copy('1')], searches: [] })) as never, compare: vi.fn(async () => verdict(true, true)) as never })).toBeNull()
    const compare = vi.fn()
    expect(await findCleanCopy({ ...base(), search: vi.fn(async () => ({ videos: [copy('1', { durationSeconds: 90 })], searches: [] })) as never, compare: compare as never })).toBeNull()
    expect(compare).not.toHaveBeenCalled()
    const search = vi.fn()
    expect(await findCleanCopy({ ...base(), timeLeft: () => 60_000, search: search as never })).toBeNull()
    expect(search).not.toHaveBeenCalled()
  })
})

describe('ENG-1617 — the cleanest copy, wider (Andre, 23 Oct)', () => {
  const original = { postUrl: 'https://www.instagram.com/reel/orig/', account: '@lovindubai', platform: 'instagram' as const, postedAt: '2026-10-09T03:00:00.000Z', path: '/tmp/o.mp4', durationSeconds: 30, caption: 'Rain floods Dubai Mall car park', storyPoint: 'Rain floods a car park', width: 1080, height: 1920 }
  const found = (platform: 'x' | 'tiktok' | 'youtube', id: string, extra: Record<string, unknown> = {}) => ({
    platform,
    postUrl: platform === 'x' ? `https://x.com/a${id}/status/${id.padStart(19, '1')}` : platform === 'tiktok' ? `https://www.tiktok.com/@a${id}/video/${id.padStart(19, '7')}` : `https://www.youtube.com/shorts/${id.padStart(11, 'y')}`,
    account: `@a${id}`, caption: 'c', postedAt: '2026-10-09T01:00:00.000Z', views: 1_000, durationSeconds: 31, ...extra,
  })
  const verdict = (same: boolean, clutter: boolean) => ({ content: JSON.stringify({ same_footage: same, copy_has_clutter: clutter, clutter: '' }), finishReason: 'stop', requestId: 'gen-c', costUsd: 0.001 })
  const base = () => ({
    service: {} as never, workspaceId: 'ws-1', actorUserId: 'owner-1', original, workDir: '/tmp/clean-copy-test-1617', timeLeft: () => 400_000, costRefs: [] as never[],
    acquire: vi.fn(async () => ({ ok: true, path: '/tmp/c.mp4', bytes: 10, caption: 'copy caption', runId: 'run-1', costUsd: 0.01 })) as never,
    neverRepost: vi.fn(async () => new Set<string>()) as never,
    shortQueries: vi.fn(async () => []) as never,
    lens: vi.fn(async () => []) as never,
    probe: vi.fn(async () => ({ durationSeconds: 31, width: 1080, height: 1920, hasAudio: true })) as never,
  })

  it('searches X, TikTok and YouTube at once, over the last 30 days, under the caller\'s operation', async () => {
    const search = vi.fn(async () => ({ videos: [], searches: [] }))
    const searchYouTube = vi.fn(async () => [])
    await findCleanCopy({ ...base(), search: search as never, searchYouTube: searchYouTube as never, searchOperation: 'chat_reel_search' })
    expect(COPY_SEARCH_HOURS).toBe(720)
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ sinceHours: 720, operation: 'chat_reel_search' }))
    expect(searchYouTube).toHaveBeenCalledWith(expect.objectContaining({ sinceHours: 720, operation: 'chat_reel_search' }))
  })

  it('a clean YouTube copy is downloaded (paid) and used, credited to the earliest poster', async () => {
    const yt = { ...found('youtube', '1'), channelName: 'A1', short: true }
    const params = { ...base(), search: vi.fn(async () => ({ videos: [], searches: [] })) as never, searchYouTube: vi.fn(async () => [yt]) as never, compare: vi.fn(async () => verdict(true, false)) as never }
    expect(await findCleanCopy(params)).toMatchObject({ platform: 'youtube', account: '@a1', creditAccount: '@a1', creditPlatform: 'youtube' })
    expect(params.acquire).toHaveBeenCalledWith(expect.objectContaining({ platform: 'youtube' }), expect.objectContaining({ allowYouTube: true }))
    expect(params.costRefs).toContainEqual({ provider: 'apify', externalId: 'run-1', costUsd: 0.01, recorded: true })
  })

  it('a YouTube date with only the day is read as that day\'s end: a same-day re-upload is not credited', async () => {
    const yt = { ...found('youtube', '1'), channelName: 'A1', short: true, postedAt: '2026-10-09T00:00:00.000Z' }
    const params = { ...base(), search: vi.fn(async () => ({ videos: [], searches: [] })) as never, searchYouTube: vi.fn(async () => [yt]) as never, compare: vi.fn(async () => verdict(true, false)) as never }
    expect(await findCleanCopy(params)).toMatchObject({ platform: 'youtube', creditAccount: '@lovindubai', creditPlatform: 'instagram' })
  })

  it('review: YouTube watch links are told apart by their video id (the query is not dropped for them)', () => {
    const watch = (id: string) => ({ ...found('youtube', '1'), postUrl: `https://www.youtube.com/watch?v=${id}`, account: `@${id}` })
    const ranked = rankCopies([watch('aaaaaaaaaa1'), watch('bbbbbbbbbb2'), watch('cccccccccc3')], { postUrl: 'https://www.youtube.com/watch?v=dddddddddd4', durationSeconds: 30 }, new Set())
    expect(ranked).toHaveLength(3)
    // The original itself, under another spelling, is still not a copy of itself.
    expect(rankCopies([watch('dddddddddd4')], { postUrl: 'https://youtu.be/dddddddddd4', durationSeconds: 30 }, new Set())).toEqual([])
  })

  it('a long YouTube video is never offered as a copy', async () => {
    const yt = { ...found('youtube', '1'), channelName: 'A1', short: false, long: true }
    const params = { ...base(), search: vi.fn(async () => ({ videos: [], searches: [] })) as never, searchYouTube: vi.fn(async () => [yt]) as never, compare: vi.fn() as never }
    expect(await findCleanCopy(params)).toBeNull()
    expect(params.acquire).not.toHaveBeenCalled()
  })

  it('a copy from an account on the never-repost list is never downloaded; an unreadable list stops the hunt', async () => {
    const search = vi.fn(async () => ({ videos: [found('x', '1')], searches: [] }))
    const blocked = { ...base(), neverRepost: vi.fn(async () => new Set(['x:@a1'])) as never, search: search as never, searchYouTube: vi.fn(async () => []) as never, compare: vi.fn() as never }
    expect(await findCleanCopy(blocked)).toBeNull()
    expect(blocked.acquire).not.toHaveBeenCalled()
    // A YouTube channel is blocked by its handle on any platform (the list has no YouTube of its own).
    const yt = { ...found('youtube', '1'), channelName: 'A1', short: true }
    const channel = { ...base(), neverRepost: vi.fn(async () => new Set(['tiktok:@a1'])) as never, search: vi.fn(async () => ({ videos: [], searches: [] })) as never, searchYouTube: vi.fn(async () => [yt]) as never, compare: vi.fn() as never }
    expect(await findCleanCopy(channel)).toBeNull()
    expect(channel.acquire).not.toHaveBeenCalled()
    const unreadable = { ...base(), neverRepost: vi.fn(async () => { throw new Error('down') }) as never, search: search as never }
    search.mockClear()
    expect(await findCleanCopy(unreadable)).toBeNull()
    expect(search).not.toHaveBeenCalled()
  })

  it('up to 6 copies, X and YouTube before TikTok, then the most watched', () => {
    const ranked = rankCopies([
      found('tiktok', '1', { views: 9_000_000 }),
      found('x', '2', { views: 10 }),
      found('youtube', '3', { views: 500 }),
      ...['4', '5', '6', '7', '8'].map((id) => found('tiktok', id)),
      found('x', '9', { durationSeconds: 90 }),
      // Staging, 23 Oct: a trimmed clean Short (11 s of a 20-odd s clip) is a copy worth comparing.
      found('youtube', '10', { durationSeconds: 15, views: 1 }),
    ], original, new Set())
    expect(MAX_COPIES_COMPARED).toBe(6)
    expect(ranked).toHaveLength(6)
    expect(ranked.slice(0, 4).map((c) => c.account)).toEqual(['@a3', '@a2', '@a10', '@a1'])
    expect(ranked.map((c) => c.account)).not.toContain('@a9')
  })

  it('clean wins unless it is really poor: a blurrier-than-720p copy loses to a sharp original, not to a blurry one', () => {
    const m = (platform: 'x' | 'tiktok' | 'youtube', width: number, height: number, clean = true) => ({ video: found(platform, `${width}`), path: '/p', bytes: 1, caption: null, clean, width, height })
    expect(CLEAN_COPY_MIN_SHORT_SIDE).toBe(720)
    expect(pickCleanCopy([m('tiktok', 576, 1024)], { width: 1080, height: 1920 })).toBeNull()
    expect(pickCleanCopy([m('tiktok', 576, 1024)], { width: 480, height: 854 })).toMatchObject({ width: 576 })
    expect(pickCleanCopy([m('tiktok', 720, 1280)], { width: 1080, height: 1920 })).toMatchObject({ width: 720 })
    // The sharper wins, even from TikTok (Andre, 23 Oct); X or YouTube only breaks a tie; a cluttered match is never picked.
    expect(pickCleanCopy([m('tiktok', 1080, 1920), m('x', 720, 1280), m('youtube', 1080, 1920, false)], original)?.video.platform).toBe('tiktok')
    expect(pickCleanCopy([m('tiktok', 1080, 1920), m('youtube', 1080, 1920)], original)?.video.platform).toBe('youtube')
  })

  it('records what it searched and each copy it checked (kept on the clip as evidence)', async () => {
    const videos = [found('x', '1'), found('x', '2')]
    const report: CopyHuntReport = { checked: [] }
    let n = 0
    const params = { ...base(), report, search: vi.fn(async () => ({ videos, searches: [] })) as never, searchYouTube: vi.fn(async () => []) as never, compare: vi.fn(async () => verdict(true, n++ === 0)) as never }
    await findCleanCopy(params)
    expect(report).toMatchObject({ query: expect.any(String), found: 2, compared: 2 })
    expect(report.checked.map((c) => c.outcome).sort()).toEqual(['same_clean', 'same_cluttered'])
    expect(report.checked[0]).toMatchObject({ platform: 'x', width: 1080, height: 1920 })
  })

  it('stops paying for copies once a clean full-HD copy is in hand', async () => {
    const videos = [found('x', '1'), found('x', '2'), found('x', '3'), found('tiktok', '4'), found('tiktok', '5')]
    const params = { ...base(), search: vi.fn(async () => ({ videos, searches: [] })) as never, searchYouTube: vi.fn(async () => []) as never, compare: vi.fn(async () => verdict(true, false)) as never }
    expect(await findCleanCopy(params)).toMatchObject({ platform: 'x' })
    expect(params.acquire).toHaveBeenCalledTimes(3)
  })

  it('a reposter\'s captions, another outlet\'s logo or a watermark in the window is worth a clean copy; the creator\'s own graphics are not', () => {
    const at = (kind: string, from: number | null, to: number | null) => ({ kind, top: 0.8, bottom: 0.9, left: 0, right: 1, from_seconds: from, to_seconds: to }) as never
    const window = { startSeconds: 5, endSeconds: 30 }
    expect(wantsCleanCopy([at('captions', null, null)], window)).toBe(true)
    expect(wantsCleanCopy([at('outlet_logo', 10, 12)], window)).toBe(true)
    expect(wantsCleanCopy([at('watermark', 0, 3)], window)).toBe(false)
    expect(wantsCleanCopy([at('graphic', null, null)], window)).toBe(false)
  })

  it('the plan line says where the copy came from, whom it credits, and what the first copy had', () => {
    const logo = { kind: 'outlet_logo' as const, top: 0, bottom: 0.1, left: 0, right: 0.2, from_seconds: null, to_seconds: null }
    expect(cleanCopyNote({ platform: 'x', account: '@creator', creditAccount: '@creator' }, [logo], true))
      .toBe("Using a clean copy from X (@creator). The copy you sent had another outlet's logo on it.")
    expect(cleanCopyNote({ platform: 'youtube', account: '@reup', creditAccount: '@creator' }, [{ ...logo, kind: 'captions' }], false))
      .toBe('Using a clean copy from YouTube (@reup, credited to @creator). The first copy found had captions burned in.')
  })
})

describe('ENG-1617 — the way Andre found the originals by hand (24 Oct)', () => {
  it('reads whom a repost\'s caption credits: "via @x", "🎥 @x", "credit: @x"; else whom it tags; never the poster', () => {
    expect(creditedHandles('Stunned 🤯\nvia @georgebxckley\n#lovindubai', '@lovindubai')).toEqual(['@georgebxckley'])
    expect(creditedHandles('somethings remain the same 🥹⁠\nvia: @life.withthepintos⁠\n#lovindubai', '@lovindubai')).toEqual(['@life.withthepintos'])
    expect(creditedHandles("@aljneibi1455's got moves on another level! #lovinabudhabi", '@lovinabudhabi')).toEqual(['@aljneibi1455'])
    expect(creditedHandles('🎥 @creator_1 and thanks @lovindubai', '@lovindubai')).toEqual(['@creator_1'])
    expect(creditedHandles('Dubai Civility Committee unveils new smart benches. #dubai', '@gulfnews')).toEqual([])
    expect(creditedHandles('Follow @lovindubai for more', '@lovindubai')).toEqual([])
  })

  it('review: a tag alone is no credit for "is it a repost" (a creator tags places and friends); handles may end in "_"', () => {
    expect(creditedHandles('My day at @atlantisthepalm', '@creator', { markedOnly: true })).toEqual([])
    expect(creditedHandles('My day at @atlantisthepalm', '@creator')).toEqual(['@atlantisthepalm'])
    expect(creditedHandles('new vid @hamad_', '@hamad_')).toEqual([])
    expect(creditedHandles('via @hamad_.', '@lovindubai')).toEqual(['@hamad_'])
    expect(creditedHandles('📸 @lovindubai.com', '@x')).toEqual([])
    expect(creditedHandles('see tiktok.com/@abc and #@def', '@x')).toEqual([])
    expect(isRepost([], { startSeconds: 0, endSeconds: 20 }, 'My day at @atlantisthepalm', '@creator')).toBe(false)
  })

  it('review: the credited creator takes at most 3 of the 6 slots, nearest before the repost first; the searches take the rest', () => {
    const credited = (id: string, postedAt: string, durationSeconds = 25) => ({ platform: 'tiktok' as const, postUrl: `https://www.tiktok.com/@c/video/${id.padStart(19, '7')}`, account: '@c', caption: '', postedAt, views: 9_000_000, durationSeconds, credited: true })
    const hit = (id: string) => ({ platform: 'x' as const, postUrl: `https://x.com/h/status/${id.padStart(19, '1')}`, account: '@h', caption: '', postedAt: null, views: 1, durationSeconds: 25 })
    const ranked = rankCopies([
      credited('1', '2026-10-01T00:00:00Z'), credited('2', '2026-10-17T00:00:00Z'), credited('3', '2026-10-21T00:00:00Z'),
      credited('4', '2026-10-15T00:00:00Z'), credited('5', '2026-10-19T00:00:00Z'),
      hit('6'), hit('7'), hit('8'),
    ], { postUrl: 'https://www.tiktok.com/@lovindubai/video/7698369917657238802', durationSeconds: 29, postedAt: '2026-10-20T00:00:00Z' }, new Set())
    expect(ranked.map((c) => c.postUrl.slice(-1))).toEqual(['5', '2', '4', '6', '7', '8'])
  })

  it('review: a repost with no date is dated by its own link (the falcons: the original is 2 days older and 72 s long)', () => {
    expect(postedAtOfUrl('https://www.tiktok.com/@lovindubai/video/7698369917657238802')).toBe('2026-10-19T13:27:03.000Z')
    expect(postedAtOfUrl('https://www.instagram.com/p/DezA6IpEjaU/')).toBeNull()
    const post = (id: string, durationSeconds: number) => ({ platform: 'tiktok' as const, postUrl: `https://www.tiktok.com/@georgebxckley/video/${id}`, account: '@georgebxckley', caption: '', postedAt: null, views: 1, durationSeconds, credited: true })
    const ranked = rankCopies([
      post('7698782051343928598', 87), post('7698309492819234070', 84), post('7697598019763588374', 72),
      post('7697180090710510870', 63), post('7695106476322327830', 41),
    ], { postUrl: 'https://www.tiktok.com/@lovindubai/video/7698369917657238802', durationSeconds: 29, postedAt: null }, new Set())
    expect(ranked.map((c) => c.postUrl.slice(-19))).toContain('7697598019763588374')
  })

  it('review: a much longer or much shorter copy is looked at all along, close enough to catch the excerpt', () => {
    expect(frameRelation(29, 72)).toBe('copy_longer')
    expect(frameRelation(23.8, 5.9)).toBe('copy_shorter')
    expect(frameRelation(25, 30)).toBe('same')
    const along = spreadTimes(300, 29)
    expect(along).toHaveLength(12)
    expect(spreadTimes(23.8, 5.9).length).toBeGreaterThanOrEqual(8)
  })

  it('a repost is another page\'s logo or watermark in the window, or a caption crediting someone else; captions alone are not', () => {
    const at = (kind: string) => ({ kind, top: 0.8, bottom: 0.9, left: 0, right: 1, from_seconds: null, to_seconds: null }) as never
    const window = { startSeconds: 0, endSeconds: 20 }
    expect(isRepost([at('outlet_logo')], window, 'cap', '@x')).toBe(true)
    expect(isRepost([at('captions')], window, 'my own day out', '@x')).toBe(false)
    expect(isRepost([], window, 'via @georgebxckley', '@lovindubai')).toBe(true)
  })

  it('ENG-1794 — a newsroom\'s own clip is never a repost, even with an outlet logo or a credit; an aggregator\'s or an unknown poster\'s still is', () => {
    const at = (kind: string) => ({ kind, top: 0.8, bottom: 0.9, left: 0, right: 1, from_seconds: null, to_seconds: null }) as never
    const window = { startSeconds: 0, endSeconds: 20 }
    expect(isRepost([at('outlet_logo')], window, 'MCA walks out', '@FreeMalaysiaToday', 'newsroom')).toBe(false)
    expect(isRepost([], window, 'via @reuters', '@khaleejtimes', 'newsroom')).toBe(false)
    expect(isRepost([at('outlet_logo')], window, 'cap', '@vocket', 'aggregator')).toBe(true)
    expect(isRepost([at('outlet_logo')], window, 'cap', '@vocket', null)).toBe(true)
  })

  it('ENG-1794 — the fallback mark and the creators it credits are read safely off any analysis', () => {
    expect(isRepostFallback({ repost: { note: REPOST_FALLBACK_NOTE, credited: [] } })).toBe(true)
    expect(isRepostFallback({ story_point: 's' })).toBe(false)
    expect(isRepostFallback(null)).toBe(false)
    expect(repostCreditedHandles({ repost: { credited: ['@realgtmofx', '', 7, '@b', '@c'] } })).toEqual(['@realgtmofx', '@b'])
    expect(repostCreditedHandles({ repost: { credited: 'x' } })).toEqual([])
    expect(repostCreditedHandles(undefined)).toEqual([])
  })

  const original = { postUrl: 'https://www.tiktok.com/@lovindubai/video/7698369917657238802', account: '@lovindubai', platform: 'tiktok' as const, postedAt: '2026-10-20T03:00:00.000Z', path: '/tmp/o.mp4', durationSeconds: 29, caption: 'Stunned 🤯 via @georgebxckley #lovindubai', storyPoint: 'Nine falcons seated in a plane cabin', width: 576, height: 1024 }
  const verdict = (same: boolean, clutter: boolean) => ({ content: JSON.stringify({ same_footage: same, copy_has_clutter: clutter, clutter: '' }), finishReason: 'stop', requestId: 'gen-c', costUsd: 0.001 })
  const post = (id: string, extra: Record<string, unknown> = {}) => ({ account: '@georgebxckley', ownerConfirmed: true, caption: 'falcons', postUrl: `https://www.tiktok.com/@georgebxckley/video/${id}`, postedAt: '2026-10-18T03:00:00.000Z', postType: 'Video', engagement: 1, likes: 1, comments: 0, views: 1000, durationSeconds: 20, ...extra })

  it('reads the credited creator\'s own recent posts on Instagram and TikTok (two weeks back), compares them first, and credits them', async () => {
    const readTikTok = vi.fn(async () => ({ status: 'ok', posts: [post('7697598019763588374')] }))
    const readInstagram = vi.fn(async () => ({ status: 'ok', posts: [], windowHours: 336 }))
    const report: CopyHuntReport = { checked: [] }
    const copy = await findCleanCopy({
      service: {} as never, workspaceId: 'ws-1', actorUserId: 'owner-1', original, workDir: '/tmp/clean-copy-credit', timeLeft: () => 400_000, costRefs: [] as never[], report,
      acquire: vi.fn(async () => ({ ok: true, path: '/tmp/c.mp4', bytes: 10, caption: 'falcons' })) as never,
      probe: vi.fn(async () => ({ durationSeconds: 20, width: 1080, height: 1920, hasAudio: true })) as never,
      neverRepost: vi.fn(async () => new Set<string>()) as never,
      search: vi.fn(async () => ({ videos: [], searches: [] })) as never,
      searchYouTube: vi.fn(async () => []) as never,
      shortQueries: vi.fn(async () => ['falcons plane cabin']) as never,
      lens: vi.fn(async () => []) as never,
      readInstagram: readInstagram as never,
      readTikTok: readTikTok as never,
      compare: vi.fn(async () => verdict(true, false)) as never,
    })
    expect(readTikTok).toHaveBeenCalledWith(expect.objectContaining({ handle: '@georgebxckley', windowHours: 336, maxWindowHours: 336 }), expect.anything())
    expect(copy).toMatchObject({ platform: 'tiktok', account: '@georgebxckley', creditAccount: '@georgebxckley' })
    expect(report).toMatchObject({ credited: ['@georgebxckley'], short_queries: ['falcons plane cabin'] })
  })

  it('ENG-1623 — a reverse picture-search hit is compared (its length and creator read once downloaded) and credited', async () => {
    const report: CopyHuntReport = { checked: [] }
    const lens = vi.fn(async () => [{ platform: 'instagram' as const, postUrl: 'https://www.instagram.com/p/DeurvU7CHou/', account: '', title: 'the salute' }])
    const copy = await findCleanCopy({
      service: {} as never, workspaceId: 'ws-1', actorUserId: 'owner-1', workDir: '/tmp/clean-copy-lens', timeLeft: () => 400_000, costRefs: [] as never[], report,
      original: { ...original, caption: 'A small moment #lovin', postedAt: '2026-10-22T03:00:00.000Z' },
      acquire: vi.fn(async () => ({ ok: true, path: '/tmp/c.mp4', bytes: 10, caption: 'cap', authorHandle: 'Amer.Abdulla' })) as never,
      probe: vi.fn(async () => ({ durationSeconds: 12, width: 720, height: 1280, hasAudio: true })) as never,
      neverRepost: vi.fn(async () => new Set<string>()) as never,
      search: vi.fn(async () => ({ videos: [], searches: [] })) as never,
      searchYouTube: vi.fn(async () => []) as never,
      shortQueries: vi.fn(async () => []) as never,
      lens: lens as never,
      compare: vi.fn(async () => verdict(true, false)) as never,
    })
    expect(lens).toHaveBeenCalledWith(expect.objectContaining({ videoPath: '/tmp/o.mp4', postUrl: original.postUrl }))
    expect(copy).toMatchObject({ platform: 'instagram', account: '@Amer.Abdulla', postUrl: 'https://www.instagram.com/p/DeurvU7CHou/' })
    expect(report).toMatchObject({ by_picture: 1 })
  })

  it('ENG-1623 — the creator the caption names is credited over a reposter that posted first; a YouTube hit is named through oEmbed before it is paid for', async () => {
    const youtubeChannel = vi.fn(async () => '@ytcreator')
    const copy = await findCleanCopy({
      service: {} as never, workspaceId: 'ws-1', actorUserId: 'owner-1', workDir: '/tmp/clean-copy-credit2', timeLeft: () => 400_000, costRefs: [] as never[],
      original: { ...original, caption: 'Wow 🤯 via @realcreator #lovindubai', postedAt: '2026-10-22T03:00:00.000Z' },
      acquire: vi.fn(async () => ({ ok: true, path: '/tmp/c.mp4', bytes: 10 })) as never,
      probe: vi.fn(async () => ({ durationSeconds: 20, width: 1080, height: 1920, hasAudio: true })) as never,
      neverRepost: vi.fn(async () => new Set<string>()) as never,
      search: vi.fn(async () => ({ videos: [], searches: [] })) as never,
      searchYouTube: vi.fn(async () => []) as never,
      shortQueries: vi.fn(async () => []) as never,
      readInstagram: vi.fn(async () => ({ status: 'ok', posts: [], windowHours: 336 })) as never,
      readTikTok: vi.fn(async () => ({ status: 'ok', posts: [] })) as never,
      lens: vi.fn(async () => [{ platform: 'youtube' as const, postUrl: 'https://www.youtube.com/shorts/sVePTOGeZVc', account: '', title: '' }]) as never,
      youtubeChannel: youtubeChannel as never,
      compare: vi.fn(async () => verdict(true, false)) as never,
    })
    expect(youtubeChannel).toHaveBeenCalledWith('https://www.youtube.com/shorts/sVePTOGeZVc')
    expect(copy).toMatchObject({ platform: 'youtube', account: '@ytcreator', creditAccount: '@realcreator', creditPostUrl: 'https://www.tiktok.com/@realcreator' })
  })

  it('review: a tag is no credit, a blocked "via" account is never credited, and the credit links where that creator\'s posts were found', async () => {
    const run = (caption: string, blocked: string[] = [], igPosts: unknown[] = []) => findCleanCopy({
      service: {} as never, workspaceId: 'ws-1', actorUserId: 'owner-1', workDir: '/tmp/clean-copy-credit3', timeLeft: () => 400_000, costRefs: [] as never[],
      original: { ...original, caption, postedAt: '2026-10-22T03:00:00.000Z' },
      acquire: vi.fn(async () => ({ ok: true, path: '/tmp/c.mp4', bytes: 10, authorHandle: 'atlantisthepalm' })) as never,
      probe: vi.fn(async () => ({ durationSeconds: 20, width: 1080, height: 1920, hasAudio: true })) as never,
      neverRepost: vi.fn(async () => new Set(blocked)) as never,
      search: vi.fn(async () => ({ videos: [], searches: [] })) as never, searchYouTube: vi.fn(async () => []) as never, shortQueries: vi.fn(async () => []) as never,
      readInstagram: vi.fn(async () => ({ status: 'ok', posts: igPosts, windowHours: 336 })) as never,
      readTikTok: vi.fn(async () => ({ status: 'ok', posts: [] })) as never,
      // Posted after the clip (a later repost of the same footage).
      lens: vi.fn(async () => [{ platform: 'x' as const, postUrl: 'https://x.com/atlantisthepalm/status/2114500000000000000', account: '@atlantisthepalm', title: '' }]) as never,
      compare: vi.fn(async () => verdict(true, false)) as never,
    })
    // A tag: the earliest poster (the clip's own, dated before the venue's repost) keeps the credit.
    expect(await run('My day at @atlantisthepalm')).toMatchObject({ creditAccount: '@lovindubai' })
    // A blocked "via" account is never credited.
    expect(await run('via @blockedpage', ['tiktok:@blockedpage'])).toMatchObject({ creditAccount: '@lovindubai' })
    // The "via" creator's posts were read on Instagram: the credit links their Instagram profile.
    const ig = { account: '@realcreator', ownerConfirmed: true, caption: '', postUrl: 'https://www.instagram.com/p/OTHER/', postedAt: '2026-10-01T00:00:00.000Z', postType: 'Video', engagement: 1, likes: 1, comments: 0, views: 1, durationSeconds: 400 }
    expect(await run('via @realcreator', [], [ig])).toMatchObject({ creditAccount: '@realcreator', creditPostUrl: 'https://www.instagram.com/realcreator/', creditPlatform: 'instagram' })
  })

  it('ENG-1623 — a picture-search hit whose creator cannot be named, or whose length is far off, is not used', async () => {
    const base2 = (acquire: unknown, probe: unknown) => ({
      service: {} as never, workspaceId: 'ws-1', actorUserId: 'owner-1', workDir: '/tmp/clean-copy-lens2', timeLeft: () => 400_000, costRefs: [] as never[], report: { checked: [] } as CopyHuntReport,
      original, acquire: acquire as never, probe: probe as never,
      neverRepost: vi.fn(async () => new Set<string>()) as never, search: vi.fn(async () => ({ videos: [], searches: [] })) as never, searchYouTube: vi.fn(async () => []) as never, shortQueries: vi.fn(async () => []) as never,
      lens: vi.fn(async () => [{ platform: 'instagram' as const, postUrl: 'https://www.instagram.com/p/AAAA/', account: '', title: '' }]) as never,
      compare: vi.fn(async () => verdict(true, false)) as never,
    })
    const nameless = base2(vi.fn(async () => ({ ok: true, path: '/tmp/c.mp4', bytes: 10 })), vi.fn(async () => ({ durationSeconds: 20, width: 720, height: 1280, hasAudio: true })))
    expect(await findCleanCopy(nameless)).toBeNull()
    expect(nameless.report.checked[0]).toMatchObject({ outcome: 'no_creator' })
    const tooLong = base2(vi.fn(async () => ({ ok: true, path: '/tmp/c.mp4', bytes: 10, authorHandle: 'x' })), vi.fn(async () => ({ durationSeconds: 900, width: 720, height: 1280, hasAudio: true })))
    expect(await findCleanCopy(tooLong)).toBeNull()
    expect(tooLong.report.checked[0]).toMatchObject({ outcome: 'wrong_length' })
  })

  it('a repost padded to five times the original\'s length still finds it (Andre\'s 5.9 s original of a 23.8 s repost)', () => {
    const found = { platform: 'x' as const, postUrl: 'https://x.com/A10a10aa10/status/2112870354897293346', account: '@A10a10aa10', caption: '', postedAt: null, views: 1, durationSeconds: 5.9 }
    expect(rankCopies([found], { postUrl: original.postUrl, durationSeconds: 23.8 }, new Set())).toHaveLength(1)
  })

  it('the pink dolphin: a clean wide copy is judged against the picture inside a padded tall repost, not its frame', () => {
    const m = { video: { platform: 'x' as const, postUrl: 'u', account: '@a', caption: '', postedAt: null, views: 1, durationSeconds: 40 }, path: '/p', bytes: 1, caption: null, clean: true, width: 672, height: 454 }
    // The repost: 720 × 1280, the same wide picture letterboxed into it (720 × 486 of picture).
    expect(pickCleanCopy([m], { width: 720, height: 1280 })).toMatchObject({ width: 672 })
    // A copy far blurrier than the picture is still refused.
    expect(pickCleanCopy([{ ...m, width: 320, height: 216 }], { width: 720, height: 1280 })).toBeNull()
  })
})

describe('ENG-1322 — blurring marks where they sit', () => {
  const mark = { left: 0.62, top: 0.86, right: 0.95, bottom: 0.94, from_seconds: 12, to_seconds: 30 }
  it('blurs each patch on the span\'s own clock, then crops the bands', () => {
    const filter = cleanClipFilter({ top: 0, bottom: 0.22 }, [mark], 10)
    expect(filter).toMatch(/^\[0:v\]split\[k0a\]\[k0b\];\[k0b\]crop=max\(2\\,trunc\(iw\*0\.3300\/2\)\*2\)/)
    expect(filter).toMatch(/gblur=sigma=18\[k0c\]/)
    expect(filter).toMatch(/overlay=trunc\(W\*0\.6200\/2\)\*2:trunc\(H\*0\.8600\/2\)\*2:enable='between\(t,1\.50,20\.50\)'\[k0\]/)
    expect(filter).toMatch(/\[k0\]crop=iw:trunc\(ih\*0\.7800\/2\)\*2:0:trunc\(ih\*0\.0000\/2\)\*2\[v\]$/)
    expect(cleanClipFilter({ top: 0.1, bottom: 0 })).toBe('[0:v]crop=iw:trunc(ih*0.9000/2)*2:0:trunc(ih*0.1000/2)*2[v]')
  })
  it('a plan\'s patches, and the clutter left once they are blurred', () => {
    expect(planPatches({ kind: 'blur', patches: [mark] })).toEqual([mark])
    expect(planPatches({ kind: 'trim' })).toEqual([])
    expect(planPatches(undefined)).toEqual([])
    const item = { kind: 'watermark' as const, top: 0.86, bottom: 0.94, left: 0.62, right: 0.95, from_seconds: 12, to_seconds: 30 }
    expect(withoutPatched([item, { ...item, top: 0.1, bottom: 0.2 }], [mark])).toEqual([{ ...item, top: 0.1, bottom: 0.2 }])
  })
})
