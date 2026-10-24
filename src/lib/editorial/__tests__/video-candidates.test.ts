/**
 * ENG-1033 — the morning's trending videos. Each case is a rule Andre or the Phase 0 team review set.
 */
import { describe, expect, it, vi } from 'vitest'

const recordMock = vi.fn(async () => ({ recorded: true as const, costUsd: 0.0004 }))
vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: (...a: unknown[]) => recordMock(...(a as [])) }))

import type { AccountPost } from '@/lib/ingest/instagram-account-posts'
import {
  isVideoPost,
  loadVideoCandidates,
  screenVideoCandidates,
  selectVideoCandidates,
  videoReadSentence,
} from '../video-candidates'
import type { ClearedFootageAccount } from '../types'

const account = (handle: string, over: Partial<ClearedFootageAccount> = {}): ClearedFootageAccount => ({
  platform: 'instagram', handle, read_for_ideas: true, clips_allowed: false, repost_videos: true, ...over,
})

let n = 0
const post = (account: string, caption: string, over: Partial<AccountPost> = {}): AccountPost => ({
  account,
  ownerConfirmed: true,
  caption,
  postUrl: `https://www.instagram.com/reel/${account.replace('@', '')}${++n}/`,
  postedAt: '2026-10-06T06:00:00Z',
  postType: 'Video',
  engagement: 2000,
  likes: 1800,
  comments: 200,
  views: 40_000,
  durationSeconds: 45,
  ...over,
})

describe('selectVideoCandidates', () => {
  it('keeps video posts only, from watched accounts with reposting on', () => {
    const out = selectVideoCandidates(
      [
        post('@lovindubai', 'A rider helps a stranded driver on Sheikh Zayed Road'),
        post('@lovindubai', 'Photo of the skyline at dawn over the creek', { postType: 'Image' }),
        post('@socialkandura', 'Fans cheer as the team lifts the cup at the final'),
      ],
      [account('@lovindubai'), account('@socialkandura', { repost_videos: false })],
    )
    expect(out.shortlist.map((c) => c.account)).toEqual(['@lovindubai'])
    expect(out.videosSeen).toBe(2)
  })

  it('a collab owned by an account NOT on the watch list is not ours to repost', () => {
    const out = selectVideoCandidates([post('@stranger', 'Crowds at the new metro station opening day')], [account('@lovindubai')])
    expect(out.shortlist).toEqual([])
  })

  it('skips a clip under 8 s or over 5 minutes; keeps one whose length is not reported', () => {
    const out = selectVideoCandidates(
      [
        post('@a', 'Short teaser of the new mall fountain show tonight', { durationSeconds: 5 }),
        post('@a', 'Full documentary on the history of the souk and its traders', { durationSeconds: 420 }),
        post('@a', 'Chef reveals the secret recipe for the famous karak tea', { durationSeconds: null }),
      ],
      [account('@a')],
    )
    expect(out.shortlist.map((c) => c.durationSeconds)).toEqual([null])
  })

  it('applies the trending bar: more than 500 likes or 5,000 views', () => {
    const out = selectVideoCandidates([post('@a', 'Quiet morning at the beach club with yoga', { likes: 40, views: 900, engagement: 45 })], [account('@a')])
    expect(out.shortlist).toEqual([])
  })

  it('ONE story, ONE video: the same story from two accounts keeps its best version (Phase 0: iPhone gift)', () => {
    const story = 'Employer surprises every staff member with a brand new iPhone at the Dubai office party today'
    const out = selectVideoCandidates(
      [
        post('@lovindubai', `${story} reactions`, { views: 90_000 }),
        post('@gulfmoments', `${story} watch`, { views: 300_000 }),
      ],
      [account('@lovindubai'), account('@gulfmoments')],
    )
    expect(out.shortlist).toHaveLength(1)
    expect(out.shortlist[0]).toMatchObject({ account: '@gulfmoments', alsoPostedBy: ['@lovindubai'] })
  })

  it('ranks by views, then engagement, and names TikTok posts as TikTok', () => {
    const out = selectVideoCandidates(
      [
        post('@a', 'First clip about the marathon route closures on Friday', { views: 10_000 }),
        post('@gulfnews', 'Second clip about fuel prices rising next month nationwide', { views: 80_000, postUrl: 'https://www.tiktok.com/@gulfnews/video/1' }),
      ],
      [account('@a'), account('@gulfnews', { platform: 'tiktok' })],
    )
    expect(out.shortlist.map((c) => [c.id, c.platform])).toEqual([['v1', 'tiktok'], ['v2', 'instagram']])
  })

  it('review: a one-word caption is its own story — it does not swallow unrelated videos', () => {
    const out = selectVideoCandidates(
      [
        post('@a', '#dubai 🔥', { views: 900_000 }),
        post('@b', 'Rescue crews free a cat trapped in a storm drain in Dubai', { views: 50_000 }),
        post('@c', 'New Dubai metro stations open to crowds on the blue line', { views: 40_000 }),
      ],
      [account('@a'), account('@b'), account('@c')],
    )
    expect(out.shortlist).toHaveLength(3)
  })

  it('review: a post whose owner the platform did not name is not ours to repost', () => {
    const out = selectVideoCandidates([post('@a', 'A collab clip found on the account page today', { ownerConfirmed: false })], [account('@a')])
    expect(out.shortlist).toEqual([])
  })

  it('isVideoPost reads every spelling the readers use', () => {
    for (const postType of ['Video', 'clips', 'Reel']) expect(isVideoPost({ postType, postUrl: 'x' })).toBe(true)
    for (const postType of ['Image', 'Sidecar', null]) expect(isVideoPost({ postType, postUrl: 'x' })).toBe(false)
  })
})

