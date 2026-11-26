/**
 * ENG-481 round 2 — removing a whole SOURCE from the brand kit, and the selection cleanup both
 * delete paths were missing.
 *
 * What must hold: an asset another source also brought in is KEPT (and re-pointed off the removed
 * run before the run rows go, because a NULL run means "uploaded"); ids of deleted assets leave
 * `visual_identity.style_reference_asset_ids` BEFORE the rows are deleted, and everything derived
 * from that selection goes with them; removing the website source drops `website_signal`.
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
// ENG-710 — the storage delete runs AFTER the response (`after()`). Here the deferred work is
// collected so a test can assert it ran after the response was built, and what it removed.
const deferred: Array<() => Promise<void>> = []
vi.mock('next/server', async (orig) => {
  const actual = await orig<typeof import('next/server')>()
  return { ...actual, after: (task: () => Promise<void>) => { deferred.push(task) } }
})
async function runDeferred() {
  while (deferred.length > 0) await deferred.shift()!()
}

import { DELETE } from './route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'user-1'

interface Row { [k: string]: unknown }

/**
 * A small in-memory Postgres: the four tables the removal touches, filtered by the eq/in/is
 * chain, with `delete` and `update` recorded in order so the ORDER of writes can be asserted.
 */
function makeDb(seed: {
  runs: Row[]
  assets: Row[]
  occurrences: Row[]
  kit: Row
  /** Make one write fail, to exercise the half-done paths. */
  failOn?: { op: 'delete' | 'update'; table: string }
  failStorage?: boolean
  /** ENG-807 — reference-set slides (`brand_kit_reference_set_items`). */
  setItems?: Row[]
  failSetRead?: boolean
}) {
  const tables: Record<string, Row[]> = {
    brand_kit_ingest_runs: [...seed.runs],
    brand_kit_assets: [...seed.assets],
    brand_kit_asset_sources: [...seed.occurrences],
    brand_kits: [seed.kit],
    brand_kit_reference_set_items: [...(seed.setItems ?? [])],
  }
  const writes: Array<{ op: 'delete' | 'update'; table: string; payload?: Row; matched: string[] }> = []
  const removedPaths: string[][] = []

  function query(table: string, mode: 'select' | 'delete' | 'update', payload?: Row) {
    const filters: Array<(row: Row) => boolean> = []
    const q: Record<string, unknown> = {}
    let range: [number, number] | null = null
    const rows = () => {
      const matched = tables[table].filter((row) => filters.every((f) => f(row)))
      return range ? matched.slice(range[0], range[1] + 1) : matched
    }
    q.order = () => q
    q.range = (from: number, to: number) => { range = [from, to]; return q }
    q.select = () => q
    q.eq = (col: string, val: unknown) => { filters.push((r) => r[col] === val); return q }
    q.neq = (col: string, val: unknown) => { filters.push((r) => r[col] !== val); return q }
    q.in = (col: string, vals: unknown[]) => { filters.push((r) => vals.includes(r[col])); return q }
    q.is = (col: string, val: unknown) => { filters.push((r) => r[col] === val); return q }
    q.maybeSingle = async () => ({ data: rows()[0] ?? null, error: null })
    const run = () => {
      const matched = rows()
      if (mode === 'select' && table === 'brand_kit_reference_set_items' && seed.failSetRead) {
        return { data: null, error: { message: 'injected set read failure' } }
      }
      if (mode !== 'select' && seed.failOn?.op === mode && seed.failOn.table === table) {
        writes.push({ op: mode, table, payload, matched: [] })
        return { data: null, error: { message: `injected ${mode} failure on ${table}` } }
      }
      if (mode === 'delete') {
        writes.push({ op: 'delete', table, matched: matched.map((r) => String(r.id)) })
        tables[table] = tables[table].filter((r) => !matched.includes(r))
      } else if (mode === 'update') {
        writes.push({ op: 'update', table, payload, matched: matched.map((r) => String(r.id)) })
        matched.forEach((r) => Object.assign(r, payload))
      }
      // An update with `.select()` returns the rows it matched, as PostgREST does — the prune's
      // optimistic write reads that to know it landed (ENG-705).
      return { data: mode === 'delete' ? null : matched, error: null }
    }
    q.then = (resolve: (v: unknown) => unknown) => Promise.resolve(run()).then(resolve)
    return q
  }

  const client = {
    from: (table: string) => ({
      select: () => query(table, 'select'),
      delete: () => query(table, 'delete'),
      update: (payload: Row) => query(table, 'update', payload),
    }),
    storage: {
      from: () => ({
        remove: async (paths: string[]) => {
          removedPaths.push(paths)
          return seed.failStorage ? { error: { message: 'injected storage failure' } } : { error: null }
        },
      }),
    },
  }
  return { client, tables, writes, removedPaths }
}

