import { describe, expect, it, vi, beforeEach } from 'vitest'

vi.mock('@/lib/ingest/apify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ingest/apify')>()
  return {
    // NOT mocked: the profile-url builder is the thing under test in the `directUrls` assertions.
    normalizeInstagramProfileUrl: actual.normalizeInstagramProfileUrl,
    isApifyConfigured: vi.fn(() => true),
    runActorBounded: vi.fn(),
    fetchDatasetItems: vi.fn(),
  }
})

vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn(async () => undefined) }))
vi.mock('@/lib/clip-reel/fetch-instagram-clip', () => ({
  recordApifyCost: vi.fn(async () => undefined),
}))

import { fetchDatasetItems, isApifyConfigured, runActorBounded } from '@/lib/ingest/apify'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { recordApifyCost } from '@/lib/clip-reel/fetch-instagram-clip'
import {
  ACCOUNT_POSTS_ACTOR,
  ACCOUNT_POSTS_MAX,
  ACCOUNT_POSTS_WINDOW_HOURS,
  ACCOUNT_POST_CAPTION_CHARS,
  listRecentPostsForAccount,
  parseAccountPost,
} from '@/lib/ingest/instagram-account-posts'

const SINK = { service: {} as never, workspaceId: 'w1', actorUserId: 'u1' }

/**
 * ENG-558 — reading what a watched Instagram account posted.
 *
 * The failure that matters most is the QUIET one: this runs unattended at 08:30 with nobody
 * watching, so every path that cannot produce a lead must produce an empty list rather than an
 * exception that takes the morning card with it.
 */
