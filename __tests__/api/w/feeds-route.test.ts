/**
 * ENG-551 — /api/w/[workspaceId]/feeds and /feeds/[feedId].
 *
 * Per-route auth assertions are not ceremony: a per-route auth rule is how one of six publish
 * surfaces once shipped ungated. Every route here authorises through the same
 * `resolveWorkspaceActor` predicate, and the SIDE-EFFECTING ones additionally require the workspace
 * to be live.
 *
 * The GET does not, because READS are never gated — the O6 gate's own contract is that a workspace
 * which has not gone live must not be DRIVEN (no agent turn, no generation, no publish, no
 * automation), and listing what a workspace subscribes to drives nothing. That is the reason, and
 * it is not a claim about sequencing: the routine's setup interview runs AFTER go-live like every
 * other automation surface, so gating this read would break nothing today. It stays ungated because
 * of the invariant, not because anything depends on it.
 *
 * The other property under test is the 422 body. The person adding a feed is the client, and the
 * difference between "that link is a web page" and "we could not reach it" decides whether they go
 * looking for a different link or try again in a minute. A bare status code tells them neither.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(),
  workspaceActorErrorResponse: vi.fn(),
}))
vi.mock('@/lib/api/rate-limit', () => ({ checkRateLimit: vi.fn() }))
vi.mock('@/lib/feed/workspace-feeds', () => ({
  listWorkspaceFeeds: vi.fn(),
  addWorkspaceFeed: vi.fn(),
  recordFeedAddRefusal: vi.fn(async () => undefined),
  setWorkspaceFeedEnabled: vi.fn(),
  removeWorkspaceFeed: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { checkRateLimit } from '@/lib/api/rate-limit'
import {
  addWorkspaceFeed,
  recordFeedAddRefusal,
  listWorkspaceFeeds,
  removeWorkspaceFeed,
  setWorkspaceFeedEnabled,
} from '@/lib/feed/workspace-feeds'
import { ROUTINE_FEED_SUGGESTIONS } from '@/lib/feed/routine-feed-suggestions'
import { GET, POST } from '@/app/api/w/[workspaceId]/feeds/route'
import { PATCH, DELETE } from '@/app/api/w/[workspaceId]/feeds/[feedId]/route'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const FEED_ID = '22222222-2222-2222-2222-222222222222'

const getUser = vi.fn()
const LIST_PARAMS = { params: Promise.resolve({ workspaceId: WS }) }
const ITEM_PARAMS = { params: Promise.resolve({ workspaceId: WS, feedId: FEED_ID }) }

const listReq = () => new NextRequest(`http://localhost/api/w/${WS}/feeds`)
const postReq = (body: unknown) =>
  new NextRequest(`http://localhost/api/w/${WS}/feeds`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
const patchReq = (body: unknown) =>
  new NextRequest(`http://localhost/api/w/${WS}/feeds/${FEED_ID}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
const deleteReq = () =>
  new NextRequest(`http://localhost/api/w/${WS}/feeds/${FEED_ID}`, { method: 'DELETE' })

const FEED = {
  id: FEED_ID,
  client_workspace_id: WS,
  name: 'Khaleej Times — UAE',
  feed_url: 'https://www.khaleejtimes.com/api/v1/collections/uae.rss',
  homepage_url: 'https://www.khaleejtimes.com',
  source_slug: 'khaleejtimes-com-api-v1-collections-uae-rss',
  tier: 'tier1' as const,
  jurisdiction: 'UAE',
  credibility: 0.8,
  enabled: true,
  last_fetched_at: null,
  last_fetch_status: null,
  last_fetch_error: null,
  created_by: USER,
  created_at: '2026-09-05T00:00:00Z',
  updated_at: '2026-09-05T00:00:00Z',
}

const VALID_BODY = {
  name: 'Khaleej Times — UAE',
  feedUrl: 'https://www.khaleejtimes.com/api/v1/collections/uae.rss',
  tier: 'tier1',
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: USER } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspace: { id: WS } as never,
    client: {} as never,
    workspaceId: WS,
    actorUserId: USER,
    via: 'owner',
  })
  vi.mocked(workspaceActorErrorResponse).mockReturnValue(
    NextResponse.json({ error: 'Workspace not found or access denied' }, { status: 403 }),
  )
  vi.mocked(checkRateLimit).mockReturnValue({ allowed: true, retryAfterSec: 0 })
  vi.mocked(listWorkspaceFeeds).mockResolvedValue([FEED])
  vi.mocked(addWorkspaceFeed).mockResolvedValue({ ok: true, feed: FEED, discoveredFrom: null, discoveredTitle: null })
  vi.mocked(setWorkspaceFeedEnabled).mockResolvedValue(FEED)
  vi.mocked(removeWorkspaceFeed).mockResolvedValue(true)
})

describe('GET /api/w/[workspaceId]/feeds', () => {
  it('401s an unauthenticated caller', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    expect((await GET(listReq(), LIST_PARAMS)).status).toBe(401)
    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
  })

  it('403s a caller who is neither the creator nor staff', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' })
    const res = await GET(listReq(), LIST_PARAMS)
    expect(res.status).toBe(403)
    expect(listWorkspaceFeeds).not.toHaveBeenCalled()
  })

  it('returns the feed list with the suggestions the setup interview needs', async () => {
    const res = await GET(listReq(), LIST_PARAMS)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.feeds).toEqual([FEED])
    expect(body.suggestions).toEqual(ROUTINE_FEED_SUGGESTIONS)
  })

  it('does NOT gate the read on go-live, because reads are never gated', async () => {
    // The O6 gate stops a not-yet-live workspace being DRIVEN — an agent turn, a generation, a
    // publish, an automation. Listing what a workspace subscribes to drives nothing. (The routine's
    // setup interview does run after go-live, so this is the invariant talking, not a dependency.)
    await GET(listReq(), LIST_PARAMS)
    const options = vi.mocked(resolveWorkspaceActor).mock.calls[0][3]
    expect(options?.requireOnboarded).toBeFalsy()
  })

  it('reads through the SERVICE client the actor resolver hands back', async () => {
    // `workspace_feed_sources` is REVOKEd from `authenticated`, so a browser session client raises
    // Postgres 42501 rather than returning an empty list.
    const serviceClient = { marker: 'service' }
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      workspace: { id: WS } as never,
      client: serviceClient as never,
      workspaceId: WS,
      actorUserId: USER,
      via: 'owner',
    })

    await GET(listReq(), LIST_PARAMS)

    expect(listWorkspaceFeeds).toHaveBeenCalledWith(serviceClient, WS)
  })

  it('500s a store failure rather than reporting an empty feed list', async () => {
    // An empty list reads as "this workspace reads nothing", which is a different and much worse
    // claim than "we could not load it".
    vi.mocked(listWorkspaceFeeds).mockRejectedValue(new Error('pooler exhausted'))
    expect((await GET(listReq(), LIST_PARAMS)).status).toBe(500)
  })
})

describe('POST /api/w/[workspaceId]/feeds', () => {
  it('401s an unauthenticated caller', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    expect((await POST(postReq(VALID_BODY), LIST_PARAMS)).status).toBe(401)
  })

  it('403s a caller who is neither the creator nor staff, before fetching anything', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' })
    const res = await POST(postReq(VALID_BODY), LIST_PARAMS)
    expect(res.status).toBe(403)
    expect(addWorkspaceFeed).not.toHaveBeenCalled()
  })

  it('requires the workspace to be live, because this route makes an outbound fetch and writes', async () => {
    await POST(postReq(VALID_BODY), LIST_PARAMS)
    expect(vi.mocked(resolveWorkspaceActor).mock.calls[0][3]).toMatchObject({ requireOnboarded: true })
  })

  it('400s a malformed body without probing anything', async () => {
    for (const bad of [{}, { name: 'x' }, { feedUrl: 'https://x.test/f' }, { name: '', feedUrl: 'https://x.test/f' }, { name: 'x', feedUrl: 'https://x.test/f', tier: 'gold' }]) {
      const res = await POST(postReq(bad), LIST_PARAMS)
      expect(res.status, JSON.stringify(bad)).toBe(400)
    }
    expect(addWorkspaceFeed).not.toHaveBeenCalled()
  })

  it('422s a web page with the sentence that tells the client what to do next', async () => {
    vi.mocked(addWorkspaceFeed).mockResolvedValue({
      ok: false,
      code: 'not_a_feed',
      reason:
        'That address is a web page, not a feed. Look for an RSS or feed link on the site and paste that instead.',
    })
    const res = await POST(postReq(VALID_BODY), LIST_PARAMS)
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(body.error).toMatch(/web page, not a feed/)
    expect(body.code).toBe('not_a_feed')
    // ENG-646 — the refusal is counted, with the address the client pasted and the code.
    expect(recordFeedAddRefusal).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ feedUrl: VALID_BODY.feedUrl, code: 'not_a_feed' }),
    )
  })

  it('422s an unreachable URL and a duplicate, each with its own reason', async () => {
    vi.mocked(addWorkspaceFeed).mockResolvedValue({
      ok: false,
      code: 'unreachable',
      reason: 'Could not reach it. Check the link, or try again in a moment.',
    })
    expect((await POST(postReq(VALID_BODY), LIST_PARAMS)).status).toBe(422)

    vi.mocked(addWorkspaceFeed).mockResolvedValue({
      ok: false,
      code: 'duplicate',
      reason: 'That feed is already on your list.',
    })
    const dup = await POST(postReq(VALID_BODY), LIST_PARAMS)
    expect(dup.status).toBe(422)
    expect((await dup.json()).error).toMatch(/already on your list/)
  })

  it('500s — not 422 — when the store itself failed, because the client did nothing wrong', async () => {
    vi.mocked(addWorkspaceFeed).mockResolvedValue({
      ok: false,
      code: 'store_failed',
      reason: 'We could read the feed but could not save it. Try again in a moment.',
    })
    expect((await POST(postReq(VALID_BODY), LIST_PARAMS)).status).toBe(500)
  })

  it('429s over the cap and says when to retry', async () => {
    vi.mocked(checkRateLimit).mockReturnValue({ allowed: false, retryAfterSec: 42 })
    const res = await POST(postReq(VALID_BODY), LIST_PARAMS)
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('42')
    expect(addWorkspaceFeed).not.toHaveBeenCalled()
  })

  it('201s on success and passes the verified actor through as the creator', async () => {
    const res = await POST(postReq({ ...VALID_BODY, tier: 'tier2' }), LIST_PARAMS)
    expect(res.status).toBe(201)
    expect((await res.json()).feed).toEqual(FEED)
    expect(addWorkspaceFeed).toHaveBeenCalledWith(expect.anything(), {
      workspaceId: WS,
      name: VALID_BODY.name,
      feedUrl: VALID_BODY.feedUrl,
      homepageUrl: null,
      tier: 'tier2',
      jurisdiction: undefined,
      createdBy: USER,
    })
  })

  it('passes an explicit jurisdiction through, so a wire can be tagged GLOBAL', async () => {
    // Left off it defaults to 'UAE' in the store, which is right for a UAE outlet and wrong for a
    // wire: feed-build pools every 'UAE' article into every UAE workspace, regulated ones included.
    await POST(postReq({ ...VALID_BODY, tier: 'global', jurisdiction: 'GLOBAL' }), LIST_PARAMS)

    expect(addWorkspaceFeed).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ tier: 'global', jurisdiction: 'GLOBAL' }),
    )
  })
})

describe('PATCH /api/w/[workspaceId]/feeds/[feedId]', () => {
  it('401s, 403s, and requires the workspace to be live', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    expect((await PATCH(patchReq({ enabled: false }), ITEM_PARAMS)).status).toBe(401)

    getUser.mockResolvedValue({ data: { user: { id: USER } } })
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' })
    expect((await PATCH(patchReq({ enabled: false }), ITEM_PARAMS)).status).toBe(403)
    expect(setWorkspaceFeedEnabled).not.toHaveBeenCalled()
  })

  it('carries requireOnboarded, like every other side-effecting call', async () => {
    await PATCH(patchReq({ enabled: false }), ITEM_PARAMS)
    expect(vi.mocked(resolveWorkspaceActor).mock.calls[0][3]).toMatchObject({ requireOnboarded: true })
  })

  it('400s a body that does not say on or off', async () => {
    for (const bad of [{}, { enabled: 'yes' }, { enable: true }]) {
      expect((await PATCH(patchReq(bad), ITEM_PARAMS)).status).toBe(400)
    }
    expect(setWorkspaceFeedEnabled).not.toHaveBeenCalled()
  })

  it('404s a feed that is not on THIS workspace\'s list', async () => {
    // The store filters on workspace as well as row id, so a guessed uuid from another workspace
    // arrives here as "no such row" — and is answered as one, leaking nothing.
    vi.mocked(setWorkspaceFeedEnabled).mockResolvedValue(null)
    expect((await PATCH(patchReq({ enabled: true }), ITEM_PARAMS)).status).toBe(404)
  })

  it('disables the feed and returns it', async () => {
    const res = await PATCH(patchReq({ enabled: false }), ITEM_PARAMS)
    expect(res.status).toBe(200)
    expect(setWorkspaceFeedEnabled).toHaveBeenCalledWith(expect.anything(), {
      workspaceId: WS,
      feedId: FEED_ID,
      enabled: false,
    })
  })
})

describe('DELETE /api/w/[workspaceId]/feeds/[feedId]', () => {
  it('401s and 403s the same way', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    expect((await DELETE(deleteReq(), ITEM_PARAMS)).status).toBe(401)

    getUser.mockResolvedValue({ data: { user: { id: USER } } })
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' })
    expect((await DELETE(deleteReq(), ITEM_PARAMS)).status).toBe(403)
    expect(removeWorkspaceFeed).not.toHaveBeenCalled()
  })

  it('404s when there was nothing to remove', async () => {
    vi.mocked(removeWorkspaceFeed).mockResolvedValue(false)
    expect((await DELETE(deleteReq(), ITEM_PARAMS)).status).toBe(404)
  })

  it('removes the subscription, scoped to this workspace', async () => {
    const res = await DELETE(deleteReq(), ITEM_PARAMS)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ removed: true })
    expect(removeWorkspaceFeed).toHaveBeenCalledWith(expect.anything(), {
      workspaceId: WS,
      feedId: FEED_ID,
    })
  })
})