function call(body: unknown) {
  return DELETE(
    new Request('http://localhost/x', { method: 'DELETE', body: JSON.stringify(body) }) as never,
    { params: Promise.resolve({ workspaceId: WS }) },
  )
}

const RUN_IG_1 = 'run-ig-1'
const RUN_IG_2 = 'run-ig-2'
const RUN_WEB = 'run-web'

function seedParts() {
  return {
    runs: [
      { id: RUN_IG_1, client_workspace_id: WS, source_type: 'instagram', source_ref: '@takaful' },
      { id: RUN_IG_2, client_workspace_id: WS, source_type: 'instagram', source_ref: '@takaful' },
      { id: RUN_WEB, client_workspace_id: WS, source_type: 'website', source_ref: 'https://takaful.example' },
    ],
    assets: [
      // brought in only by the handle (across its two runs)
      { id: 'a-only', client_workspace_id: WS, storage_path: 'p/only.jpg', ingest_run_id: RUN_IG_1 },
      // first mirrored by the handle, ALSO seen on the website → shared, must survive
      { id: 'a-shared', client_workspace_id: WS, storage_path: 'p/shared.jpg', ingest_run_id: RUN_IG_2 },
      // an upload that later matched a scraped image → must survive
      { id: 'a-upload', client_workspace_id: WS, storage_path: 'p/upload.jpg', ingest_run_id: null },
      // website-only
      { id: 'a-web', client_workspace_id: WS, storage_path: 'p/web.jpg', ingest_run_id: RUN_WEB },
      // the Primary Logo: an upload, invisible in every reference group, and not collateral
      { id: 'a-logo', client_workspace_id: WS, storage_path: 'p/logo.png', ingest_run_id: null, kind: 'logo' },
      // an upload whose bytes a later scrape matched — SHA-1 dedupe reuses the row, so it still
      // reads as an upload while a live carousel depends on it
      { id: 'a-upload-shared', client_workspace_id: WS, storage_path: 'p/upshared.jpg', ingest_run_id: null },
      // a plain upload: no run, no occurrence anywhere. The only thing "Remove all" may take.
      { id: 'a-upload-pure', client_workspace_id: WS, storage_path: 'p/pure.jpg', ingest_run_id: null },
      // ENG-2416 — a style round's painted slide: its preview, never removed with the uploads.
      { id: 'a-painted', client_workspace_id: WS, storage_path: 'ws/kit/style-sets/72ba9cba-8631-489c-8eb3-afd8846e4ff7/C/v1/0.png', ingest_run_id: null },
    ],
    occurrences: [
      { asset_id: 'a-only', ingest_run_id: RUN_IG_1 },
      { asset_id: 'a-only', ingest_run_id: RUN_IG_2 },
      { asset_id: 'a-shared', ingest_run_id: RUN_IG_2 },
      { asset_id: 'a-shared', ingest_run_id: RUN_WEB },
      { asset_id: 'a-upload', ingest_run_id: RUN_IG_1 },
      { asset_id: 'a-web', ingest_run_id: RUN_WEB },
      { asset_id: 'a-upload-shared', ingest_run_id: RUN_WEB },
    ],
    kit: {
      id: 'kit-1',
      client_workspace_id: WS,
      visual_identity: {
        palette: ['#111111'],
        style_reference_asset_ids: ['a-only', 'a-shared'],
        style_reference_slide_count: 2,
        style_reference_complete: true,
        style_reference_kind: 'multi_seed_set',
        style_reference_assignments: [
          { asset_id: 'a-only', slide_class: 'cover' },
          { asset_id: 'a-shared', slide_class: 'content' },
        ],
        carousel_style_profile: { layoutAnalysisVersion: 6 },
        website_signal: { url: 'https://takaful.example', colors: ['#111111'], fonts: [] },
      },
    },
  }
}

