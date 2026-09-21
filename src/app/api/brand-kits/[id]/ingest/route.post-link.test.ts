/**
 * ENG-787 — "Add a source: Post link". One Instagram post is read in the request (the chat's
 * bounded single-post reader), its slides are mirrored under a run of type `instagram_post`, made
 * into a set, and the set is selected as the style. A reel is refused for free; a `/p/` link that
 * is a video is refused after the read; the same post pasted twice re-selects the set it made.
 */
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getUserMock = vi.fn()
const resolveWorkspaceActorMock = vi.fn()
const resolveSocialPostMediaMock = vi.fn()
const mirrorAllMock = vi.fn()
const lib = vi.hoisted(() => ({
  findReferenceSetByPostUrl: vi.fn(),
  materialiseCarouselSet: vi.fn(),
  selectReferenceSetAsStyle: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: getUserMock } }),
  createServiceClient: async () => service,
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: (...args: unknown[]) => resolveWorkspaceActorMock(...args) }
})
vi.mock('@/lib/api/advisory-lock', async (orig) => {
  const actual = await orig<typeof import('@/lib/api/advisory-lock')>()
  return { ...actual, withAdvisoryLock: async (_c: unknown, _k: number, work: () => Promise<unknown>) => ({ acquired: true, result: await work() }) }
})
vi.mock('@/lib/ingest/apify', () => ({
  isApifyConfigured: () => true,
  normalizeInstagramUsername: (value: string) => value.replace(/^@/, ''),
  startIngest: vi.fn(),
}))
vi.mock('@/lib/ingest/website', () => ({ extractWebsiteBrand: vi.fn() }))
vi.mock('@/lib/net/public-base-url', () => ({ publicBaseUrl: () => 'https://app.example' }))
vi.mock('@/lib/ingest/social-post-media', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/social-post-media')>()
  return { ...actual, resolveSocialPostMedia: (...args: unknown[]) => resolveSocialPostMediaMock(...args) }
})
vi.mock('@/lib/ingest/mirror-images', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/mirror-images')>()
  return { ...actual, mirrorAll: (...args: unknown[]) => mirrorAllMock(...args) }
})
vi.mock('@/lib/brand/reference-sets', async (orig) => {
  const actual = await orig<typeof import('@/lib/brand/reference-sets')>()
  return { ...actual, ...lib }
})

import { POST, REEL_REFUSAL, VIDEO_POST_REFUSAL } from './route'

const KIT = 'kit-1'
const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'user-1'
const RUN = '44444444-4444-4444-4444-444444444444'
const SET = '22222222-2222-2222-2222-222222222222'
const params = Promise.resolve({ id: KIT })
const POST_URL = 'https://www.instagram.com/p/DcwCEOJoCZd/'

/** Records every insert and update; answers the kit read and the run insert. */
const inserts: Array<{ table: string; payload: Record<string, unknown> }> = []
const updates: Array<{ table: string; payload: Record<string, unknown> }> = []
const service = {
  from: (table: string) => {
    const query: Record<string, unknown> = {}
    query.select = () => query
    query.eq = () => query
    query.in = () => query
    query.limit = () => query
    query.maybeSingle = async () => (table === 'brand_kits' ? { data: { id: KIT, client_workspace_id: WS, publisher_id: null }, error: null } : { data: null, error: null })
    query.insert = (payload: Record<string, unknown>) => {
      inserts.push({ table, payload })
      const chain = { select: () => ({ single: async () => ({ data: { id: RUN }, error: null }) }), then: (resolve: (v: { error: null }) => void) => resolve({ error: null }) }
      return chain
    }
    query.update = (payload: Record<string, unknown>) => {
      updates.push({ table, payload })
      const chain: Record<string, unknown> = {}
      chain.eq = () => chain
      chain.then = (resolve: (v: { error: null }) => void) => resolve({ error: null })
      return chain
    }
    return query
  },
}

function request(body: unknown) {
  return new NextRequest(`http://localhost/api/brand-kits/${KIT}/ingest`, { method: 'POST', body: JSON.stringify(body) })
}
const aSet = { id: SET, name: '@restofworld · 20 Sep', origin: 'instagram_post', sourcePostUrl: POST_URL, ingestRunId: RUN, createdAt: 't', updatedAt: 't', items: [{ assetId: 'a', position: 0, role: null, enabled: true, restoredFromGrader: false }] }
const runRows = () => inserts.filter((row) => row.table === 'brand_kit_ingest_runs')

