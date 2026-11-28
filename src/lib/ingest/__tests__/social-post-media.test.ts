/**
 * ENG-176 B — resolving a pasted social post to its image, so it can be a visual reference.
 *
 * The shape of the actor's response is a RECORDED one: verified live on 2026-07-26 against
 * `instagram.com/p/Da2NuNXD4iD/` — the exact post from the smoke test — which returned a `Sidecar`
 * (carousel) with `displayUrl`, ten `images`, `caption` and `ownerUsername`.
 *
 * The property that matters most is the failure direction. An unresolvable reference must degrade to
 * the existing honest "attach a screenshot", never throw into the turn and never hang it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const runMock = vi.fn()
const listItemsMock = vi.fn()
vi.mock('@/lib/ingest/apify', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/apify')>()
  return {
    ...actual,
    isApifyConfigured: () => true,
    // ENG-535 lifted the bounded actor run into `apify.ts` as `runActorBounded`, so this module no
    // longer reaches for `apifyClient().actor().call()`. The bound is now the SHARED one — and it
    // gained an `abort()` on the deadline, which the old `.call()` could not do: a run that
    // outlived the wait was abandoned but kept billing.
    runActorBounded: (...a: unknown[]) => runMock(...a),
    fetchDatasetItems: (...a: unknown[]) => listItemsMock(...a),
  }
})

const threadsMock = vi.fn()
vi.mock('@/lib/ai/threads-post', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/threads-post')>()
  return { ...actual, fetchThreadsPost: (...a: unknown[]) => threadsMock(...a) }
})
const monidMock = vi.fn(async (..._args: unknown[]): Promise<unknown> => null)
vi.mock('@/lib/ingest/monid-run', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/monid-run')>()
  return { ...actual, runMonidJson: (...a: unknown[]) => monidMock(...a) }
})
import { resolveSocialPostMedia, isResolvableSocialPost, parseInstagramMonidMedia, youtubeTranscriptFromMonid } from '@/lib/ingest/social-post-media'

/** The recorded live shape, trimmed to the fields this module reads. */
const SIDECAR_ROW = {
  type: 'Sidecar',
  shortCode: 'Da2NuNXD4iD',
  caption: 'Comment "RULEBOOK" and I will send you the complete guide.',
  displayUrl: 'https://scontent.cdninstagram.com/v/cover.jpg',
  images: [
    'https://scontent.cdninstagram.com/v/cover.jpg',
    'https://scontent.cdninstagram.com/v/slide2.jpg',
  ],
  ownerUsername: 'okaashish',
}

beforeEach(() => {
  vi.clearAllMocks()
  runMock.mockResolvedValue({ status: 'SUCCEEDED', datasetId: 'ds-1', costUsd: 0.004, runId: 'run-1' })
  listItemsMock.mockResolvedValue([SIDECAR_ROW])
})

describe('what counts as a resolvable post', () => {
  it('accepts Instagram posts, reels and TV', () => {
    for (const u of [
      'https://www.instagram.com/p/Da2NuNXD4iD/',
      'https://instagram.com/reel/ABC123/',
      'https://www.instagram.com/tv/XYZ/',
      'https://www.instagram.com/p/Da2NuNXD4iD/?utm_source=ig_web_copy_link',
    ]) {
      expect(isResolvableSocialPost(u), u).toBe(true)
    }
  })

  it('rejects a bare profile, a non-Instagram social host, and a lookalike domain', () => {
    // A profile is not a post — resolving one would hand back an arbitrary image the operator never
    // pointed at. The other hosts are deferred (KTD22) or simply not this.
    expect(isResolvableSocialPost('https://www.instagram.com/okaashish/')).toBe(false)
    expect(isResolvableSocialPost('https://x.com/a/status/1')).toBe(false)
    expect(isResolvableSocialPost('https://instagram.com.evil.example/p/ABC/')).toBe(false)
    expect(isResolvableSocialPost('https://reuters.com/p/ABC/')).toBe(false)
  })
})