function seed() {
  return makeDb(seedParts())
}

beforeEach(() => {
  vi.clearAllMocks()
  deferred.length = 0
  getUserMock.mockResolvedValue({ data: { user: { id: USER } } })
})

function arrange(db: ReturnType<typeof makeDb>) {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: db.client, isStaff: true } as never)
}

describe('DELETE { source } — a handle, across every run of it', () => {
  it('removes what the source ALONE brought in, keeps what is shared or uploaded, and says so', async () => {
    const db = seed()
    arrange(db)

    const res = await call({ source: { sourceType: 'instagram', sourceRef: '@takaful' } })

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ success: true, removed: 1, kept: 2 })
    expect(db.tables.brand_kit_assets.map((r) => r.id).sort()).toEqual(['a-logo', 'a-painted', 'a-shared', 'a-upload', 'a-upload-pure', 'a-upload-shared', 'a-web'])
    // ENG-710 — the response is built with the rows gone and the run rows gone, and NOTHING yet
    // removed from storage; the objects go after the response.
    expect(db.removedPaths).toEqual([])
    expect(db.tables.brand_kit_ingest_runs.map((r) => r.id)).toEqual([RUN_WEB])
    await runDeferred()
    expect(db.removedPaths.flat()).toEqual(['p/only.jpg'])
  })

  it('re-points a surviving shared asset off the removed run BEFORE the run rows go', async () => {
    // `brand_kit_assets.ingest_run_id` is ON DELETE SET NULL, and NULL means "uploaded". Without
    // the re-point, removing the handle would relabel a scraped image as a staff upload.
    const db = seed()
    arrange(db)

    await call({ source: { sourceType: 'instagram', sourceRef: '@takaful' } })

    const shared = db.tables.brand_kit_assets.find((r) => r.id === 'a-shared')
    expect(shared?.ingest_run_id).toBe(RUN_WEB)
    const repoint = db.writes.findIndex((w) => w.op === 'update' && w.table === 'brand_kit_assets')
    const runDelete = db.writes.findIndex((w) => w.op === 'delete' && w.table === 'brand_kit_ingest_runs')
    expect(repoint).toBeGreaterThan(-1)
    expect(runDelete).toBeGreaterThan(repoint)
    expect(db.tables.brand_kit_ingest_runs.map((r) => r.id)).toEqual([RUN_WEB])
  })

  it('prunes the style selection BEFORE the rows are deleted, and drops what was derived from it', async () => {
    const db = seed()
    arrange(db)

    await call({ source: { sourceType: 'instagram', sourceRef: '@takaful' } })

    const kitUpdate = db.writes.findIndex((w) => w.op === 'update' && w.table === 'brand_kits')
    const assetDelete = db.writes.findIndex((w) => w.op === 'delete' && w.table === 'brand_kit_assets')
    expect(kitUpdate).toBeGreaterThan(-1)
    expect(kitUpdate).toBeLessThan(assetDelete)

    const identity = db.tables.brand_kits[0].visual_identity as Record<string, unknown>
    expect(identity.style_reference_asset_ids).toEqual(['a-shared'])
    expect(identity.style_reference_assignments).toEqual([{ asset_id: 'a-shared', slide_class: 'content' }])
    expect(identity).not.toHaveProperty('carousel_style_profile')
    // A seed set with a role left is still a seed set — with a role missing, not "complete".
    expect(identity.style_reference_kind).toBe('multi_seed_set')
    expect(identity.style_reference_slide_count).toBe(2)
    expect(identity.style_reference_complete).toBe(false)
    // Untouched: what the removal has no business with.
    expect(identity.palette).toEqual(['#111111'])
    expect(identity).toHaveProperty('website_signal')
  })

  it('an unknown source is a 404, and nothing is written', async () => {
    const db = seed()
    arrange(db)
    const res = await call({ source: { sourceType: 'instagram', sourceRef: '@nobody' } })
    expect(res.status).toBe(404)
    expect(db.writes).toEqual([])
  })
})

