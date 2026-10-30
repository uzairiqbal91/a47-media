// @vitest-environment node
/**
 * ENG-1172 — the X and wider top-ups: credible accounts only (a real follower count, the viral bar),
 * never an account on the never-repost list, never a post seen before, every search inside the $2
 * cap, and a tier marked searched however it ends.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  hunt: null as Record<string, unknown> | null,
  claim: vi.fn(),
  finish: vi.fn(async (..._a: unknown[]) => true),
  insert: vi.fn(async (_s: unknown, _h: unknown, rows: unknown[]) => rows.map((_, i) => ({ id: `new-${i}` }))),
  dispatch: vi.fn(async (ids: readonly string[]) => ({ started: [...ids], failed: [] })),
  spend: vi.fn(async () => ({ totalUsd: 0, fromLedgerUsd: 0, reportedUsd: 0, unknownCalls: 0 })),
  neverRepost: new Set<string>() as Set<string> | Error,
  reposted: new Set<string>(),
  switchedOff: [] as Array<Record<string, unknown>>,
}))
/** The plan → routine read behind the watch list's "repost videos" switches. */
const svc = {
  from: (table: string) => {
    const chain: Record<string, unknown> = {
      select: () => chain, eq: () => chain,
      maybeSingle: async () => (table === 'daily_plans'
        ? { data: { routine_id: 'r1' }, error: null }
        : { data: { cleared_footage_accounts: m.switchedOff }, error: null }),
    }
    return chain
  },
} as never
vi.mock('@/lib/clip-reel/candidate-store', async (orig) => ({ ...(await orig<typeof import('@/lib/clip-reel/candidate-store')>()), claimSearch: m.claim, finishSearch: m.finish, insertCandidates: m.insert }))
vi.mock('@/lib/clip-reel/reel-dispatch', () => ({ dispatchCandidateVets: m.dispatch }))
vi.mock('@/lib/clip-reel/video-budget', async (orig) => ({ ...(await orig<typeof import('@/lib/clip-reel/video-budget')>()), videoSpendForDay: m.spend }))
vi.mock('../never-repost', async (orig) => ({
  ...(await orig<typeof import('../never-repost')>()),
  loadNeverRepostKeys: async () => { if (m.neverRepost instanceof Error) throw m.neverRepost; return m.neverRepost },
}))
vi.mock('../morning-videos', async (orig) => ({
  ...(await orig<typeof import('../morning-videos')>()),
  dropAlreadyReposted: async (_s: unknown, _w: string, videos: Array<{ postUrl: string }>) => videos.filter((v) => !m.reposted.has(v.postUrl)),
}))
vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: async () => ({ recorded: true }) }))

import type { FoundVideo } from '@/lib/ingest/video-search'

import { MIN_FOLLOWERS, credibleTopUp, nextTopUpTier, rankTopUps, topUpHunt } from '../video-topup'

const NOW = new Date('2026-10-09T05:00:00.000Z')
const video = (id: string, extra: Partial<FoundVideo> = {}): FoundVideo => ({
  platform: 'x', postUrl: `https://x.com/acct${id}/status/${id.padStart(19, '1')}`, account: `@acct${id}`, caption: 'c', postedAt: '2026-10-09T03:00:00.000Z',
  views: 80_000, likes: 2_000, comments: 10, followers: 200_000, verified: false, durationSeconds: 30, width: 720, height: 1280, ...extra,
})
const HUNT = {
  plan_id: 'plan-1', client_workspace_id: 'ws-1', plan_date: '2026-10-09', stage: 'searching', tiers_done: [] as string[],
  brief: { brandFit: { audience: 'UAE residents' }, recentOutput: [], slotTimes: [], ownerUserId: 'owner-1', max: 3, topics: ['Dubai events'], searchQueries: ['Dubai events'] },
}

beforeEach(() => {
  vi.clearAllMocks()
  m.hunt = { ...HUNT }
  m.claim.mockImplementation(async () => m.hunt)
  m.neverRepost = new Set()
  m.reposted = new Set()
  m.switchedOff = []
})

