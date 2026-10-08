/**
 * ENG-577 — `read_social_account`, the parts that decide what an operator is told.
 *
 * The two properties worth pinning are not "does it call Apify". They are:
 *  - a MISSING like count never becomes a zero, and never outranks a post that was measured;
 *  - "we could not read it" never reaches the operator as "they posted nothing".
 * Both are false-claim shapes: one invents engagement, the other invents silence.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-1144 — charges go to the workspace's billing account, never the acting human.
vi.mock('@/lib/usage/workspace-payer', async (importOriginal) =>
  (await import('@/lib/usage/__tests__/payer-test-double')).clientPaysDouble(await importOriginal()))

vi.mock('@/lib/ingest/instagram-account-posts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ingest/instagram-account-posts')>()
  return { ...actual, readRecentPostsForAccount: vi.fn() }
})

const { readRecentPostsForAccount } = await import('@/lib/ingest/instagram-account-posts')
const { parseInstagramAccountRef, readAccountPostsForWorkspace } = await import(
  '@/lib/agent/read-account-posts-service'
)

type Rpc = ReturnType<typeof vi.fn>

function clientWith(rpc: Rpc) {
  return { rpc } as unknown as Parameters<typeof readAccountPostsForWorkspace>[0]
}

const okRpc = () => vi.fn().mockResolvedValue({ error: null })

const post = (over: Partial<Record<string, unknown>> = {}) => ({
  account: '@lovindubai',
  ownerConfirmed: true,
  caption: 'A caption',
  postUrl: 'https://www.instagram.com/p/A/',
  postedAt: '2026-09-08T04:00:00.000Z',
  postType: 'Sidecar',
  engagement: 100,
  likes: 100,
  comments: 0,
  // ENG-598 — `views` joined AccountPost so ENG-599's "100 likes OR 5,000 views" bar has both
  // halves. Null here is the honest default: a Sidecar is a still image and reports none.
  views: null,
  ...over,
})

const input = {
  workspaceId: 'ws-1',
  publisherUserId: 'user-1',
  account: 'https://www.instagram.com/lovindubai/',
  limit: 5,
  windowHours: 24,
  idempotencyKey: 'key-1',
}

describe('parseInstagramAccountRef', () => {
  it('takes a profile URL, a bare handle and an @handle', () => {
    for (const raw of [
      'https://www.instagram.com/lovindubai/',
      'https://instagram.com/lovindubai',
      'lovindubai',
      '@lovindubai',
      '@LovinDubai',
    ]) {
      expect(parseInstagramAccountRef(raw)).toEqual({ ok: true, handle: 'lovindubai' })
    }
  })

  /**
   * The one that would have been a silent wrong answer rather than an error: `/p/DAbc123/`
   * normalised as a handle is the profile `@p`, a real account belonging to somebody else. The
   * operator would have been shown a stranger's posts as though they were the ones they asked for.
   */
  it('refuses a single-post link instead of reading it as the handle "p"', () => {
    for (const raw of [
      'https://www.instagram.com/p/DAbc123/',
      'https://www.instagram.com/reel/DAbc123/',
      'https://www.instagram.com/reels/DAbc123/',
      'https://www.instagram.com/stories/lovindubai/123/',
    ]) {
      const parsed = parseInstagramAccountRef(raw)
      expect(parsed.ok).toBe(false)
      expect(parsed.ok === false && parsed.message).toMatch(/ONE post/)
    }
  })

  it('refuses a non-Instagram host by name', () => {
    const parsed = parseInstagramAccountRef('https://www.tiktok.com/@lovindubai')
    expect(parsed.ok).toBe(false)
    expect(parsed.ok === false && parsed.message).toMatch(/tiktok\.com is not one/)
  })
})