describe('DELETE { source } — the website', () => {
  it('drops website_signal along with the images only it brought in', async () => {
    const db = seed()
    arrange(db)

    const res = await call({ source: { sourceType: 'website', sourceRef: 'https://takaful.example' } })

    await expect(res.json()).resolves.toMatchObject({ removed: 1, kept: 2 })
    expect(db.tables.brand_kit_assets.map((r) => r.id).sort()).toEqual(['a-logo', 'a-only', 'a-painted', 'a-shared', 'a-upload', 'a-upload-pure', 'a-upload-shared'])
    const identity = db.tables.brand_kits[0].visual_identity as Record<string, unknown>
    expect(identity).not.toHaveProperty('website_signal')
    // The selection did not name a-web, so it is left exactly as it was.
    expect(identity.style_reference_asset_ids).toEqual(['a-only', 'a-shared'])
    expect(identity).toHaveProperty('carousel_style_profile')
  })
})

describe('DELETE { uploads: true }', () => {
  it('removes every direct upload and nothing scraped', async () => {
    const db = seed()
    arrange(db)
    const res = await call({ uploads: true })
    await expect(res.json()).resolves.toMatchObject({ removed: 1, kept: 2 })
    // a-logo is a logo; a-upload and a-upload-shared are load-bearing for a live source. All stay.
    expect(db.tables.brand_kit_assets.map((r) => r.id).sort()).toEqual(['a-logo', 'a-only', 'a-painted', 'a-shared', 'a-upload', 'a-upload-shared', 'a-web'])
  })
})

describe('DELETE { id } — the per-asset path now prunes too', () => {
  it('a deleted selected asset leaves the selection; an empty selection loses its keys', async () => {
    const db = makeDb({
      runs: [],
      assets: [{ id: 'a-1', client_workspace_id: WS, storage_path: 'p/1.jpg', ingest_run_id: null }],
      occurrences: [],
      kit: {
        id: 'kit-1',
        client_workspace_id: WS,
        visual_identity: {
          style_reference_asset_ids: ['a-1'],
          style_reference_kind: 'single_image_seed',
          carousel_style_profile: { layoutAnalysisVersion: 6 },
        },
      },
    })
    arrange(db)

    const res = await call({ id: 'a-1' })

    expect(res.status).toBe(200)
    const identity = db.tables.brand_kits[0].visual_identity as Record<string, unknown>
    expect(identity).not.toHaveProperty('style_reference_asset_ids')
    expect(identity).not.toHaveProperty('carousel_style_profile')
    expect(identity).not.toHaveProperty('style_reference_kind')
    expect(db.tables.brand_kit_assets).toEqual([])
  })
})

describe('what a bulk removal must never take', () => {
  it('leaves the Primary Logo alone — it is in no group, so it is not collateral', async () => {
    const db = seed()
    arrange(db)
    await call({ uploads: true })
    expect(db.tables.brand_kit_assets.some((r) => r.id === 'a-logo')).toBe(true)

    const db2 = seed()
    arrange(db2)
    await call({ source: { sourceType: 'website', sourceRef: 'https://takaful.example' } })
    expect(db2.tables.brand_kit_assets.some((r) => r.id === 'a-logo')).toBe(true)
  })

  it('keeps an upload a live scrape reused, and counts it as kept', async () => {
    // SHA-1 dedupe reuses the upload's row rather than inserting a second asset, so an upload can
    // be the image a live Instagram carousel renders. "Remove all" must not take it.
    const db = seed()
    arrange(db)
    const res = await call({ uploads: true })
    await expect(res.json()).resolves.toMatchObject({ removed: 1, kept: 2 })
    expect(db.tables.brand_kit_assets.some((r) => r.id === 'a-upload-shared')).toBe(true)
    expect(db.tables.brand_kit_assets.some((r) => r.id === 'a-upload')).toBe(true)
    expect(db.tables.brand_kit_assets.some((r) => r.id === 'a-upload-pure')).toBe(false)
  })
})