describe('screenVideoCandidates — the cheap brand-fit screen', () => {
  const shortlist = selectVideoCandidates(
    [
      post('@a', 'Win a free car! Follow and tag three friends to enter our giveaway'),
      post('@a', 'Rescue crews free a cat trapped in a storm drain in Sharjah'),
    ],
    [account('@a')],
  ).shortlist
  const deps = (content: unknown, finishReason = 'stop') => ({
    service: {} as never,
    workspaceId: 'ws-1',
    actorUserId: null,
    callModel: vi.fn(async () => ({ content: JSON.stringify(content), finishReason, model: 'm', usage: null, costUsd: 0.0004, requestId: 'gen-s' })) as never,
  })
  const guardrails = { brandName: 'Torchlight 10', beat: 'UAE local news', audience: 'UAE residents', offLimits: ['politics and elections'] }

  it('drops what the screen names (a giveaway), records its cost, keeps the rest', async () => {
    recordMock.mockClear()
    const giveaway = shortlist.find((c) => c.caption.startsWith('Win'))!
    const d = deps({ drop: [{ id: giveaway.id, reason: 'giveaway' }] })
    const out = await screenVideoCandidates(shortlist, guardrails, d)
    // ENG-1621 — the small model refuses reasoning 'none' (HTTP 400): the screen had passed every clip unscreened.
    expect(((d.callModel as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][2])).toMatchObject({ reasoning: { effort: 'minimal' } })
    expect(out.kept.map((c) => c.caption)).toEqual([expect.stringMatching(/Rescue crews/)])
    expect(out.dropped).toEqual([{ id: giveaway.id, reason: 'giveaway' }])
    expect(recordMock).toHaveBeenCalledWith({}, expect.objectContaining({ operation: 'reel_candidate_screen' }))
  })

  it('a failed or cut-short screen lets the shortlist through UNSCREENED, and says so', async () => {
    const out = await screenVideoCandidates(shortlist, guardrails, deps({ drop: [] }, 'length'))
    expect(out).toMatchObject({ screened: false })
    expect(out.kept).toHaveLength(2)
  })
})

describe('loadVideoCandidates — what the card can say', () => {
  const deps = { service: {} as never, workspaceId: 'ws-1', actorUserId: null, callModel: vi.fn(async () => ({ content: '{"drop":[]}', finishReason: 'stop', model: 'm', usage: null, costUsd: 0, requestId: 'r' })) as never }
  const guardrails = { brandName: 'b', beat: null, audience: null, offLimits: [] }

  it('found / none strong enough / watch list unread / no account reposting', async () => {
    const strong = [post('@a', 'Rescue crews free a cat trapped in a storm drain in Sharjah')]
    const read = new Set(['instagram:@a'])
    expect((await loadVideoCandidates({ posts: strong, accounts: [account('@a')], readHandles: read, guardrails, deps })).summary.status).toBe('found')
    expect((await loadVideoCandidates({ posts: [], accounts: [account('@a')], readHandles: read, guardrails, deps })).summary.status).toBe('none_strong_enough')
    expect((await loadVideoCandidates({ posts: [], accounts: [account('@a')], readHandles: new Set(), guardrails, deps })).summary.status).toBe('watch_list_unread')
    expect((await loadVideoCandidates({ posts: strong, accounts: [account('@a', { repost_videos: false })], readHandles: read, guardrails, deps })).summary.status).toBe('no_repostable_accounts')
  })

  it('review: an unreadable watch list is "could not read", never "no account set to repost"', async () => {
    expect((await loadVideoCandidates({ posts: [], accounts: null, readHandles: new Set(), guardrails, deps })).summary.status).toBe('watch_list_unread')
  })

  it('review: only the repostable accounts failing to read is "could not read", not "nothing strong enough"', async () => {
    const out = await loadVideoCandidates({ posts: [], accounts: [account('@a'), account('@b', { repost_videos: false })], readHandles: new Set(['instagram:@b']), guardrails, deps })
    expect(out.summary.status).toBe('watch_list_unread')
  })

  it('every status has a plain line except found; "could not read" is never "nothing today"', () => {
    expect(videoReadSentence({ status: 'found' })).toBeNull()
    expect(videoReadSentence({ status: 'none_strong_enough' })).toBe('No video on your watch list was strong enough today.')
    expect(videoReadSentence({ status: 'watch_list_unread' })).toMatch(/could not read your watch list/)
  })
})
