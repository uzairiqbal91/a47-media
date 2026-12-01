/**
 * U5 (plan 2026-07-22-004, R13) — promoting a chat attachment to the brand kit: a durable
 * workspace-scoped copy + an upload-tier `brand_kit_assets` row; content-hash dedupe surfaces
 * "already in the brand kit" instead of a duplicate; the guard refuses anything that is not
 * THIS workspace's transient upload.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHash } from 'node:crypto'

const getUserMock = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: getUserMock } }),
  // ENG-912 external gates (forbidIfExternal / assertCanGenerate) ask for a service client. A bare
  // stub has no `rpc`, so getMcCapabilities reports kind 'none': a regular creator, not external.
  createServiceClient: async () => ({}),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
const scoreMock = vi.fn(async (..._a: unknown[]) => {})
vi.mock('@/lib/ingest/score-brand-asset', () => ({
  scoreUploadedBrandAsset: (...a: unknown[]) => scoreMock(...a),
}))

// ENG-2502: the per-person cap on upload-time scoring. Allowed by default, like a fail-open limiter.
const rateLimitMock = vi.fn(async (..._a: unknown[]): Promise<{ allowed: boolean }> => ({ allowed: true }))
vi.mock('@/lib/api/db-rate-limit', () => ({
  checkDbRateLimit: (...a: unknown[]) => rateLimitMock(...a),
}))

import { POST } from './route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'
import { TRANSIENT_ATTACHMENT_BUCKET } from '@/lib/workspace/workspace-references'

const SUPABASE = 'https://projectref.supabase.co'
const WS = '11111111-1111-1111-1111-111111111111'
const SIBLING = '22222222-2222-2222-2222-222222222222'
const KIT = 'kit-1'
const USER = 'user-1'
const IMAGE_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 6, 7, 8])
const SHA1 = createHash('sha1').update(IMAGE_BYTES).digest('hex')

function makeClient(opts: { existingAsset?: boolean | Record<string, unknown>; inSet?: boolean; racedRow?: Record<string, unknown>; downloadFails?: boolean }) {
  let assetReads = 0
  const uploads: Array<{ bucket: string; path: string }> = []
  const inserts: Array<Record<string, unknown>> = []
  const upserts: Array<{ table: string; row: Record<string, unknown> }> = []
  const b: Record<string, unknown> = {}
  let table = ''
  b.from = (t: string) => { table = t; return b }
  b.select = () => b
  b.eq = () => b
  b.is = () => b
  b.single = async () =>
    table === 'client_workspaces' ? { data: { brand_kit_id: KIT }, error: null } : { data: null, error: null }
  b.limit = () => b
  b.maybeSingle = async () => {
    if (table === 'brand_kit_reference_set_items') return { data: opts.inSet ? { set_id: 'set-1' } : null, error: null }
    if (table === 'brand_kit_asset_sources') return { data: null, error: null }
    if (table === 'brand_kits') return { data: { visual_identity: {} }, error: null }
    // A row of the same bytes lands after the first read (the insert then hits the dedupe).
    if (opts.racedRow && table === 'brand_kit_assets') return { data: (assetReads += 1) === 1 ? null : opts.racedRow, error: null }
    return { data: opts.existingAsset ? (typeof opts.existingAsset === 'object' ? opts.existingAsset : { id: 'asset-1' }) : null, error: null }
  }
  // ENG-197 made `persistAsset` read the new row's id back (`.insert().select('id').maybeSingle()`)
  // so it can attach a `brand_kit_asset_sources` provenance row. The mock has to offer that chain,
  // or every caller of persistAsset 500s here while working fine against real PostgREST.
  b.insert = (row: Record<string, unknown>) => {
    inserts.push(row)
    if (opts.racedRow) {
      const dup = { code: '23505', message: 'duplicate' }
      return { error: dup, select: () => ({ maybeSingle: async () => ({ data: null, error: dup }) }) }
    }
    return {
      error: null,
      select: () => ({ maybeSingle: async () => ({ data: { id: 'asset-new' }, error: null }) }),
    }
  }
  b.upsert = (row: Record<string, unknown>) => {
    upserts.push({ table, row })
    return { error: null }
  }
  const client = {
    ...b,
    storage: {
      from: (bucket: string) => ({
        download: async (path: string) => {
          expect(bucket).toBe(TRANSIENT_ATTACHMENT_BUCKET)
          if (opts.downloadFails) return { data: null, error: { message: 'not found' } }
          expect(path.startsWith(`${WS}/`)).toBe(true)
          return { data: new Blob([IMAGE_BYTES], { type: 'image/png' }), error: null }
        },
        upload: async (path: string) => {
          uploads.push({ bucket, path })
          return { error: null }
        },
      }),
    },
  }
  return { client, uploads, inserts, upserts }
}

let uploads: Array<{ bucket: string; path: string }>
let inserts: Array<Record<string, unknown>>

function req(body: unknown) {
  return { json: async () => body } as never
}
const params = Promise.resolve({ workspaceId: WS })

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE
  getUserMock.mockResolvedValue({ data: { user: { id: USER } } })
})
afterEach(() => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL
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

describe('POST brand-kit/assets/promote', () => {
  it('creates a durable workspace-scoped asset + an UPLOAD-tier row (participates in the no-attachment selection)', async () => {
    const c = makeClient({})
    uploads = c.uploads
    inserts = c.inserts
    actorWith(c.client)

    const res = await POST(
      req({ path: `${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/att-1.png` }),
      { params },
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ success: true, alreadyInBrandKit: false })

    // Durable copy in the brand-kit bucket, content-addressed under the workspace.
    expect(uploads).toEqual([{ bucket: BRAND_KIT_BUCKET, path: `${WS}/${KIT}/${SHA1}.png` }])
    // The row is what makes it join the no-attachment brand selection (U3): upload tier
    // (ingest_run_id NULL — the curated population), workspace-scoped, kind 'image'.
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({
      brand_kit_id: KIT,
      client_workspace_id: WS,
      ingest_run_id: null,
      storage_path: `${WS}/${KIT}/${SHA1}.png`,
      kind: 'image',
      sha1: SHA1,
    })
    expect(scoreMock).toHaveBeenCalledTimes(1)
  })

  it('ENG-2502: over the per-person scoring cap the picture is still saved, only left for the background scorer', async () => {
    const c = makeClient({})
    inserts = c.inserts
    actorWith(c.client)
    rateLimitMock.mockResolvedValueOnce({ allowed: false })

    const res = await POST(req({ path: `${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/att-1.png` }), { params })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, alreadyInBrandKit: false })
    expect(inserts).toHaveLength(1)
    expect(rateLimitMock).toHaveBeenCalledWith(`brand-picture-score:${USER}`, expect.any(Array))
    expect(scoreMock).not.toHaveBeenCalled()
  })

  it('promoting the SAME image twice dedupes on the content hash — no upload, no row', async () => {
    const c = makeClient({ existingAsset: true })
    uploads = c.uploads
    inserts = c.inserts
    actorWith(c.client)

    const res = await POST(req({ path: `${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/att-1.png` }), { params })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, alreadyInBrandKit: true })
    expect(uploads).toHaveLength(0)
    expect(inserts).toHaveLength(0)
    expect(scoreMock).not.toHaveBeenCalled()
  })

  it('ENG-2419: an unsaved style letter\'s painted slide is not added, and the reply says to save its set', async () => {
    const painted = { id: 'asset-1', kind: 'image', ingest_run_id: null, storage_path: `${WS}/${KIT}/style-sets/r/B/v1/0.png` }
    const c = makeClient({ existingAsset: painted })
    actorWith(c.client)
    const res = await POST(req({ path: `${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/att-1.png` }), { params })
    expect(await res.json()).toEqual({ success: true, alreadyInBrandKit: true, stylePreview: true, message: expect.stringContaining('may be removed after 30 days') })
    expect(c.uploads).toHaveLength(0)
    expect(c.inserts).toHaveLength(0)

    // The same bytes landing between the read and the insert: answered as that row, nothing graded.
    const raced = makeClient({ racedRow: painted })
    actorWith(raced.client)
    const racedRes = await POST(req({ path: `${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/att-1.png` }), { params })
    expect(await racedRes.json()).toEqual({ success: true, alreadyInBrandKit: true, stylePreview: true, message: expect.any(String) })
    expect(scoreMock).not.toHaveBeenCalled()

    const inSet = makeClient({ existingAsset: painted, inSet: true })
    actorWith(inSet.client)
    const saved = await POST(req({ path: `${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/att-1.png` }), { params })
    expect(await saved.json()).toEqual({ success: true, alreadyInBrandKit: true })
  })

  it('a SIBLING-workspace attachment is refused', async () => {
    const c = makeClient({})
    actorWith(c.client)
    const res = await POST(req({ path: `${TRANSIENT_ATTACHMENT_BUCKET}/${SIBLING}/stolen.png` }), { params })
    expect(res.status).toBe(400)
  })

  it('a brand-kit object is NOT promotable (only the transient bucket is)', async () => {
    const c = makeClient({})
    actorWith(c.client)
    const res = await POST(req({ path: `${BRAND_KIT_BUCKET}/${WS}/${KIT}/abc.jpg` }), { params })
    expect(res.status).toBe(400)
  })

  it('an EXPIRED attachment (object gone) is a clean 404, not a 500', async () => {
    const c = makeClient({ downloadFails: true })
    actorWith(c.client)
    const res = await POST(req({ path: `${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/gone.png` }), { params })
    expect(res.status).toBe(404)
    const body = await res.json()
    expect(body.error).toMatch(/expired/)
  })

  it('an unauthorized caller gets the actor 403', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    const res = await POST(req({ path: `${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/att-1.png` }), { params })
    expect(res.status).toBe(403)
  })
})