describe('dryRun — the number the operator confirms', () => {
  it('answers what would go and writes NOTHING', async () => {
    const db = seed()
    arrange(db)
    const res = await call({ source: { sourceType: 'instagram', sourceRef: '@takaful' }, dryRun: true })
    await expect(res.json()).resolves.toMatchObject({ removed: 1, kept: 2, dryRun: true })
    expect(db.writes).toEqual([])
    expect(db.removedPaths).toEqual([])
    expect(db.tables.brand_kit_assets).toHaveLength(8)
  })

  it('matches what the real removal then does', async () => {
    const dry = seed()
    arrange(dry)
    const dryBody = (await (await call({ uploads: true, dryRun: true })).json()) as { removed: number }
    const wet = seed()
    arrange(wet)
    const wetBody = (await (await call({ uploads: true })).json()) as { removed: number }
    expect(dryBody.removed).toBe(wetBody.removed)
  })
})

describe('half-done removals are reported, not papered over', () => {
  it('a failed re-point keeps the run rows rather than relabelling a scraped image an upload', async () => {
    // `ingest_run_id` is ON DELETE SET NULL and NULL means "uploaded". Dropping the runs after a
    // failed re-point would hand a-shared a NULL run — and the next "Remove all" would destroy it.
    const db = makeDb({ ...seedParts(), failOn: { op: 'update', table: 'brand_kit_assets' } })
    arrange(db)

    const res = await call({ source: { sourceType: 'instagram', sourceRef: '@takaful' } })

    expect(res.status).toBe(500)
    expect(db.tables.brand_kit_ingest_runs.map((r) => r.id).sort()).toEqual([RUN_IG_1, RUN_IG_2, RUN_WEB].sort())
    const shared = db.tables.brand_kit_assets.find((r) => r.id === 'a-shared')
    expect(shared?.ingest_run_id).toBe(RUN_IG_2)
  })

  it('a failed delete puts the operator’s style declarations back', async () => {
    const db = makeDb({ ...seedParts(), failOn: { op: 'delete', table: 'brand_kit_assets' } })
    arrange(db)

    const res = await call({ source: { sourceType: 'instagram', sourceRef: '@takaful' } })

    expect(res.status).toBe(500)
    const identity = db.tables.brand_kits[0].visual_identity as Record<string, unknown>
    expect(identity.style_reference_asset_ids).toEqual(['a-only', 'a-shared'])
    expect(identity).toHaveProperty('carousel_style_profile')
    expect(identity).toHaveProperty('style_reference_complete')
  })

  it('the trailing delete skips a path a fresh row names again — a re-upload in the window keeps its file', async () => {
    const db = seed()
    arrange(db)
    const res = await call({ source: { sourceType: 'instagram', sourceRef: '@takaful' } })
    expect(res.status).toBe(200)
    // Between the response and the deferred delete, the same bytes are uploaded again: same
    // content-addressed path, new row.
    db.tables.brand_kit_assets.push({ id: 'a-again', client_workspace_id: WS, storage_path: 'p/only.jpg', ingest_run_id: null })
    await runDeferred()
    expect(db.removedPaths.flat()).toEqual([])
  })

  it('a storage failure after the response changes nothing the operator sees: rows gone, 200, no storage count claimed', async () => {
    // ENG-710 — the objects a cut-short delete leaves behind are the orphan sweep's job
    // (`sweepOrphanedBrandAssetObjects`), not something to warn a client about.
    const db = makeDb({ ...seedParts(), failStorage: true })
    arrange(db)
    const res = await call({ source: { sourceType: 'instagram', sourceRef: '@takaful' } })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ removed: 1, kept: 2 })
    expect('storageFailures' in body).toBe(false)
    await runDeferred()
    expect(db.removedPaths.flat()).toEqual(['p/only.jpg'])
    expect(db.tables.brand_kit_assets.find((r) => r.id === 'a-only')).toBeUndefined()
  })
})

