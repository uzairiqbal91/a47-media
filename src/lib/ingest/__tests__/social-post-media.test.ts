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

const callMock = vi.fn()
const listItemsMock = vi.fn()
vi.mock('@/lib/ingest/apify', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/apify')>()
  return {
    ...actual,
    isApifyConfigured: () => true,
    apifyClient: () => ({ actor: () => ({ call: (...a: unknown[]) => callMock(...a) }) }),
    fetchDatasetItems: (...a: unknown[]) => listItemsMock(...a),
  }
})

import { resolveSocialPostMedia, isResolvableSocialPost } from '@/lib/ingest/social-post-media'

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
  callMock.mockResolvedValue({ status: 'SUCCEEDED', defaultDatasetId: 'ds-1' })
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

  it('the run is BOUNDED and cost-capped — a chat turn cannot wait minutes', async () => {
    await resolveSocialPostMedia('https://www.instagram.com/p/Da2NuNXD4iD/')
    const opts = callMock.mock.calls[0][1] as {
      waitSecs?: number
      timeout?: number
      maxTotalChargeUsd?: number
    }
    // `maxItems` is a silent no-op on PAY_PER_EVENT actors; this is the cap that binds.
    expect(opts.maxTotalChargeUsd).toBeGreaterThan(0)
    expect(opts.waitSecs).toBeGreaterThan(0)
    expect(opts.waitSecs).toBeLessThan(300) // well under the chat route's ceiling
    expect(opts.timeout).toBe(opts.waitSecs)
  })
})

describe('every failure degrades to the honest refusal', () => {
  it('a run that did not succeed returns null', async () => {
    callMock.mockResolvedValue({ status: 'TIMED-OUT', defaultDatasetId: 'ds-1' })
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
    callMock.mockRejectedValue(new Error('apify exploded'))
    await expect(resolveSocialPostMedia('https://www.instagram.com/p/ABC/')).resolves.toBeNull()
  })

  it('a non-post url is never sent to the actor at all — no spend on a guess', async () => {
    expect(await resolveSocialPostMedia('https://reuters.com/world/story')).toBeNull()
    expect(callMock).not.toHaveBeenCalled()
  })
})