beforeEach(() => {
  vi.clearAllMocks()
  inserts.length = 0
  updates.length = 0
  getUserMock.mockResolvedValue({ data: { user: { id: USER } } })
  resolveWorkspaceActorMock.mockResolvedValue({ ok: true, client: service, actorUserId: USER, workspaceId: WS, via: 'owner' })
  lib.findReferenceSetByPostUrl.mockResolvedValue(null)
  lib.materialiseCarouselSet.mockResolvedValue({ set: aSet, created: true, restoredAssetIds: [] })
  lib.selectReferenceSetAsStyle.mockResolvedValue({ set: aSet, selection: { assetIds: ['a'], assignments: [], slideCount: 1, missingRoles: ['cover', 'closing'] }, stored: {}, switchedOffNow: [] })
  mirrorAllMock.mockResolvedValue({ attempted: 1, mirrored: 1, reused: 0, skipped: 0, truncated: 0 })
})

describe('a reel is refused before anything is paid for', () => {
  it.each([
    'https://www.instagram.com/reel/C1234abcd/',
    'instagram.com/reels/C1234abcd',
    'https://www.instagram.com/tv/C1234abcd/',
    'https://www.instagram.com/share/reel/C1234abcd/',
    'https://www.instagram.com/restofworld/reel/C1234abcd/',
  ])('%s', async (url) => {
    const res = await POST(request({ sourceType: 'instagram_post', sourceRef: url }), { params })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: REEL_REFUSAL })
    expect(resolveSocialPostMediaMock).not.toHaveBeenCalled()
    expect(runRows()).toHaveLength(0)
  })

  it('a profile link, or anything that is not a /p/ post, is refused with a hint', async () => {
    const res = await POST(request({ sourceType: 'instagram_post', sourceRef: 'https://www.instagram.com/restofworld/' }), { params })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/instagram\.com\/p\//)
    expect(runRows()).toHaveLength(0)
  })
})