describe('ENG-807 — a bulk removal never takes a slide that sits in a set', () => {
  // `brand_kit_reference_set_items.asset_id` is ON DELETE CASCADE: deleting the picture silently
  // takes the slide out of the set. Since ENG-786 several files uploaded at once ARE a set, so
  // "Remove all" emptied every upload set (reproduced on staging 23 Sep: 12 of 12 uploads in
  // Torchlight 10 were set slides, and the dry run offered to remove all 12).
  function seedWithSets(extra: { failSetRead?: boolean } = {}) {
    const parts = seedParts()
    return makeDb({
      ...parts,
      assets: [
        ...parts.assets,
        { id: 'a-upload-in-set', client_workspace_id: WS, storage_path: 'p/upset.jpg', ingest_run_id: null },
        { id: 'a-post-in-set', client_workspace_id: WS, storage_path: 'p/postset.jpg', ingest_run_id: 'run-post' },
      ],
      runs: [...parts.runs, { id: 'run-post', client_workspace_id: WS, source_type: 'instagram_post', source_ref: 'https://www.instagram.com/p/X/' }],
      occurrences: [...parts.occurrences, { asset_id: 'a-post-in-set', ingest_run_id: 'run-post' }],
      setItems: [
        { set_id: 'set-upload', asset_id: 'a-upload-in-set', position: 0 },
        { set_id: 'set-post', asset_id: 'a-post-in-set', position: 0 },
      ],
      ...extra,
    })
  }

  it('"Remove all" keeps an upload that is a set slide and says how many stayed', async () => {
    const db = seedWithSets()
    arrange(db)
    const res = await call({ uploads: true })
    await expect(res.json()).resolves.toMatchObject({ removed: 1, kept: 2, inSets: 1 })
    expect(db.tables.brand_kit_assets.some((r) => r.id === 'a-upload-in-set')).toBe(true)
    expect(db.tables.brand_kit_assets.some((r) => r.id === 'a-upload-pure')).toBe(false)
    await runDeferred()
    expect(db.removedPaths.flat()).toEqual(['p/pure.jpg'])
  })

  it('"Remove source" keeps the set slides it brought in, AND the run they hang from', async () => {
    // The run stays: `ingest_run_id` is ON DELETE SET NULL, and a NULL run reads as "uploaded".
    const db = seedWithSets()
    arrange(db)
    const res = await call({ source: { sourceType: 'instagram_post', sourceRef: 'https://www.instagram.com/p/X/' } })
    await expect(res.json()).resolves.toMatchObject({ removed: 0, inSets: 1 })
    const post = db.tables.brand_kit_assets.find((r) => r.id === 'a-post-in-set')
    expect(post?.ingest_run_id).toBe('run-post')
    expect(db.tables.brand_kit_ingest_runs.some((r) => r.id === 'run-post')).toBe(true)
    expect(db.writes.filter((w) => w.op === 'delete')).toEqual([])
  })

  it('"Remove source" still removes the rest of a source whose other pictures are in a set', async () => {
    const parts = seedParts()
    const db = makeDb({ ...parts, setItems: [{ set_id: 'set-ig', asset_id: 'a-only', position: 0 }] })
    arrange(db)
    const res = await call({ source: { sourceType: 'instagram', sourceRef: '@takaful' } })
    await expect(res.json()).resolves.toMatchObject({ removed: 0, kept: 2, inSets: 1 })
    expect(db.tables.brand_kit_assets.some((r) => r.id === 'a-only')).toBe(true)
    // a-only hangs from RUN_IG_1, which stays; RUN_IG_2 (nothing in a set hangs from it) goes.
    expect(db.tables.brand_kit_ingest_runs.map((r) => r.id).sort()).toEqual([RUN_IG_1, RUN_WEB].sort())
    // The kept slide is still selected: nothing pruned it from the style.
    const identity = db.tables.brand_kits[0].visual_identity as Record<string, unknown>
    expect(identity.style_reference_asset_ids).toEqual(['a-only', 'a-shared'])
  })

  it('the dry run counts the set slides as staying and matches the real removal', async () => {
    const dry = seedWithSets()
    arrange(dry)
    const dryBody = await (await call({ uploads: true, dryRun: true })).json()
    expect(dryBody).toMatchObject({ removed: 1, inSets: 1, dryRun: true })
    expect(dry.writes).toEqual([])
    const wet = seedWithSets()
    arrange(wet)
    const wetBody = await (await call({ uploads: true })).json()
    expect(wetBody).toMatchObject({ removed: dryBody.removed, inSets: dryBody.inSets })
  })

  it('removes nothing when set membership cannot be read', async () => {
    const db = seedWithSets({ failSetRead: true })
    arrange(db)
    expect((await call({ uploads: true })).status).toBe(500)
    expect((await call({ source: { sourceType: 'instagram', sourceRef: '@takaful' } })).status).toBe(500)
    expect(db.writes).toEqual([])
  })
})