describe('who counts as credible', () => {
  it('a real audience, over the viral bar, the right length', () => {
    expect(credibleTopUp(video('1'), new Set())).toBe(true)
    expect(credibleTopUp(video('1', { followers: MIN_FOLLOWERS.x - 1 }), new Set())).toBe(false)
    expect(credibleTopUp(video('1', { followers: null }), new Set())).toBe(false)
    expect(credibleTopUp(video('1', { platform: 'tiktok', followers: 20_000 }), new Set())).toBe(false)
    expect(credibleTopUp(video('1', { views: 900, likes: 30 }), new Set())).toBe(false)
    expect(credibleTopUp(video('1', { durationSeconds: 400 }), new Set())).toBe(false)
  })

  it('never an account on the never-repost list (any spelling of the handle)', () => {
    expect(credibleTopUp(video('1', { account: '@Acct1' }), new Set(['x:@acct1']))).toBe(false)
  })

  it('most watched first; a verified account counts half as much again', () => {
    const ranked = rankTopUps([video('1', { views: 100_000 }), video('2', { views: 80_000, verified: true }), video('3', { views: 200_000 })])
    expect(ranked.map((v) => v.account)).toEqual(['@acct3', '@acct2', '@acct1'])
  })

  it('X first, then wider, never twice', () => {
    expect(nextTopUpTier({ tiers_done: [] })?.tier).toBe('x')
    expect(nextTopUpTier({ tiers_done: ['x'] })?.tier).toBe('wider')
    expect(nextTopUpTier({ tiers_done: ['x', 'wider'] })).toBeNull()
  })
})

