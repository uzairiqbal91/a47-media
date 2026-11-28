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
// ENG-1893 — which pictures are only in a look copied in chat. None unless a test says so.
const { loadOneOffOnlyAssetIds } = vi.hoisted(() => ({ loadOneOffOnlyAssetIds: vi.fn(async () => new Set<string>()) }))
vi.mock('@/lib/brand/reference-sets', async (orig) => ({
  ...(await orig<typeof import('@/lib/brand/reference-sets')>()),
  loadOneOffOnlyAssetIds,
}))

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
  runRows?: Array<Record<string, unknown>>
  rangeError?: string
  /** Paths whose object is gone: `createSignedUrls` answers them with a per-entry error. */
  unsignable?: string[]
  /** The whole signing call fails, so nothing signs. */
  signingError?: string
  removeError?: string
}) {
  const touchedTables = new Set<string>()
  const removed: string[][] = []
  const deletes: Array<Record<string, unknown>> = []
  const updates: Array<Record<string, unknown>> = []
  const ranges: Array<{ table: string; from: number; to: number }> = []
  const b: Record<string, unknown> = {}
  let table = ''
  // ENG-2417 — the gallery reads its pictures in two parts: a query's style-set filter and set join are honoured
  // (`in_set` marks a fixture row a saved set shows).
  let styleFilter: 'without' | 'only' | null = null
  let inSetOnly = false
  const painted = (row: Record<string, unknown>) => String(row.storage_path ?? '').includes('/style-sets/')
  const assetRows = () => (opts.listRows ?? []).filter((row) =>
    (styleFilter === 'without' ? !painted(row) || row.kind !== 'image' : styleFilter === 'only' ? painted(row) : true) && (!inSetOnly || row.in_set === true))
  const rowsFor = (t: string) =>
    t === 'brand_kit_assets'
      ? assetRows()
      : t === 'brand_kit_asset_sources'
        ? (opts.sourceRows ?? [])
        : t === 'brand_kit_ingest_runs'
          ? (opts.runRows ?? [])
          : []
  b.from = (t: string) => { table = t; touchedTables.add(t); styleFilter = null; inSetOnly = false; return b }
  b.select = (columns?: string) => { if (columns?.includes('brand_kit_reference_set_items!inner')) inSetOnly = true; return b }
  b.like = (column: string) => { if (column === 'storage_path') styleFilter = 'only'; return b }
  b.eq = () => b
  // ENG-1893 — the set list leaves one-off looks out (`neq`); the copied-picture read uses `not`.
  b.neq = () => b
  b.not = () => b
  b.or = (expression: string) => { if (expression.includes('style-sets')) styleFilter = 'without'; return b }
  b.in = () => b
  b.is = () => b
  b.order = () => b
  b.limit = async () => ({ data: rowsFor(table), error: null })
  // The GET pages with `.range(from, to)` (inclusive, PostgREST-style); serve the slice so a
  // fixture larger than one page exercises the stitching.
  b.range = async (from: number, to: number) => {
    ranges.push({ table, from, to })
    if (opts.rangeError) return { data: null, error: { message: opts.rangeError } }
    return { data: rowsFor(table).slice(from, to + 1), error: null }
  }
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
        createSignedUrls: async (paths: string[]) =>
          opts.signingError
            ? { data: null, error: { message: opts.signingError } }
            : {
                data: paths.map((p) =>
                  opts.unsignable?.includes(p)
                    ? { path: p, signedUrl: '', error: 'Object not found' }
                    : { path: p, signedUrl: `signed:${p}`, error: null },
                ),
                error: null,
              },
        remove: async (paths: string[]) => {
          expect(bucket).toBe(BRAND_KIT_BUCKET)
          removed.push(paths)
          return { error: opts.removeError ? { message: opts.removeError } : null }
        },
      }),
    },
  }
  return { client, touchedTables, removed, deletes, updates, ranges }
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

  it('ENG-2416 — a style round\'s painted slide is a style preview, never "Uploaded by you"; it stays for its set card', async () => {
    const c = makeClient({
      listRows: [
        { id: 'painted', storage_path: 'ws/kit/style-sets/72ba9cba-8631-489c-8eb3-afd8846e4ff7/B/v1/2.png', kind: 'image', source_url: null, ingest_run_id: null, is_usable: true, width: null, height: null, in_set: true },
        // ENG-2417 — a round's preview no saved set shows is never read: it takes no room in the gallery.
        { id: 'unused', storage_path: 'ws/kit/style-sets/72ba9cba-8631-489c-8eb3-afd8846e4ff7/C/v1/0.png', kind: 'image', source_url: null, ingest_run_id: null, is_usable: true, width: null, height: null },
        // A painted slide made the logo stays: it is the brand's logo, not a preview.
        { id: 'logo', storage_path: 'ws/kit/style-sets/72ba9cba-8631-489c-8eb3-afd8846e4ff7/D/v1/0.png', kind: 'logo', source_url: null, ingest_run_id: null, is_usable: true, width: null, height: null },
        { id: 'own', storage_path: 'ws/kit/own.png', kind: 'image', source_url: null, ingest_run_id: null, is_usable: true, width: null, height: null },
      ],
    })
    actorWith(c.client)
    const res = await GET({} as never, { params })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.assets.map((asset: { id: string }) => asset.id).sort()).toEqual(['logo', 'own', 'painted'])
    expect(body.assets).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'painted', uploaded: false, stylePreview: true }),
      expect.objectContaining({ id: 'own', uploaded: true, stylePreview: false }),
      expect.objectContaining({ id: 'logo', kind: 'logo' }),
    ]))
    expect(body.uploads.assetIds).toEqual(['own'])
  })

  it('ENG-1893 — slides copied for a one-off chat look are not shown among the brand\'s pictures', async () => {
    loadOneOffOnlyAssetIds.mockResolvedValueOnce(new Set(['copied']))
    const c = makeClient({
      listRows: [
        { id: 'copied', storage_path: 'pc', kind: 'image', source_url: 'https://scontent.cdninstagram.com/c.jpg', ingest_run_id: null, is_usable: null, width: null, height: null },
        { id: 'own', storage_path: 'po', kind: 'image', source_url: null, ingest_run_id: null, is_usable: null, width: null, height: null },
      ],
    })
    actorWith(c.client)
    const res = await GET({} as never, { params })
    expect(res.status).toBe(200)
    expect((await res.json()).assets.map((a: { id: string }) => a.id)).toEqual(['own'])
  })

  it('returns ordered carousel groups without removing the legacy flat assets', async () => {
    const c = makeClient({
      runRows: [run('run-1', 'https://www.instagram.com/acme/', '2026-07-27T10:00:00.000Z')],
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

function run(id: string, sourceRef: string, createdAt: string, sourceType = 'instagram') {
  return {
    id,
    source_type: sourceType,
    source_ref: sourceRef,
    status: 'partial',
    item_count: 30,
    failure_reason: 'partial_images',
    image_attempted_count: 60,
    image_mirrored_count: 60,
    image_reused_count: 0,
    image_skipped_count: 0,
    image_truncated_count: 0,
    created_at: createdAt,
    updated_at: createdAt,
  }
}

/** `count` scraped pictures under one run, newest first, ids `${runId}-${n}`. */
function pictures(runId: string, count: number) {
  return Array.from({ length: count }, (_, n) => ({
    id: `${runId}-${n}`,
    storage_path: `${runId}/${n}.jpg`,
    kind: 'image',
    source_url: null,
    ingest_run_id: runId,
    is_usable: true,
    width: null,
    height: null,
  }))
}

// ENG-772 — "121 images from 3 sources" over 477 pictures from 8 reads: the source rows were
// derived from a newest-120 page of pictures, so a handle whose pictures had aged out of the
// page had no row at all. The list now comes from every run, and the pictures are read in pages.
describe('GET brand-kit/assets — every source, not the sources inside one page (ENG-772)', () => {
  const handles = [
    'holler.academy',
    'date.uae',
    'khamsa',
    'joinmondaygirl',
    'cj.cawley.design',
    'camillemoore',
    'thefuturishere',
    'a47news.ai',
  ]
  // Newest read first, as the query orders them; 60 pictures each, as an Instagram read brings.
  const runRows = handles.map((h, i) =>
    run(`run-${i}`, `https://www.instagram.com/${h}/`, new Date(Date.UTC(2026, 8, 21, 8 - i)).toISOString()),
  )
  const listRows = runRows.flatMap((r) => pictures(r.id, 60))

  it('lists all eight handles with their full counts across more than one page of pictures', async () => {
    const c = makeClient({ runRows, listRows })
    actorWith(c.client)
    const res = await GET({} as never, { params })
    expect(res.status).toBe(200)
    const body = await res.json()

    expect(body.assets).toHaveLength(480)
    expect(body.truncated).toBe(false)
    expect(body.sources.map((s: { sourceRef: string }) => s.sourceRef)).toEqual(
      handles.map((h) => `https://www.instagram.com/${h}/`),
    )
    for (const source of body.sources as Array<{ assetIds: string[]; runIds: string[] }>) {
      expect(source.assetIds).toHaveLength(60)
      expect(source.runIds).toHaveLength(1)
    }
    // The status feed is still the newest ten runs, not every run.
    expect(body.runs).toHaveLength(8)
  })

  it('reads the pictures a page at a time and stitches the pages', async () => {
    const wide = handles.map((h, i) =>
      run(`run-${i}`, `https://www.instagram.com/${h}/`, new Date(Date.UTC(2026, 8, 21, 8 - i)).toISOString()),
    )
    // 1,240 pictures: the second page is where the last three handles live.
    const c = makeClient({ runRows: wide, listRows: wide.flatMap((r) => pictures(r.id, 155)) })
    actorWith(c.client)
    const body = await (await GET({} as never, { params })).json()

    expect(body.assets).toHaveLength(1240)
    expect(body.sources).toHaveLength(8)
    expect(body.truncated).toBe(false)
    // The pictures' pages, then the one page of set previews (ENG-2417: none here).
    const assetPages = c.ranges.filter((r) => r.table === 'brand_kit_assets').map((r) => [r.from, r.to]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
    expect(assetPages).toEqual([[0, 999], [0, 999], [1000, 1999]])
  })

  it('says when the workspace holds more than one response carries', async () => {
    // Fifty-one reads of 60: one past the ceiling of 3,000 pictures.
    const many = Array.from({ length: 51 }, (_, i) =>
      run(`run-${i}`, `https://www.instagram.com/h${i}/`, new Date(Date.UTC(2026, 8, 21, 0, 0, 51 - i)).toISOString()),
    )
    const c = makeClient({ runRows: many, listRows: many.flatMap((r) => pictures(r.id, 60)) })
    actorWith(c.client)
    const body = await (await GET({} as never, { params })).json()

    expect(body.assets).toHaveLength(3000)
    expect(body.truncated).toBe(true)
    // The newest reads are the ones kept; the read that fell past the ceiling is the oldest.
    expect(body.sources).toHaveLength(50)
    expect(body.sources.map((s: { sourceRef: string }) => s.sourceRef)).not.toContain('https://www.instagram.com/h50/')
  })

  it('reports a failed page as a failed load, never as a shorter workspace', async () => {
    const c = makeClient({ runRows, listRows, rangeError: 'boom' })
    actorWith(c.client)
    const res = await GET({} as never, { params })
    expect(res.status).toBe(500)
  })
})

describe('GET brand-kit/assets — one missing file does not take the gallery down (ENG-204)', () => {
  const fivePictures = Array.from({ length: 5 }, (_, i) => ({
    id: `a-${i}`,
    storage_path: `${WS}/kit-1/p${i}.jpg`,
    kind: 'image',
    source_url: null,
    ingest_run_id: 'run-1',
    is_usable: true,
    width: null,
    height: null,
  }))
  const runRows = [run('run-1', 'https://www.instagram.com/acme/', '2026-10-27T08:00:00.000Z')]

  it('one unsignable picture of five: 200, the other four, and unavailable: 1', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const c = makeClient({ runRows, listRows: fivePictures, unsignable: [`${WS}/kit-1/p2.jpg`] })
    actorWith(c.client)
    const res = await GET({} as never, { params })

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.assets.map((a: { id: string }) => a.id)).toEqual(['a-0', 'a-1', 'a-3', 'a-4'])
    expect(body.assets.every((a: { url: string }) => a.url.startsWith('signed:'))).toBe(true)
    expect(body.unavailable).toBe(1)
    // The rest of the panel still loads.
    expect(body.runs).toHaveLength(1)
    expect(body.sources).toEqual([expect.objectContaining({ sourceRef: 'https://www.instagram.com/acme/' })])
    expect(body.sources[0].assetIds).not.toContain('a-2')
    expect(body).toHaveProperty('visualIdentity')
    expect(body).toHaveProperty('uploads')
    expect(body).toHaveProperty('referenceSets')
    // …and it is still loud in the logs.
    expect(errorSpy).toHaveBeenCalledWith('[brand-kit/assets] 1 object(s) could not be signed')
    errorSpy.mockRestore()
  })

  it('every picture fine: the same five pictures and unavailable: 0', async () => {
    const c = makeClient({ runRows, listRows: fivePictures })
    actorWith(c.client)
    const res = await GET({} as never, { params })

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.assets).toHaveLength(5)
    expect(body.unavailable).toBe(0)
    expect(body.sources[0].assetIds).toHaveLength(5)
  })

  it('the whole signing call failing (nothing signed) is still a 502', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const c = makeClient({ runRows, listRows: fivePictures, signingError: 'storage unavailable' })
    actorWith(c.client)
    const res = await GET({} as never, { params })

    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'Failed to load brand asset files' })
    errorSpy.mockRestore()
  })

  it('a picture whose file is already gone can still be deleted', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const c = makeClient({
      asset: { id: 'a-2', storage_path: `${WS}/kit-1/p2.jpg` },
      removeError: 'Object not found',
    })
    actorWith(c.client)
    const res = await DELETE(req({ id: 'a-2' }), { params })

    expect(res.status).toBe(200)
    expect(c.deletes).toContainEqual({ col: 'id', val: 'a-2' })
    errorSpy.mockRestore()
  })
})