describe('ENG-804 — "Clear old loose pictures"', () => {
  // Loose = not a logo, not a set slide, not from an Instagram account or post link. In the seed:
  // a-web (website only), a-upload-shared (an upload the WEBSITE reused), a-upload-pure. Kept:
  // a-only / a-shared (Instagram runs), a-upload (an upload an Instagram scrape reused), a-logo.
  it('deletes only the loose pictures, and says how many', async () => {
    const db = seed()
    arrange(db)
    const res = await call({ loose: true })
    await expect(res.json()).resolves.toMatchObject({ removed: 3, inSets: 0, inStyle: 0 })
    // ENG-2416 — the style round's painted slide stays: it is a preview, not a loose picture.
    expect(db.tables.brand_kit_assets.map((r) => r.id).sort()).toEqual(['a-logo', 'a-only', 'a-painted', 'a-shared', 'a-upload'])
    await runDeferred()
    expect(db.removedPaths.flat().sort()).toEqual(['p/pure.jpg', 'p/upshared.jpg', 'p/web.jpg'])
  })

  it('never takes a set slide, and the dry run writes nothing and matches', async () => {
    const parts = seedParts()
    const dry = makeDb({ ...parts, setItems: [{ set_id: 'set-1', asset_id: 'a-upload-pure', position: 0 }] })
    arrange(dry)
    await expect((await call({ loose: true, dryRun: true })).json()).resolves.toMatchObject({ removed: 2, inSets: 1, dryRun: true })
    expect(dry.writes).toEqual([])
    const wet = makeDb({ ...seedParts(), setItems: [{ set_id: 'set-1', asset_id: 'a-upload-pure', position: 0 }] })
    arrange(wet)
    await expect((await call({ loose: true })).json()).resolves.toMatchObject({ removed: 2, inSets: 1 })
    expect(wet.tables.brand_kit_assets.some((r) => r.id === 'a-upload-pure')).toBe(true)
  })

  it('warns when the chosen style uses a loose picture, then prunes it from the style', async () => {
    const parts = seedParts()
    const kit = { ...parts.kit, visual_identity: { style_reference_asset_ids: ['a-web'], style_reference_kind: 'single_image_seed', carousel_style_profile: { layoutAnalysisVersion: 6 } } }
    const dry = makeDb({ ...parts, kit })
    arrange(dry)
    await expect((await call({ loose: true, dryRun: true })).json()).resolves.toMatchObject({ inStyle: 1 })
    const wet = makeDb({ ...seedParts(), kit: { ...kit, visual_identity: { ...kit.visual_identity } } })
    arrange(wet)
    await call({ loose: true })
    expect(wet.tables.brand_kits[0].visual_identity).not.toHaveProperty('style_reference_asset_ids')
  })

  it('removes nothing when set membership cannot be read', async () => {
    const db = makeDb({ ...seedParts(), failSetRead: true })
    arrange(db)
    expect((await call({ loose: true })).status).toBe(500)
    expect(db.writes).toEqual([])
  })
})