describe('topUpHunt', () => {
  const search = vi.fn()

  it('searches X and YouTube for the brand\'s phrases, keeps the credible new ones, records them as X-tier contenders and hands them off', async () => {
    search.mockResolvedValueOnce({ videos: [video('1'), video('2', { followers: 50 }), video('3'), video('4', { account: '@banned' })], searches: [] })
    m.neverRepost = new Set(['x:@banned'])
    m.reposted = new Set([video('3').postUrl])
    const result = await topUpHunt(svc, 'plan-1', [], NOW, { search })
    expect(result).toEqual({ kind: 'searched', tier: 'x', added: 1 })
    // ENG-1617 (Andre, 23 Oct) — YouTube beside X in the first tier.
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ topic: 'Dubai events', platforms: ['x', 'youtube'], sinceHours: 24, operation: 'reel_search' }))
    const rows = (m.insert.mock.calls[0] as unknown[])[2] as Array<{ tier: string; account: string; followers: number }>
    expect(rows).toEqual([expect.objectContaining({ tier: 'x', account: '@acct1', followers: 200_000 })])
    expect(m.finish).toHaveBeenCalledWith(expect.anything(), m.hunt, 'x', expect.objectContaining({ searchQueries: ['Dubai events'] }))
    expect(m.dispatch).toHaveBeenCalledWith(['new-0'])
  })

  it('ENG-1617 — a YouTube clip needs 10,000 views (no subscriber count to read); its channel is blocked by handle on any platform', async () => {
    const yt = (id: string, extra: Record<string, unknown> = {}) => video(id, { platform: 'youtube', postUrl: `https://www.youtube.com/shorts/${id.padStart(11, 'y')}`, followers: null, likes: null, ...extra })
    search.mockResolvedValueOnce({ videos: [yt('1', { views: 40_000 }), yt('2', { views: 9_000 }), yt('3', { views: 90_000, account: '@banned' })], searches: [] })
    m.neverRepost = new Set(['tiktok:@banned'])
    m.reposted = new Set()
    expect(await topUpHunt(svc, 'plan-1', [], NOW, { search })).toEqual({ kind: 'searched', tier: 'x', added: 1 })
    const rows = (m.insert.mock.calls[0] as unknown[])[2] as Array<{ platform: string; account: string }>
    expect(rows).toEqual([expect.objectContaining({ platform: 'youtube', account: '@acct1' })])
  })

  it('review: a watch-list account switched off after a takedown is never brought back by a search', async () => {
    m.hunt = { ...HUNT, tiers_done: ['x'] }
    m.switchedOff = [{ handle: '@acct1', platform: 'tiktok', repost_videos: false }]
    search.mockResolvedValueOnce({ videos: [video('1', { platform: 'tiktok', postUrl: 'https://www.tiktok.com/@acct1/video/7694249437643689237' })], searches: [] })
    expect(await topUpHunt(svc, 'plan-1', [], NOW, { search })).toMatchObject({ added: 0, note: 'no credible video found' })
  })

  it('review: the tier is marked searched BEFORE its contenders are written; a lost lease writes nothing', async () => {
    const order: string[] = []
    m.finish.mockImplementationOnce(async () => { order.push('finish'); return true })
    m.insert.mockImplementationOnce(async (_s: unknown, _h: unknown, rows: unknown[]) => { order.push('insert'); return rows.map((_, i) => ({ id: `new-${i}` })) })
    search.mockResolvedValueOnce({ videos: [video('1')], searches: [] })
    await topUpHunt(svc, 'plan-1', [], NOW, { search })
    expect(order).toEqual(['finish', 'insert'])
    m.finish.mockResolvedValueOnce(false)
    search.mockResolvedValueOnce({ videos: [video('2')], searches: [] })
    expect(await topUpHunt(svc, 'plan-1', [], NOW, { search })).toEqual({ kind: 'not_ours' })
  })

  it('takes at most twice the missing videos', async () => {
    search.mockResolvedValueOnce({ videos: ['1', '2', '3', '4', '5', '6', '7'].map((id) => video(id)), searches: [] })
    const fits = [{ status: 'fit', post_url: 'a' }, { status: 'fit', post_url: 'b' }]
    expect(await topUpHunt(svc, 'plan-1', fits as never, NOW, { search })).toMatchObject({ added: 2 })
  })

  it('ENG-1794 — a repost kept as the fallback leaves room: it is not one of the morning\'s own videos', async () => {
    search.mockResolvedValueOnce({ videos: ['1', '2', '3', '4', '5', '6', '7'].map((id) => video(id)), searches: [] })
    const repost = { story_point: 's', repost: { note: 'n', credited: [] } }
    const seen = [{ status: 'fit', post_url: 'a' }, { status: 'fit', post_url: 'b', analysis: repost }, { status: 'fit', post_url: 'c', analysis: repost }]
    expect(await topUpHunt(svc, 'plan-1', seen as never, NOW, { search })).toMatchObject({ added: 4 })
  })

  it('a never-repost list that cannot be read means no top-up at all (the tier is still marked searched)', async () => {
    m.neverRepost = new Error('db down')
    expect(await topUpHunt(svc, 'plan-1', [], NOW, { search })).toMatchObject({ added: 0, note: expect.stringMatching(/never-repost/) })
    expect(search).not.toHaveBeenCalled()
    expect(m.finish).toHaveBeenCalledWith(expect.anything(), m.hunt, 'x', expect.anything())
  })

  it('the $2.50 cap is checked before the search is paid for', async () => {
    m.spend.mockResolvedValueOnce({ totalUsd: 2.45, fromLedgerUsd: 2.45, reportedUsd: 0, unknownCalls: 0 })
    expect(await topUpHunt(svc, 'plan-1', [], NOW, { search })).toMatchObject({ added: 0, note: expect.stringMatching(/budget/) })
    expect(search).not.toHaveBeenCalled()
  })

  it('the wider tier searches TikTok only', async () => {
    m.hunt = { ...HUNT, tiers_done: ['x'] }
    search.mockResolvedValueOnce({ videos: [], searches: [] })
    expect(await topUpHunt(svc, 'plan-1', [], NOW, { search })).toMatchObject({ tier: 'wider', added: 0 })
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ platforms: ['tiktok'] }))
  })

  it('another slot holds the search: nothing happens', async () => {
    m.claim.mockResolvedValueOnce(null)
    expect(await topUpHunt(svc, 'plan-1', [], NOW, { search })).toEqual({ kind: 'not_ours' })
  })
})