describe('resolving', () => {
  it('returns the cover image, caption and author from the recorded shape', async () => {
    const media = await resolveSocialPostMedia('https://www.instagram.com/p/Da2NuNXD4iD/')
    expect(media?.imageUrl).toBe('https://scontent.cdninstagram.com/v/cover.jpg')
    expect(media?.authorHandle).toBe('@okaashish')
    expect(media?.caption).toContain('RULEBOOK')
  })

  it('falls back to the first carousel slide when displayUrl is absent', async () => {
    const { displayUrl: _drop, ...noDisplay } = SIDECAR_ROW
    listItemsMock.mockResolvedValue([noDisplay])
    const media = await resolveSocialPostMedia('https://www.instagram.com/p/Da2NuNXD4iD/')
    expect(media?.imageUrl).toBe('https://scontent.cdninstagram.com/v/cover.jpg')
  })

  it('drives the POSTS actor with directUrls — the call site ENG-558 should have copied', async () => {
    // ENG-558 — this suite covers the CORRECT `apify/instagram-scraper` call site and, until now,
    // asserted nothing whatsoever about the input it sends: the test below reads only
    // `mock.calls[0][2]`, the options bag. So the one shape a later caller would reasonably copy
    // was the one nothing pinned, and `instagram-account-posts.ts` copied a sibling actor's field
    // instead — `username`, which belongs to `apify/instagram-reel-scraper`.
    //
    // `runActorBounded` takes `Record<string, unknown>`, so the swap typechecks. Apify accepts it,
    // finds nothing to crawl, BILLS the run, and returns an empty dataset — no error, no alert, and
    // an empty result indistinguishable from a post that genuinely has no media.
    await resolveSocialPostMedia('https://www.instagram.com/p/Da2NuNXD4iD/')

    const [actor, input] = runMock.mock.calls[0] as [string, Record<string, unknown>]
    expect(actor).toBe('apify/instagram-scraper')
    expect(input).toMatchObject({
      directUrls: ['https://www.instagram.com/p/Da2NuNXD4iD/'],
      resultsType: 'posts',
      resultsLimit: 1,
    })
    // The paired negative, and the only assertion here that could have failed on the day the
    // confusion was made: a positive matcher tracks whatever the code does, while this one is a
    // standing statement about the vendor that the code has to keep satisfying.
    expect(input).not.toHaveProperty('username')
  })

  it('the run is BOUNDED and cost-capped — a chat turn cannot wait minutes', async () => {
    await resolveSocialPostMedia('https://www.instagram.com/p/Da2NuNXD4iD/')
    const opts = runMock.mock.calls[0][2] as {
      waitMs?: number
      timeoutSecs?: number
      maxChargeUsd?: number
    }
    // `maxItems` is a silent no-op on PAY_PER_EVENT actors; this is the cap that binds.
    expect(opts.maxChargeUsd).toBeGreaterThan(0)
    expect(opts.timeoutSecs).toBeGreaterThan(0)
    expect(opts.timeoutSecs).toBeLessThan(300) // well under the chat route's ceiling
    expect(opts.waitMs).toBe((opts.timeoutSecs ?? 0) * 1000)
  })
})

describe('every failure degrades to the honest refusal', () => {
  it('a run that did not succeed returns null', async () => {
    runMock.mockResolvedValue({ status: 'TIMED-OUT', datasetId: 'ds-1', costUsd: null, runId: 'run-1', indeterminate: true })
    expect(await resolveSocialPostMedia('https://www.instagram.com/p/ABC/')).toBeNull()
  })

  it('an empty dataset returns null', async () => {
    listItemsMock.mockResolvedValue([])
    expect(await resolveSocialPostMedia('https://www.instagram.com/p/ABC/')).toBeNull()
  })

  it('a row with no usable image returns null rather than a broken reference', async () => {
    listItemsMock.mockResolvedValue([{ type: 'Video', ownerUsername: 'x' }])
    expect(await resolveSocialPostMedia('https://www.instagram.com/p/ABC/')).toBeNull()
  })

  it('a THROW from the actor is swallowed — it must never break the turn', async () => {
    runMock.mockRejectedValue(new Error('apify exploded'))
    await expect(resolveSocialPostMedia('https://www.instagram.com/p/ABC/')).resolves.toBeNull()
  })

  it('a non-post url is never sent to the actor at all — no spend on a guess', async () => {
    expect(await resolveSocialPostMedia('https://reuters.com/world/story')).toBeNull()
    expect(runMock).not.toHaveBeenCalled()
  })

  it('a failed Apify run falls through to Monid (ENG-1118)', async () => {
    runMock.mockResolvedValue({ status: 'FAILED', datasetId: null, costUsd: 0.004, runId: 'run-1' })
    monidMock.mockResolvedValueOnce({
      caption: { text: 'From TikHub' },
      user: { username: 'nasa' },
      image_versions2: { candidates: [{ url: 'https://scontent.cdninstagram.com/v/cover.jpg' }] },
    })
    const media = await resolveSocialPostMedia('https://www.instagram.com/p/ABC/')
    expect(media).toMatchObject({
      caption: 'From TikHub',
      imageUrl: 'https://scontent.cdninstagram.com/v/cover.jpg',
      authorHandle: '@nasa',
    })
  })
})

