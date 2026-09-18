/**
 * U6 (plan 2026-07-22-004, R15/R16/R17, AE4) — reference management on the assets route:
 * DELETE removes the row + object (past `content_outputs` are NEVER touched — deletion changes
 * future generations only), PATCH toggles `is_usable` (the soft exclusion), and a non-actor is
 * refused before anything happens.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const getUserMock = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: getUserMock } }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/ingest/score-brand-asset', () => ({ scoreUploadedBrandAsset: vi.fn() }))

import { GET, DELETE, PATCH } from './route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'

const WS = '11111111-1111-1111-1111-111111111111'
const OTHER_WS = '22222222-2222-2222-2222-222222222222'
const USER = 'user-1'

function makeClient(opts: {
  asset?: { id: string; storage_path: string } | null
  updateMatched?: number
  listRows?: Array<Record<string, unknown>>
  sourceRows?: Array<Record<string, unknown>>
}) {
  const touchedTables = new Set<string>()
  const removed: string[][] = []
  const deletes: Array<Record<string, unknown>> = []
  const updates: Array<Record<string, unknown>> = []
  const b: Record<string, unknown> = {}
  let table = ''
  b.from = (t: string) => { table = t; touchedTables.add(t); return b }
  b.select = () => b
  b.eq = () => b
  b.in = () => b
  b.is = () => b
  b.order = () => b
  b.limit = async () => ({
    data:
      table === 'brand_kit_assets'
        ? (opts.listRows ?? [])
        : table === 'brand_kit_asset_sources'
          ? (opts.sourceRows ?? [])
          : [],
    error: null,
  })
  b.maybeSingle = async () => ({ data: opts.asset ?? null, error: null })
  b.single = b.maybeSingle
  b.delete = () => {
    const d: Record<string, unknown> = {}
    d.eq = (col: string, val: unknown) => { deletes.push({ col, val }); return d }
    d.then = (resolve: (v: { error: null }) => void) => resolve({ error: null })
    return d
  }
  b.update = (row: Record<string, unknown>) => {
    updates.push(row)
    const u: Record<string, unknown> = {}
    u.eq = () => u
    u.select = async () => ({ data: opts.updateMatched === 0 ? [] : [{ id: opts.asset?.id ?? 'a-1' }], error: null })
    return u
  }
  const client = {
    ...b,
    storage: {
      from: (bucket: string) => ({
        createSignedUrls: async (paths: string[]) => ({
          data: paths.map((p) => ({ path: p, signedUrl: `signed:${p}` })),
          error: null,
        }),
        remove: async (paths: string[]) => {
          expect(bucket).toBe(BRAND_KIT_BUCKET)
          removed.push(paths)
          return { error: null }
        },
      }),
    },
  }
  return { client, touchedTables, removed, deletes, updates }
}

function req(body: unknown) {
  return { json: async () => body } as never
}
const params = Promise.resolve({ workspaceId: WS })

beforeEach(() => {
  vi.clearAllMocks()
  getUserMock.mockResolvedValue({ data: { user: { id: USER } } })
})

function actorWith(client: unknown) {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    client,
    actorUserId: USER,
    workspaceId: WS,
    via: 'owner',
  } as never)
}

describe('DELETE brand-kit/assets (AE4)', () => {
  it('removes the row + object; content_outputs is never touched', async () => {
    const c = makeClient({ asset: { id: 'a-1', storage_path: `${WS}/kit-1/sha.jpg` } })
    actorWith(c.client)
    const res = await DELETE(req({ id: 'a-1' }), { params })
    expect(res.status).toBe(200)
    // Row delete was workspace-scoped…
    expect(c.deletes).toContainEqual({ col: 'id', val: 'a-1' })
    expect(c.deletes).toContainEqual({ col: 'client_workspace_id', val: WS })
    // …the object went with it…
    expect(c.removed).toEqual([[`${WS}/kit-1/sha.jpg`]])
    // …and NOTHING read or wrote content_outputs — past posts keep their rendered images.
    expect(c.touchedTables.has('content_outputs')).toBe(false)
  })

  it('a row belonging to ANOTHER workspace 404s (tenant boundary beyond the actor gate)', async () => {
    // maybeSingle returns null because the query is .eq(client_workspace_id, WS) — a caller who
    // knows workspace B's asset id gets the same 404 as a guess.
    const c = makeClient({ asset: null })
    actorWith(c.client)
    const res = await DELETE(req({ id: `asset-of-${OTHER_WS}` }), { params })
    expect(res.status).toBe(404)
    expect(c.removed).toHaveLength(0)
  })

  it('a non-workspace-actor caller is rejected (403) before any delete', async () => {
    const c = makeClient({ asset: { id: 'a-1', storage_path: `${WS}/kit-1/sha.jpg` } })
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    const res = await DELETE(req({ id: 'a-1' }), { params })
    expect(res.status).toBe(403)
    expect(c.deletes).toHaveLength(0)
    expect(c.removed).toHaveLength(0)
  })

  it('missing id → 400', async () => {
    const c = makeClient({})
    actorWith(c.client)
    const res = await DELETE(req({}), { params })
    expect(res.status).toBe(400)
  })
})

describe('PATCH brand-kit/assets (usable toggle)', () => {
  it('rejects duplicate category assignments before touching storage', async () => {
    const c = makeClient({})
    actorWith(c.client)
    const assetId = '38af71a3-ed1d-4446-8a01-09049d722590'
    const res = await PATCH(req({
      style_reference_asset_ids: [assetId],
      style_reference_slide_count: 3,
      style_reference_complete: false,
      style_reference_kind: 'multi_seed_set',
      style_reference_assignments: [
        { asset_id: assetId, slide_class: 'cover' },
        { asset_id: assetId, slide_class: 'content' },
      ],
    }), { params })

    expect(res.status).toBe(400)
    expect(c.updates).toHaveLength(0)
  })

  it('sets is_usable=false (excluded from selection, row kept)', async () => {
    const c = makeClient({ asset: { id: 'a-1', storage_path: 'p' } })
    actorWith(c.client)
    const res = await PATCH(req({ id: 'a-1', is_usable: false }), { params })
    expect(res.status).toBe(200)
    // ENG-705 — the response also names any style role the switch-off removed (none here).
    expect(await res.json()).toEqual({ success: true, is_usable: false, dropped_roles: [] })
    expect(c.updates).toEqual([{ is_usable: false }])
    // A toggle NEVER deletes the object.
    expect(c.removed).toHaveLength(0)
  })

  it('no matching row → 404', async () => {
    const c = makeClient({ asset: null, updateMatched: 0 })
    actorWith(c.client)
    const res = await PATCH(req({ id: 'nope', is_usable: true }), { params })
    expect(res.status).toBe(404)
  })

  it('non-boolean is_usable → 400', async () => {
    const c = makeClient({})
    actorWith(c.client)
    const res = await PATCH(req({ id: 'a-1', is_usable: 'yes' }), { params })
    expect(res.status).toBe(400)
  })
})

describe('GET brand-kit/assets — the usable flag reaches the UI (R15)', () => {
  it('maps is_usable with NULL failing OPEN (unscored = usable)', async () => {
    const c = makeClient({
      listRows: [
        { id: '1', storage_path: 'p1', kind: 'image', source_url: null, ingest_run_id: null, is_usable: null, width: null, height: null },
        { id: '2', storage_path: 'p2', kind: 'image', source_url: null, ingest_run_id: 'run-1', is_usable: false, width: null, height: null },
      ],
    })
    actorWith(c.client)
    const res = await GET({} as never, { params })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.assets).toEqual([
      expect.objectContaining({ id: '1', usable: true, uploaded: true }),
      expect.objectContaining({ id: '2', usable: false, uploaded: false }),
    ])
  })

  it('returns ordered carousel groups without removing the legacy flat assets', async () => {
    const c = makeClient({
      listRows: [
        { id: 'slide-2', storage_path: 'p2', kind: 'image', source_url: 'cdn-2', ingest_run_id: 'run-1', is_usable: true, width: null, height: null },
        { id: 'slide-1', storage_path: 'p1', kind: 'image', source_url: 'cdn-1', ingest_run_id: 'run-1', is_usable: true, width: null, height: null },
      ],
      sourceRows: [
        {
          asset_id: 'slide-2',
          ingest_run_id: 'run-1',
          source_post_url: 'https://instagram.com/p/CAROUSEL01/',
          source_post_key: 'post-1',
          source_timestamp: '2026-07-27T10:00:00.000Z',
          caption: 'Three slides',
          slide_index: 1,
          slide_count: 2,
        },
        {
          asset_id: 'slide-1',
          ingest_run_id: 'run-1',
          source_post_url: 'https://instagram.com/p/CAROUSEL01/',
          source_post_key: 'post-1',
          source_timestamp: '2026-07-27T10:00:00.000Z',
          caption: 'Three slides',
          slide_index: 0,
          slide_count: 2,
        },
      ],
    })
    actorWith(c.client)

    const res = await GET({} as never, { params })
    const body = await res.json()

    expect(body.assets).toHaveLength(2)
    expect(body.carousels).toHaveLength(1)
    expect(body.carousels[0]).toEqual(
      expect.objectContaining({
        postUrl: 'https://instagram.com/p/CAROUSEL01/',
        slideCount: 2,
      }),
    )
    expect(body.carousels[0].slides.map((slide: { id: string }) => slide.id)).toEqual([
      'slide-1',
      'slide-2',
    ])
  })
})
