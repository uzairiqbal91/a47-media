import { describe, expect, it, vi, beforeEach } from 'vitest'

vi.mock('@/lib/ingest/apify', () => ({
  isApifyConfigured: vi.fn(() => true),
  runActorBounded: vi.fn(),
  fetchDatasetItems: vi.fn(),
}))

import { fetchDatasetItems, isApifyConfigured, runActorBounded } from '@/lib/ingest/apify'
import {
  ACCOUNT_POSTS_ACTOR,
  ACCOUNT_POSTS_MAX,
  ACCOUNT_POST_CAPTION_CHARS,
  listRecentPostsForAccount,
  parseAccountPost,
} from '@/lib/ingest/instagram-account-posts'

/**
 * ENG-558 — reading what a watched Instagram account posted.
 *
 * The failure that matters most is the QUIET one: this runs unattended at 08:30 with nobody
 * watching, so every path that cannot produce a lead must produce an empty list rather than an
 * exception that takes the morning card with it.
 */
const ROW = {
  url: 'https://instagram.com/p/abc',
  caption: 'Fuel prices are up again this month',
  timestamp: '2026-09-07T04:00:00.000Z',
  type: 'Sidecar',
  likesCount: 120,
  commentsCount: 8,
}

beforeEach(() => {
  vi.mocked(isApifyConfigured).mockReturnValue(true)
  vi.mocked(runActorBounded).mockReset()
  vi.mocked(fetchDatasetItems).mockReset()
  vi.mocked(runActorBounded).mockResolvedValue({
    status: 'SUCCEEDED',
    datasetId: 'ds1',
    runId: 'run1',
    costUsd: 0.01,
  } as never)
  vi.mocked(fetchDatasetItems).mockResolvedValue([ROW] as never)
})

describe('parseAccountPost', () => {
  it('reads the caption, the permalink and the engagement', () => {
    expect(parseAccountPost(ROW, '@a47news')).toEqual({
      account: '@a47news',
      caption: 'Fuel prices are up again this month',
      postUrl: 'https://instagram.com/p/abc',
      postedAt: '2026-09-07T04:00:00.000Z',
      postType: 'Sidecar',
      engagement: 128,
    })
  })

  it('DROPS a post with no caption — there is nothing to steer on', () => {
    expect(parseAccountPost({ ...ROW, caption: '   ' }, '@a')).toBeNull()
  })

  it('DROPS a post with no permalink — an unverifiable lead becomes treated as a fact', () => {
    const { url, ...noUrl } = ROW
    expect(parseAccountPost(noUrl, '@a')).toBeNull()
  })

  it('reports engagement as null rather than 0 when the actor did not say', () => {
    // 0 is a real number about the post. `null` is a statement about our knowledge, and the card
    // says "engagement not reported" for it rather than claiming nobody engaged.
    const { likesCount, commentsCount, ...bare } = ROW
    expect(parseAccountPost(bare, '@a')?.engagement).toBeNull()
  })

  it('caps the caption rather than carrying a whole essay into the prompt', () => {
    const long = parseAccountPost({ ...ROW, caption: 'x'.repeat(5_000) }, '@a')
    expect(long?.caption).toHaveLength(ACCOUNT_POST_CAPTION_CHARS)
  })

  it('survives junk rows', () => {
    for (const junk of [null, undefined, 42, 'string', []]) {
      expect(parseAccountPost(junk, '@a')).toBeNull()
    }
  })
})

describe('listRecentPostsForAccount', () => {
  it('asks the POSTS actor for a username, not the reel actor for footage', async () => {
    await listRecentPostsForAccount({ handle: '@a47news', limit: 8 })

    const [actor, input] = vi.mocked(runActorBounded).mock.calls[0]
    expect(actor).toBe(ACCOUNT_POSTS_ACTOR)
    expect(input).toMatchObject({ username: ['a47news'], resultsType: 'posts', resultsLimit: 8 })
  })

  it('normalises the handle the actor is given', async () => {
    await listRecentPostsForAccount({ handle: '@A47News/', limit: 3 })
    expect(vi.mocked(runActorBounded).mock.calls[0][1]).toMatchObject({ username: ['a47news'] })
  })

  it('clamps the limit to the hard ceiling', async () => {
    await listRecentPostsForAccount({ handle: '@a', limit: 999 })
    expect(vi.mocked(runActorBounded).mock.calls[0][1]).toMatchObject({
      resultsLimit: ACCOUNT_POSTS_MAX,
    })
  })

  it('carries a cost cap — this runs unattended', async () => {
    await listRecentPostsForAccount({ handle: '@a', limit: 3 })
    const options = vi.mocked(runActorBounded).mock.calls[0][2] as { maxChargeUsd?: number }
    expect(options.maxChargeUsd).toBeGreaterThan(0)
  })

  it('returns NOTHING when Apify is not configured, rather than throwing', async () => {
    vi.mocked(isApifyConfigured).mockReturnValue(false)
    await expect(listRecentPostsForAccount({ handle: '@a', limit: 3 })).resolves.toEqual([])
    expect(runActorBounded).not.toHaveBeenCalled()
  })

  it('returns nothing for a run that did not succeed', async () => {
    vi.mocked(runActorBounded).mockResolvedValue({
      status: 'TIMED-OUT',
      datasetId: null,
      runId: 'r',
      costUsd: 0,
      indeterminate: true,
    } as never)
    await expect(listRecentPostsForAccount({ handle: '@a', limit: 3 })).resolves.toEqual([])
  })

  it('returns nothing when the actor throws — one dead handle is not a dead morning', async () => {
    vi.mocked(runActorBounded).mockRejectedValue(new Error('account is private'))
    await expect(listRecentPostsForAccount({ handle: '@a', limit: 3 })).resolves.toEqual([])
  })

  it('never returns a media URL — a watched post is read, never republished', async () => {
    vi.mocked(fetchDatasetItems).mockResolvedValue([
      { ...ROW, videoUrl: 'https://cdn/x.mp4', displayUrl: 'https://cdn/x.jpg' },
    ] as never)

    const [post] = await listRecentPostsForAccount({ handle: '@a', limit: 3 })
    // Not fetching the media is what makes "we never republish this" structural rather than a rule
    // somebody has to remember. There is nothing here for a later change to put on screen.
    expect(JSON.stringify(post)).not.toContain('x.mp4')
    expect(JSON.stringify(post)).not.toContain('x.jpg')
  })
})