describe('a photo or carousel post becomes a set and the chosen style', () => {
  it('a carousel with a video slide: the video is kept as its cover frame, the set is selected, the toast counts both', async () => {
    resolveSocialPostMediaMock.mockResolvedValue({
      imageUrl: 'https://cdn/1.jpg',
      authorHandle: '@restofworld',
      caption: 'A caption',
      postedAt: '2026-09-20T10:00:00Z',
      kind: 'carousel',
      slides: [
        { index: 1, kind: 'image', url: 'https://cdn/1.jpg' },
        { index: 2, kind: 'video', posterUrl: 'https://cdn/2-poster.jpg', durationSeconds: 12 },
        { index: 3, kind: 'image', url: 'https://cdn/3.jpg' },
      ],
    })
    mirrorAllMock.mockResolvedValue({ attempted: 3, mirrored: 3, reused: 0, skipped: 0, truncated: 0 })

    const res = await POST(request({ sourceType: 'instagram_post', sourceRef: 'instagram.com/p/DcwCEOJoCZd' }), { params })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ sourceType: 'instagram_post', status: 'completed', itemCount: 3, videoCoverCount: 1, reused: false, missingRoles: ['cover', 'closing'], set: { id: SET } })

    // The run row carries the new type and the canonical link.
    expect(runRows()[0]?.payload).toMatchObject({ source_type: 'instagram_post', source_ref: POST_URL, status: 'running', client_workspace_id: WS })
    // Every slide is mirrored under the run with its position; the video slide as its poster.
    const inputs = mirrorAllMock.mock.calls[0][1] as Array<Record<string, unknown>>
    expect(inputs.map((i) => [i.sourceUrl, i.slideIndex, i.slideCount, i.sourceType, i.sourcePostKey, i.kind])).toEqual([
      ['https://cdn/1.jpg', 0, 3, 'instagram_post', POST_URL, 'image'],
      ['https://cdn/2-poster.jpg', 1, 3, 'instagram_post', POST_URL, 'image'],
      ['https://cdn/3.jpg', 2, 3, 'instagram_post', POST_URL, 'image'],
    ])
    // The set is made from the run's occurrence rows, named after the account and date, and selected.
    expect(lib.materialiseCarouselSet).toHaveBeenCalledWith(service, expect.objectContaining({ workspaceId: WS, brandKitId: KIT, ingestRunId: RUN, postKey: POST_URL, origin: 'instagram_post', name: '@restofworld · 20 Sep' }))
    expect(lib.selectReferenceSetAsStyle).toHaveBeenCalledWith(service, WS, SET)
    // The run is completed with the mirror counts.
    expect(updates.find((u) => u.table === 'brand_kit_ingest_runs' && u.payload.status === 'completed')?.payload).toMatchObject({ item_count: 3, image_mirrored_count: 3 })
    // The bounded reader was given the workspace cost sink.
    expect(resolveSocialPostMediaMock).toHaveBeenCalledWith(POST_URL, expect.objectContaining({ workspaceId: WS, actorUserId: USER }))
  })

  it('a single photo post is a set of one', async () => {
    resolveSocialPostMediaMock.mockResolvedValue({ imageUrl: 'https://cdn/1.jpg', kind: 'image', slides: [{ index: 1, kind: 'image', url: 'https://cdn/1.jpg' }] })
    const res = await POST(request({ sourceType: 'instagram_post', sourceRef: POST_URL }), { params })
    expect(res.status).toBe(200)
    expect((await res.json()).itemCount).toBe(1)
    const inputs = mirrorAllMock.mock.calls[0][1] as Array<Record<string, unknown>>
    expect(inputs).toHaveLength(1)
    expect(lib.materialiseCarouselSet).toHaveBeenCalledWith(service, expect.objectContaining({ name: expect.stringMatching(/^Instagram post · \d{1,2} [A-Z][a-z]{2}$/) }))
  })

  it('a /p/ link that turns out to be a video is refused after the read, with a failed run that records the spend', async () => {
    resolveSocialPostMediaMock.mockImplementation(async (_url: string, sink: { service: { from: (t: string) => { insert: (row: unknown) => Promise<unknown> } } }) => {
      await sink.service.from('workspace_cost_ledger').insert({ cost_usd: 0.004 })
      return { imageUrl: 'https://cdn/poster.jpg', kind: 'video', slides: [{ index: 1, kind: 'image', url: 'https://cdn/poster.jpg' }] }
    })
    const res = await POST(request({ sourceType: 'instagram_post', sourceRef: POST_URL }), { params })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ status: 'failed', error: VIDEO_POST_REFUSAL })
    expect(mirrorAllMock).not.toHaveBeenCalled()
    expect(lib.materialiseCarouselSet).not.toHaveBeenCalled()
    expect(updates.find((u) => u.table === 'brand_kit_ingest_runs' && u.payload.cost_usd !== undefined)?.payload).toEqual({ cost_usd: 0.004 })
    expect(updates.find((u) => u.table === 'brand_kit_ingest_runs' && u.payload.status === 'failed')?.payload).toMatchObject({ failure_reason: 'not_a_photo_post' })
    expect(inserts.find((i) => i.table === 'workspace_cost_ledger')?.payload).toEqual({ cost_usd: 0.004 })
  })

  it('a post that cannot be read fails the run and answers 502', async () => {
    resolveSocialPostMediaMock.mockResolvedValue(null)
    const res = await POST(request({ sourceType: 'instagram_post', sourceRef: POST_URL }), { params })
    expect(res.status).toBe(502)
    expect(updates.find((u) => u.table === 'brand_kit_ingest_runs' && u.payload.status === 'failed')?.payload).toMatchObject({ failure_reason: 'private_or_unavailable' })
  })

  it('the same post pasted again re-selects the set it made — no run row, no read, nothing paid', async () => {
    lib.findReferenceSetByPostUrl.mockResolvedValue(aSet)
    const res = await POST(request({ sourceType: 'instagram_post', sourceRef: 'https://instagram.com/p/DcwCEOJoCZd?igsh=abc' }), { params })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ sourceType: 'instagram_post', status: 'completed', reused: true, set: { id: SET } })
    expect(lib.findReferenceSetByPostUrl).toHaveBeenCalledWith(service, WS, POST_URL)
    expect(lib.selectReferenceSetAsStyle).toHaveBeenCalledWith(service, WS, SET)
    expect(resolveSocialPostMediaMock).not.toHaveBeenCalled()
    expect(runRows()).toHaveLength(0)
  })
})

describe('the account tab is unchanged', () => {
  it('@handle still starts a 30-post pull through the webhook path', async () => {
    const { startIngest } = await import('@/lib/ingest/apify')
    vi.mocked(startIngest).mockResolvedValue({ externalRunId: 'ext-1', actorId: 'actor' } as never)
    process.env.APIFY_WEBHOOK_SECRET = 'secret'
    const res = await POST(request({ sourceType: 'instagram', sourceRef: '@restofworld' }), { params })
    expect(res.status).toBe(202)
    expect(startIngest).toHaveBeenCalledWith(expect.objectContaining({ sourceType: 'instagram', sourceRef: 'restofworld' }))
    expect(resolveSocialPostMediaMock).not.toHaveBeenCalled()
  })
})
