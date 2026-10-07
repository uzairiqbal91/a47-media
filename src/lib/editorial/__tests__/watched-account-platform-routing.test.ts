/**
 * ENG-598 (ENG-594 U4) — a watched account goes to ITS OWN platform's vendor.
 *
 * This is the file that stands between us and the bug that closed PR #859.
 *
 * Before U4, `loadWatchedAccountLeads` and `loadFootageCandidates` filtered watched accounts on the
 * two permission flags and **never on platform**, because `clearedFootageAccountSchema` admitted
 * only `'instagram'` and no row could be anything else. Widening that schema is what makes a TikTok
 * row expressible — and it is also what would have made those filters wrong: a TikTok handle sent
 * to the Instagram reader is a BILLED run against `instagram.com/<handle>`, which is a **different
 * person's account**, whose posts would then be shown to the client as their own leads.
 *
 * Nothing else in the morning path knows a platform exists. That is deliberate — U5's traction bar
 * and U6's cross-account ranking must stay platform-blind — which makes this seam the only place
 * the mistake can be caught.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const readRecentPostsForAccount = vi.hoisted(() => vi.fn())
const readRecentTikTokPostsForAccount = vi.hoisted(() => vi.fn())
const listRecentReelsForAccount = vi.hoisted(() => vi.fn())

vi.mock('@/lib/ingest/instagram-account-posts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ingest/instagram-account-posts')>()
  return { ...actual, readRecentPostsForAccount }
})
vi.mock('@/lib/ingest/tiktok-account-posts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ingest/tiktok-account-posts')>()
  return { ...actual, readRecentTikTokPostsForAccount }
})
vi.mock('@/lib/clip-reel/fetch-instagram-clip', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/clip-reel/fetch-instagram-clip')>()
  return { ...actual, listRecentReelsForAccount }
})

import { dedupeWatchedPosts, loadFootageCandidates, readPostsForWatchedAccount } from '../morning-pack-loader'
import type { ClearedFootageAccount } from '../types'

const account = (over: Partial<ClearedFootageAccount> = {}): ClearedFootageAccount => ({
  platform: 'instagram',
  handle: '@rival',
  read_for_ideas: true,
  clips_allowed: false,
  added_by: null,
  ...over,
}) as ClearedFootageAccount

const post = (url: string) => ({
  account: '@rival',
  ownerConfirmed: true,
  caption: 'Something happened',
  postUrl: url,
  postedAt: '2026-09-10T04:00:00.000Z',
  postType: 'Video',
  engagement: 100,
  likes: 90,
  comments: 10,
  views: 5_000,
})

const sink = { service: {} as never, workspaceId: 'ws-1', actorUserId: 'user-1' }

beforeEach(() => {
  readRecentPostsForAccount.mockReset().mockResolvedValue({ status: 'nothing_in_window', posts: [] })
  readRecentTikTokPostsForAccount.mockReset().mockResolvedValue({ status: 'nothing_in_window', posts: [] })
  listRecentReelsForAccount.mockReset().mockResolvedValue([])
})

describe('reading watched accounts', () => {
  it('sends a TikTok handle to TikTok and never to Instagram', async () => {
    readRecentTikTokPostsForAccount.mockResolvedValue({ status: 'ok', posts: [post('https://www.tiktok.com/@rival/video/1')] })
    await readPostsForWatchedAccount(account({ platform: 'tiktok' }), sink as never)

    expect(readRecentTikTokPostsForAccount).toHaveBeenCalledTimes(1)
    // The whole point. One wrong call here is a billed run returning a stranger's posts.
    expect(readRecentPostsForAccount).not.toHaveBeenCalled()
  })

  it('never gives TikTok a spend cap below the $0.50 its actor accepts (review of the 24-hour read)', async () => {
    await readPostsForWatchedAccount(account({ platform: 'tiktok' }), sink as never)
    const input = readRecentTikTokPostsForAccount.mock.calls[0][0] as { maxChargeUsd?: number; windowHours?: number }
    expect(input.maxChargeUsd === undefined || input.maxChargeUsd >= 0.5).toBe(true)
    expect(input.windowHours).toBe(24)
  })

  it('sends an Instagram handle to Instagram and never to TikTok', async () => {
    readRecentPostsForAccount.mockResolvedValue({ status: 'ok', posts: [post('https://instagram.com/p/a')] })
    await readPostsForWatchedAccount(account({ platform: 'instagram' }), sink as never)

    expect(readRecentPostsForAccount).toHaveBeenCalledTimes(1)
    expect(readRecentTikTokPostsForAccount).not.toHaveBeenCalled()
  })

  it('treats a row with NO platform as Instagram', async () => {
    // Every row written before U4 has no `platform` key. It must keep going exactly where it always
    // went — a silent re-route of existing accounts would be the same bug in the other direction.
    const legacy = { handle: '@legacy', read_for_ideas: true, clips_allowed: false } as ClearedFootageAccount
    await readPostsForWatchedAccount(legacy, sink as never)

    expect(readRecentPostsForAccount).toHaveBeenCalledTimes(1)
    expect(readRecentTikTokPostsForAccount).not.toHaveBeenCalled()
  })

  it('reads a mixed list on both platforms, once each', async () => {
    readRecentPostsForAccount.mockResolvedValue({ status: 'ok', posts: [post('https://instagram.com/p/a')] })
    readRecentTikTokPostsForAccount.mockResolvedValue({ status: 'ok', posts: [post('https://www.tiktok.com/@b/video/1')] })
    await Promise.all([
      readPostsForWatchedAccount(account({ handle: '@a' }), sink as never),
      readPostsForWatchedAccount(account({ handle: '@b', platform: 'tiktok' }), sink as never),
    ])

    expect(readRecentPostsForAccount).toHaveBeenCalledTimes(1)
    expect(readRecentTikTokPostsForAccount).toHaveBeenCalledTimes(1)
  })
})

describe('licensed footage', () => {
  it('never asks the Instagram reel actor about a TikTok account', async () => {
    /**
     * `loadFootageCandidates` runs `listRecentReelsForAccount`, which is Instagram-only. Licensed
     * TikTok footage is not a capability U4 adds, so the correct fix is to SCOPE the filter rather
     * than widen the reader — otherwise ticking "we may use their clips" on a TikTok account would
     * spend a run fetching a stranger's Instagram reels and offer them as cleared footage.
     */
    await loadFootageCandidates({} as never, {
      routine: { cleared_footage_accounts: [] } as never,
      accounts: [account({ platform: 'tiktok', clips_allowed: true })],
    })
    expect(listRecentReelsForAccount).not.toHaveBeenCalled()
  })

  it('still fetches reels for a licensed Instagram account', async () => {
    await loadFootageCandidates({} as never, {
      routine: { cleared_footage_accounts: [] } as never,
      accounts: [account({ platform: 'instagram', clips_allowed: true })],
    })
    expect(listRecentReelsForAccount).toHaveBeenCalledTimes(1)
  })
})