describe('readAccountPostsForWorkspace', () => {
  beforeEach(() => {
    vi.mocked(readRecentPostsForAccount).mockReset()
  })

  it('refuses an unusable account before charging anything', async () => {
    const rpc = okRpc()
    const result = await readAccountPostsForWorkspace(clientWith(rpc), {
      ...input,
      account: 'https://www.instagram.com/p/DAbc123/',
    })
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.charged).toBe(false)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('ranks by likes and sorts an unreported count LAST, keeping it null', async () => {
    vi.mocked(readRecentPostsForAccount).mockResolvedValue({
      status: 'ok',
      windowHours: 24,
      posts: [
        post({ postUrl: 'https://www.instagram.com/p/NULL/', likes: null, comments: null }),
        post({ postUrl: 'https://www.instagram.com/p/LOW/', likes: 10 }),
        post({ postUrl: 'https://www.instagram.com/p/HIGH/', likes: 9_000 }),
      ],
    })

    const result = await readAccountPostsForWorkspace(clientWith(okRpc()), input)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.result.posts.map((p) => p.post_url)).toEqual([
      'https://www.instagram.com/p/HIGH/',
      'https://www.instagram.com/p/LOW/',
      'https://www.instagram.com/p/NULL/',
    ])
    // Not 0 — an unreported count that renders as zero is a measurement nobody made.
    expect(result.result.posts.at(-1)?.likes).toBeNull()
    expect(result.result.ranked_by).toBe('likes')
  })

  /**
   * `engagement` would rank these the other way round (1_300 vs 1_000), which is exactly why
   * ENG-577 split the halves apart: the operator asked for the most LIKED.
   */
  it('ranks on likes, not on likes + comments', async () => {
    vi.mocked(readRecentPostsForAccount).mockResolvedValue({
      status: 'ok',
      windowHours: 24,
      posts: [
        post({ postUrl: 'https://www.instagram.com/p/CHATTY/', likes: 400, comments: 900, engagement: 1_300 }),
        post({ postUrl: 'https://www.instagram.com/p/LIKED/', likes: 1_000, comments: 0, engagement: 1_000 }),
      ],
    })

    const result = await readAccountPostsForWorkspace(clientWith(okRpc()), input)
    expect(result.ok && result.result.posts[0].post_url).toBe('https://www.instagram.com/p/LIKED/')
  })

  it('reports the window the READ used, not the one that was asked for', async () => {
    vi.mocked(readRecentPostsForAccount).mockResolvedValue({
      status: 'ok', windowHours: 48, posts: [post()],
    })
    const result = await readAccountPostsForWorkspace(clientWith(okRpc()), {
      ...input, windowHours: 500,
    })
    expect(result.ok && result.result.window_hours).toBe(48)
  })

  it.each([
    ['unavailable', /read failed/i],
    ['indeterminate', /inconclusive/i],
  ] as const)('never reports a failed read (%s) as the account being quiet', async (status, matcher) => {
    vi.mocked(readRecentPostsForAccount).mockResolvedValue({
      status, windowHours: 24, posts: [], detail: 'boom',
    })

    const result = await readAccountPostsForWorkspace(clientWith(okRpc()), input)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.result.status).toBe(status)
    expect(result.result.note).toMatch(matcher)
    expect(result.result.note).not.toMatch(/did not post|posted nothing/i)
  })

  it('hedges an empty-but-successful read rather than asserting silence', async () => {
    vi.mocked(readRecentPostsForAccount).mockResolvedValue({
      status: 'nothing_in_window', windowHours: 24, posts: [],
    })
    const result = await readAccountPostsForWorkspace(clientWith(okRpc()), input)
    expect(result.ok && result.result.note).toMatch(/private, renamed or deleted/)
    expect(result.ok && result.result.posts_returned).toBe(0)
  })

  it('charges before the read and refunds when the read throws', async () => {
    vi.mocked(readRecentPostsForAccount).mockRejectedValue(new Error('kaboom'))
    const rpc = okRpc()

    const result = await readAccountPostsForWorkspace(clientWith(rpc), input)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.charged).toBe(true)
    expect(result.refunded).toBe(true)
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(['deduct_credits', 'refund_credits'])
  })

  it('does not read when the charge fails', async () => {
    const rpc = vi.fn().mockResolvedValue({ error: { message: 'Insufficient credits' } })
    const result = await readAccountPostsForWorkspace(clientWith(rpc), input)
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.reason).toBe('insufficient_credits')
    expect(readRecentPostsForAccount).not.toHaveBeenCalled()
  })
})