describe('youtubeTranscriptFromMonid', () => {
  it('joins caption segments into one transcript', () => {
    expect(youtubeTranscriptFromMonid({
      transcript: [{ text: 'Hello' }, { text: 'Moon' }],
    })).toBe('Hello Moon')
  })
})

describe('parseInstagramMonidMedia', () => {
  it('reads caption, author and CDN photos off a TikHub-shaped payload', () => {
    const media = parseInstagramMonidMedia({
      data: {
        caption: { text: 'Moon night' },
        user: { username: 'nasa' },
        image_versions2: { candidates: [{ url: 'https://scontent.cdninstagram.com/v/a.jpg' }] },
      },
    }, 'https://www.instagram.com/p/ABC/')
    expect(media).toMatchObject({
      caption: 'Moon night',
      authorHandle: '@nasa',
      imageUrl: 'https://scontent.cdninstagram.com/v/a.jpg',
      kind: 'image',
    })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// ENG-567 — every slide of a carousel, in order. Shape recorded live 2026-09-07: five carousels on
// @a47news.ai all came back as `Sidecar` with `childPosts[]` = one entry per slide, cover first.
// ─────────────────────────────────────────────────────────────────────────────
describe('carousel slides (ENG-567)', () => {
  const child = (n: number, extra: Record<string, unknown> = {}) => ({
    id: `c${n}`,
    type: 'Image',
    displayUrl: `https://scontent.cdninstagram.com/v/slide${n}.jpg`,
    ...extra,
  })

  it('a Sidecar yields one slide per child, in order, cover first', async () => {
    listItemsMock.mockResolvedValue([{
      ...SIDECAR_ROW,
      displayUrl: 'https://scontent.cdninstagram.com/v/slide1.jpg',
      childPosts: [child(1), child(2), child(3)],
    }])
    const media = await resolveSocialPostMedia('https://www.instagram.com/p/Da2NuNXD4iD/')
    expect(media?.slides.map((s) => s.index)).toEqual([1, 2, 3])
    expect(media?.slides[0]).toEqual({ index: 1, kind: 'image', url: 'https://scontent.cdninstagram.com/v/slide1.jpg' })
    expect(media?.slides[2]).toEqual({ index: 3, kind: 'image', url: 'https://scontent.cdninstagram.com/v/slide3.jpg' })
    expect(media?.imageUrl).toBe('https://scontent.cdninstagram.com/v/slide1.jpg')
  })

  it('a video child is a video slide, named so the reader can say it was not read', async () => {
    listItemsMock.mockResolvedValue([{
      ...SIDECAR_ROW,
      childPosts: [child(1), child(2, { type: 'Video', videoUrl: 'https://instagram.fvgo3-2.fna.fbcdn.net/o1/v/clip.mp4', videoDuration: 12.4 }), child(3)],
    }])
    const media = await resolveSocialPostMedia('https://www.instagram.com/p/Da2NuNXD4iD/')
    expect(media?.slides[1]).toEqual({
      index: 2,
      kind: 'video',
      posterUrl: 'https://scontent.cdninstagram.com/v/slide2.jpg',
      durationSeconds: 12.4,
    })
  })

  it('a single-image post is one slide; a Sidecar with no readable children falls back to the cover', async () => {
    const { images: _i, ...single } = SIDECAR_ROW
    listItemsMock.mockResolvedValue([{ ...single, type: 'Image' }])
    expect((await resolveSocialPostMedia('https://www.instagram.com/p/ABC/'))?.slides).toHaveLength(1)
    listItemsMock.mockResolvedValue([{ ...SIDECAR_ROW, childPosts: [{ junk: true }, null] }])
    expect((await resolveSocialPostMedia('https://www.instagram.com/p/ABC/'))?.slides).toHaveLength(1)
  })

  it('is capped at 20 slides', async () => {
    listItemsMock.mockResolvedValue([{ ...SIDECAR_ROW, childPosts: Array.from({ length: 30 }, (_, i) => child(i + 1)) }])
    const media = await resolveSocialPostMedia('https://www.instagram.com/p/ABC/')
    expect(media?.slides).toHaveLength(20)
  })
})

describe('ENG-777 — the kind of post, decided from the row before anything is charged', () => {
  it('a Sidecar row is a carousel and carries its timestamp', async () => {
    listItemsMock.mockResolvedValue([{ ...SIDECAR_ROW, timestamp: '2026-09-18T10:00:00.000Z' }])
    const media = await resolveSocialPostMedia('https://www.instagram.com/p/Da2NuNXD4iD/')
    expect(media?.kind).toBe('carousel')
    expect(media?.postedAt).toBe('2026-09-18T10:00:00.000Z')
  })

  it('an Image row is a single image; a Video row (or a videoUrl) is a video', async () => {
    listItemsMock.mockResolvedValue([{ ...SIDECAR_ROW, type: 'Image', images: [] }])
    expect((await resolveSocialPostMedia('https://www.instagram.com/p/Da2NuNXD4iD/'))?.kind).toBe('image')
    listItemsMock.mockResolvedValue([{ ...SIDECAR_ROW, type: 'Video', images: [], videoUrl: 'https://scontent.cdninstagram.com/v/clip.mp4' }])
    expect((await resolveSocialPostMedia('https://www.instagram.com/p/Da2NuNXD4iD/'))?.kind).toBe('video')
  })

  it('records the Apify spend on the workspace ledger when a sink is given', async () => {
    const inserts: Array<Record<string, unknown>> = []
    const service = { from: () => ({ insert: async (row: Record<string, unknown>) => { inserts.push(row); return { error: null } } }) }
    await resolveSocialPostMedia('https://www.instagram.com/p/Da2NuNXD4iD/', {
      service: service as never, workspaceId: '11111111-1111-1111-1111-111111111111', actorUserId: 'user-1',
    })
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({ client_workspace_id: '11111111-1111-1111-1111-111111111111', actor_user_id: 'user-1' })
  })
})

describe('ENG-774 — a Threads post resolves through its embed, with no Apify run', () => {
  const THREADS = 'https://www.threads.com/@nasa/post/DdhbVBwlRP_'
  it('is resolvable, and yields caption + every photo as slides (carousel) without touching Apify', async () => {
    expect(isResolvableSocialPost(THREADS)).toBe(true)
    expect(isResolvableSocialPost('https://www.threads.com/@nasa')).toBe(false)
    threadsMock.mockResolvedValueOnce({ ok: true, post: { text: 'Moon Joy', authorHandle: 'nasa', images: ['https://scontent.cdninstagram.com/a.jpg', 'https://scontent.cdninstagram.com/b.jpg'], postUrl: THREADS } })
    const media = await resolveSocialPostMedia(THREADS)
    expect(media).toMatchObject({ imageUrl: 'https://scontent.cdninstagram.com/a.jpg', caption: 'Moon Joy', authorHandle: '@nasa', kind: 'carousel' })
    expect(media?.slides.map((s) => s.index)).toEqual([1, 2])
    expect(runMock).not.toHaveBeenCalled()
  })
  it('a text-only Threads post (no photos) resolves to nothing — there is no image to look at', async () => {
    threadsMock.mockResolvedValueOnce({ ok: true, post: { text: 'words only', authorHandle: 'nasa', images: [], postUrl: THREADS } })
    expect(await resolveSocialPostMedia(THREADS)).toBeNull()
  })
})

describe('ENG-2444 phase 2c — the carousel photo desk\'s time box', () => {
  it('fits the Apify run inside the deadline and reads no backup', async () => {
    listItemsMock.mockResolvedValue([])
    const now = Date.now()
    const media = await resolveSocialPostMedia('https://www.instagram.com/p/Da2NuNXD4iD/', undefined, { deadlineAt: now + 40_000, backup: false })
    expect(media).toBeNull()
    const limits = runMock.mock.calls[0][2] as { timeoutSecs: number; waitMs: number }
    expect(limits.waitMs).toBeLessThanOrEqual(30_000)
    expect(limits.timeoutSecs * 1000).toBeLessThan(limits.waitMs)
    expect(monidMock).not.toHaveBeenCalled()
  })

  it('starts no run with too little left', async () => {
    const media = await resolveSocialPostMedia('https://www.instagram.com/p/Da2NuNXD4iD/', undefined, { deadlineAt: Date.now() + 20_000, backup: false })
    expect(media).toBeNull()
    expect(runMock).not.toHaveBeenCalled()
  })

  it('without options, the limits and the backup are as before', async () => {
    listItemsMock.mockResolvedValue([])
    await resolveSocialPostMedia('https://www.instagram.com/p/Da2NuNXD4iD/')
    expect(runMock.mock.calls[0][2]).toMatchObject({ timeoutSecs: 75, waitMs: 75_000 })
    expect(monidMock).toHaveBeenCalled()
  })
})
