// @vitest-environment node
/**
 * ENG-1196 — a chat reel also looks through the client's watched Instagram accounts: only accounts
 * whose clips may be used and reposted, recent videos whose caption tells the story, never a
 * never-repost account, read once for every story.
 */
import { describe, expect, it, vi } from 'vitest'

import { interleave, storyVideosFromPosts, watchListInstagramAccounts, watchListVideosForStory } from '../chat-watch-list'

const post = (n: number, caption: string, extra: Record<string, unknown> = {}) => ({
  account: `@acct${n}`, ownerConfirmed: true, caption, postUrl: `https://www.instagram.com/reel/p${n}/`, postedAt: '2026-10-09T05:00:00Z',
  postType: 'Video', engagement: null, likes: 100 * n, comments: null, views: 1000 * n, ...extra,
}) as never

function service(rows: unknown[]) {
  return { from: () => ({ select: () => ({ eq: async () => ({ data: rows, error: null }) }) }) } as never
}

describe('the accounts', () => {
  it('Instagram only, read for ideas and reposting on (clips_allowed does not matter), deduplicated, at most 6', async () => {
    const accounts = [
      { handle: '@lovindubai', platform: 'instagram' },
      { handle: 'dxbmediaoffice', platform: 'instagram', read_for_ideas: false },
      { handle: '@timeoutdubai', platform: 'instagram', clips_allowed: false, repost_videos: true },
      { handle: '@takedown', platform: 'instagram', repost_videos: false },
      { handle: '@tiktoker', platform: 'tiktok' },
      ...Array.from({ length: 8 }, (_, i) => ({ handle: `@more${i}` })),
    ]
    const handles = await watchListInstagramAccounts(service([{ cleared_footage_accounts: accounts }, { cleared_footage_accounts: [{ handle: '@LovinDubai' }] }]), 'ws-1')
    expect(handles[0]).toBe('@lovindubai')
    expect(handles).not.toContain('@dxbmediaoffice')
    expect(handles).not.toContain('@takedown')
    expect(handles).not.toContain('@tiktoker')
    expect(handles).toContain('@timeoutdubai')
    expect(handles).toHaveLength(6)
  })
})

describe('the story\'s videos', () => {
  const story = 'Dubai Miracle Garden reopens for its new season with new floral displays'
  it('videos whose caption tells the story, most watched first; not a photo, not another story, not a never-repost account', () => {
    const posts = [
      post(1, 'Dubai Miracle Garden reopens today for the new season, with brand new floral displays and a new tunnel'),
      post(2, 'The Miracle Garden in Dubai reopens for its new season this weekend: new floral displays everywhere'),
      post(3, 'Dubai Miracle Garden reopens with new floral displays for the season', { postType: 'Image' }),
      post(4, 'Heavy rain expected across the UAE this weekend, says the weather centre'),
      post(5, 'Dubai Miracle Garden reopens for the new season with new floral displays', { account: '@blocked' }),
    ]
    const found = storyVideosFromPosts(story, posts, new Set(['instagram:@blocked']))
    expect(found.map((v) => v.account)).toEqual(['@acct2', '@acct1'])
    expect(found[0]).toMatchObject({ platform: 'instagram', postUrl: 'https://www.instagram.com/reel/p2/' })
  })

  it('one read per account for every story; a failed read or an empty list gives none', async () => {
    const read = vi.fn(async () => ({ status: 'ok', posts: [post(1, 'Global Village opens its new season in Dubai with more pavilions than ever')], windowHours: 24 }))
    const map = await watchListVideosForStory(service([{ cleared_footage_accounts: [{ handle: '@a' }, { handle: '@b' }] }]), { workspaceId: 'ws-1', stories: ['Global Village opens its new season in Dubai', 'Rain alert'], blocked: new Set(), sink: {} as never }, { read: read as never })
    expect(read).toHaveBeenCalledTimes(2)
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ handle: '@a', windowHours: 24, maxChargeUsd: 0.05 }), expect.anything())
    expect(map.get('Global Village opens its new season in Dubai')).toHaveLength(1)
    expect(map.get('Rain alert')).toEqual([])
    const none = await watchListVideosForStory(service([]), { workspaceId: 'ws-1', stories: ['x'], blocked: new Set(), sink: {} as never }, { read: read as never })
    expect(none.get('x')).toEqual([])
  })

  it('the watch list\'s best, then the search\'s, in turn', () => {
    expect(interleave(['i1', 'i2'], ['s1', 's2', 's3'])).toEqual(['i1', 's1', 'i2', 's2', 's3'])
  })
})