const ROW = {
  url: 'https://instagram.com/p/abc',
  ownerUsername: 'a47news',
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
  vi.mocked(reportOpsAlert).mockClear()
  vi.mocked(recordApifyCost).mockClear()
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
      ownerConfirmed: true,
      caption: 'Fuel prices are up again this month',
      postUrl: 'https://instagram.com/p/abc',
      postedAt: '2026-09-07T04:00:00.000Z',
      postType: 'Sidecar',
      engagement: 128,
      // ENG-577 — the halves are kept alongside the sum. `engagement` still answers "does this have
      // traction" for the morning card; only `likes` can answer "the most LIKED".
      likes: 120,
      comments: 8,
      // ENG-598 — `views` joined the shape so ENG-599's "100 likes OR 5,000 views" bar has both
      // halves. This fixture is a Sidecar (a still carousel), which reports no view count — so null
      // here is the honest value and not a placeholder.
      views: null,
      // ENG-1033 — the video's length, for the 8 s–5 min rule. A Sidecar has none.
      durationSeconds: null,
      // ENG-1133 — the watched account the post was found through (the owner here).
      foundThrough: '@a47news',
    })
  })

  it('reads a video post’s view count, and keeps a still’s as null (ENG-598)', () => {
    // The bar's second half is unmeasurable unless this crosses the parser. A `videoViewCount` of
    // 0 must also survive as 0 rather than being collapsed to null by a falsy check.
    const video = { ...(ROW as Record<string, unknown>), type: 'Video', videoViewCount: 41_200 }
    expect(parseAccountPost(video, '@a47news')?.views).toBe(41_200)
    const unwatched = { ...(ROW as Record<string, unknown>), type: 'Video', videoViewCount: 0 }
    expect(parseAccountPost(unwatched, '@a47news')?.views).toBe(0)
    expect(parseAccountPost(ROW, '@a47news')?.views).toBeNull()
  })

  /**
   * ENG-577 — the null must survive to the caller. `engagement` collapses an unreported pair to
   * null already; the halves have to do the same, because a 0 here would be ranked against posts
   * whose likes were actually measured.
   */
  it('keeps an unreported like or comment count as null, never 0', () => {
    const { likesCount: _likes, commentsCount: _comments, ...bare } = ROW as Record<string, unknown>
    expect(parseAccountPost(bare, '@a47news')).toMatchObject({
      engagement: null,
      likes: null,
      comments: null,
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

  it('credits the account the ROW owns, not the one we queried', () => {
    // Asking for @nasa's recent posts returns collabs and reposts owned by other accounts —
    // `fetch-instagram-clip.ts` measured exactly this. Stamping the queried handle on all of them
    // puts a claim on the morning card that is wrong for every repost.
    const post = parseAccountPost({ ...ROW, ownerUsername: 'Collaborator' }, '@nasa')
    expect(post?.account).toBe('@collaborator')
    expect(post?.ownerConfirmed).toBe(true)
  })

  it('falls back to the queried handle and SAYS it is unconfirmed', () => {
    const { ownerUsername, ...noOwner } = ROW
    const post = parseAccountPost(noOwner, '@nasa')
    expect(post?.account).toBe('@nasa')
    // The loader renders "is where this surfaced" rather than "posted this" for exactly this case.
    expect(post?.ownerConfirmed).toBe(false)
  })

  it('trims the fields it carries, so no newline reaches the middle of a prompt line', () => {
    const post = parseAccountPost(
      { ...ROW, type: 'Sidecar\n', url: '  https://instagram.com/p/abc  ' },
      '@a',
    )
    expect(post?.postType).toBe('Sidecar')
    expect(post?.postUrl).toBe('https://instagram.com/p/abc')
  })

  it('survives junk rows', () => {
    for (const junk of [null, undefined, 42, 'string', []]) {
      expect(parseAccountPost(junk, '@a')).toBeNull()
    }
  })
})

describe('listRecentPostsForAccount', () => {
  it('drives the posts actor with directUrls — it has NO username input', async () => {
    // The field this used to pass, `username`, belongs to the REEL scraper. Apify accepts the run,
    // finds nothing to crawl, bills it, and returns an empty dataset: the whole feature dead in
    // production while still spending. Both other call sites of this actor use `directUrls`.
    await listRecentPostsForAccount({ handle: '@a47news', limit: 8 })

    const [actor, input] = vi.mocked(runActorBounded).mock.calls[0]
    expect(actor).toBe(ACCOUNT_POSTS_ACTOR)
    expect(input).toMatchObject({
      directUrls: ['https://www.instagram.com/a47news/'],
      resultsType: 'posts',
      resultsLimit: 8,
    })
    expect(input).not.toHaveProperty('username')
  })

  it('normalises the handle into the profile url the actor is given', async () => {
    await listRecentPostsForAccount({ handle: '@A47News/', limit: 3 })
    expect(vi.mocked(runActorBounded).mock.calls[0][1]).toMatchObject({
      directUrls: ['https://www.instagram.com/a47news/'],
    })
  })

  it('asks only for today\'s posts, and skips the pinned one', async () => {
    // Without a window, a rival whose pinned post is a two-year-old promo with 40,000 likes is the
    // highest-traction lead on the card every single morning.
    const now = new Date('2026-09-07T04:30:00.000Z')
    await listRecentPostsForAccount({ handle: '@a', limit: 3, now })

    const input = vi.mocked(runActorBounded).mock.calls[0][1] as Record<string, unknown>
    expect(input.skipPinnedPosts).toBe(true)
    expect(new Date(input.onlyPostsNewerThan as string).getTime()).toBe(
      now.getTime() - ACCOUNT_POSTS_WINDOW_HOURS * 3_600_000,
    )
  })

  it('records what Apify charged, even for a run that produced nothing usable', async () => {
    vi.mocked(fetchDatasetItems).mockResolvedValue([] as never)
    await listRecentPostsForAccount({ handle: '@a', limit: 3 }, SINK)

    expect(recordApifyCost).toHaveBeenCalledWith(
      SINK,
      expect.objectContaining({ runId: 'run1', costUsd: 0.01 }),
      'instagram_account_posts',
    )
  })

  it('ESCALATES an indeterminate run rather than logging it as a failure', async () => {
    // AGENTS.md: an unknown external effect is observed or escalated, never treated as failed. This
    // run may have succeeded and been charged after we stopped listening.
    vi.mocked(runActorBounded).mockResolvedValue({
      status: 'UNKNOWN',
      datasetId: null,
      runId: 'r9',
      costUsd: 0.04,
      indeterminate: true,
    } as never)

    await expect(listRecentPostsForAccount({ handle: '@a', limit: 3 }, SINK)).resolves.toEqual([])
    expect(reportOpsAlert).toHaveBeenCalledWith(
      SINK.service,
      expect.objectContaining({ kind: 'watched_account_posts_indeterminate', dedupeKey: 'r9' }),
    )
    // And it was still billed, so the ledger row exists too.
    expect(recordApifyCost).toHaveBeenCalled()
  })

  it('clamps the limit to the hard ceiling', async () => {
    await listRecentPostsForAccount({ handle: '@a', limit: 999 })
    expect(vi.mocked(runActorBounded).mock.calls[0][1]).toMatchObject({
      resultsLimit: ACCOUNT_POSTS_MAX,
    })
  })

  it('lets the morning lift the ceiling and the cap for its own read only (Andre, 6 Oct 2026)', async () => {
    await listRecentPostsForAccount({ handle: '@a', limit: 150, maxPosts: 150, maxChargeUsd: 0.4, windowHours: 24 })
    expect(vi.mocked(runActorBounded).mock.calls[0][1]).toMatchObject({ resultsLimit: 150 })
    expect((vi.mocked(runActorBounded).mock.calls[0][2] as { maxChargeUsd?: number }).maxChargeUsd).toBe(0.4)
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

describe('a hidden like count is not a count (ENG-599)', () => {
  /**
   * MEASURED 2026-09-10: 5 of 334 posts across A47 News's real watched accounts returned
   * `likesCount: -1` — Instagram's way of saying the account has hidden it.
   *
   * Passed through as a number, -1 sorts BELOW a post with zero likes, silently fails every
   * traction bar, and reaches a client as "-1 likes".
   */
  it('reads Instagram’s -1 as “not reported”, not as a number', () => {
    const hidden = { ...(ROW as Record<string, unknown>), likesCount: -1 }
    const post = parseAccountPost(hidden, '@a47news')
    expect(post?.likes).toBeNull()
    // `engagement` is likes + comments. With likes unknown it must fall back to the half it has,
    // not silently add a negative into the sum.
    expect(post?.engagement).toBe(8)
  })

  it('keeps a genuine zero as zero', () => {
    // The distinction the whole fix rests on: nobody liked it (0) versus we cannot see (null).
    const unliked = { ...(ROW as Record<string, unknown>), likesCount: 0 }
    expect(parseAccountPost(unliked, '@a47news')?.likes).toBe(0)
  })

  it('applies to every count, not only likes', () => {
    const hidden = {
      ...(ROW as Record<string, unknown>),
      likesCount: -1, commentsCount: -1, videoViewCount: -1, type: 'Video',
    }
    const post = parseAccountPost(hidden, '@a47news')
    expect(post?.likes).toBeNull()
    expect(post?.comments).toBeNull()
    expect(post?.views).toBeNull()
    expect(post?.engagement).toBeNull()
  })
})