describe('ENG-1133 — which watched feed a collab came through', () => {
  const collab = { ...post('https://instagram.com/p/collab'), account: '@lovinabudhabi', foundThrough: '@lovindubai' }

  it('an owner we do not watch keeps the watched handle it came through', () => {
    const [kept] = dedupeWatchedPosts(
      [{ account: account({ handle: '@lovindubai' }), outcome: { posts: [collab] } }],
      [account({ handle: '@lovindubai' })],
    )
    expect(kept.foundThrough).toBe('@lovindubai')
  })

  it('an owner we DO watch counts as found through itself, even if its partner returned it first', () => {
    const polled = [account({ handle: '@LovinDubai' }), account({ handle: '@lovinabudhabi' })]
    const [kept] = dedupeWatchedPosts(
      // Only @lovindubai's read returned it (or it came first): still the owner is watched.
      [{ account: polled[0], outcome: { posts: [collab] } }, { account: polled[1], outcome: { posts: [] } }],
      polled,
    )
    expect(kept.foundThrough).toBe('@lovinabudhabi')
  })

  it('an owner on the watch list but not read this morning (clips only, or past the 16th) is still watched', () => {
    const [kept] = dedupeWatchedPosts(
      [{ account: account({ handle: '@lovindubai' }), outcome: { posts: [collab] } }],
      [account({ handle: '@lovindubai' }), account({ handle: 'https://www.instagram.com/LovinAbuDhabi/', read_for_ideas: false })],
    )
    expect(kept.foundThrough).toBe('@lovinabudhabi')
  })

  it('the same handle on another platform is not the watched account', () => {
    const [kept] = dedupeWatchedPosts(
      [{ account: account({ handle: '@lovindubai' }), outcome: { posts: [collab] } }],
      [account({ handle: '@lovindubai' }), account({ handle: '@lovinabudhabi', platform: 'tiktok' })],
    )
    expect(kept.foundThrough).toBe('@lovindubai')
  })
})
