/**
 * GET /api/w/[workspaceId]/brand-kit/assets
 *
 * The display surface for mirrored brand imagery. The bucket is PRIVATE, so the load-bearing
 * behaviours are: authorize the workspace (`resolveWorkspaceActor`) before reading anything, and
 * hand back short-lived SIGNED urls minted server-side — never a raw storage path.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(),
  workspaceActorErrorResponse: vi.fn(
    () => new Response(JSON.stringify({ error: 'denied' }), { status: 403 }),
  ),
}))

import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { GET } from '@/app/api/w/[workspaceId]/brand-kit/assets/route'

const WS = 'ws-1'
const getUser = vi.fn()
const createSignedUrls = vi.fn()
/** Every `.or(...)` filter a query used, by table. */
const orFilters: Array<{ table: string; filter: string }> = []

function serviceClient(
  assetRows: unknown[],
  runRows: unknown[],
  visualIdentity: unknown = null,
  errors: Partial<Record<'assets' | 'runs' | 'kit', { message: string }>> = {},
  sourceRows: unknown[] = [],
) {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {}
      const chain = () => b
      b.select = chain
      b.eq = chain
      // ENG-1893 (#2293) — the reference sets leave out one-off chat sets (`.neq('origin', 'chat_reference')`).
      b.neq = chain
      b.in = chain
      b.order = chain
      // ENG-2417 — the gallery leaves out a style round's painted slides (`.or(storage_path.not.like…,kind.neq.image)`).
      b.or = (filter: string) => {
        orFilters.push({ table, filter })
        return b
      }
      // ENG-2417 — painted slides a saved style set still uses (`.like('storage_path', …)`). These
      // fixtures hold no painted slides, so that read finds none.
      let paintedSlidesOnly = false
      b.like = () => {
        paintedSlidesOnly = true
        return b
      }
      const page = () =>
        Promise.resolve({
          data: paintedSlidesOnly
            ? []
            : table === 'brand_kit_assets'
              ? assetRows
              : table === 'brand_kit_asset_sources'
                ? sourceRows
                : runRows,
          error:
            table === 'brand_kit_assets'
              ? errors.assets ?? null
              : table === 'brand_kit_ingest_runs'
                ? errors.runs ?? null
                : null,
        })
      b.limit = page
      // ENG-772 — the gallery reads in pages (`.range`); a fixture smaller than one page is one page.
      b.range = page
      // The brand_kits visual-identity read (Stage 2b) uses maybeSingle().
      b.maybeSingle = () =>
        Promise.resolve({
          data: { visual_identity: visualIdentity },
          error: errors.kit ?? null,
        })
      return b
    },
    storage: {
      from: () => ({ createSignedUrls }),
    },
  }
}

function req() {
  return new NextRequest(`http://localhost/api/w/${WS}/brand-kit/assets`)
}
const params = Promise.resolve({ workspaceId: WS })

beforeEach(() => {
  vi.clearAllMocks()
  orFilters.length = 0
  getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
})

describe('GET brand-kit assets', () => {
  it('401s an unauthenticated caller', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    const res = await GET(req(), { params })
    expect(res.status).toBe(401)
    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
  })

  it('403s a caller who may not act in the workspace — before any read', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    const res = await GET(req(), { params })
    expect(res.status).toBe(403)
    expect(createSignedUrls).not.toHaveBeenCalled()
  })

  it('returns SIGNED urls (never raw paths) and the run status', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      client: serviceClient(
        [{ id: 'a1', storage_path: 'ws-1/kit-1/abc.jpg', kind: 'image', source_url: 'https://ig/p', width: 1, height: 1 }],
        [{ id: 'r1', source_type: 'instagram', source_ref: '@x', status: 'completed', item_count: 3, failure_reason: null, created_at: 't' }],
      ),
    } as never)
    createSignedUrls.mockResolvedValue({
      data: [{ path: 'ws-1/kit-1/abc.jpg', signedUrl: 'https://signed/abc?token=xyz', error: null }],
      error: null,
    })

    const res = await GET(req(), { params })
    expect(res.status).toBe(200)
    const body = await res.json()

    expect(body.assets).toHaveLength(1)
    expect(body.assets[0].url).toBe('https://signed/abc?token=xyz')
    expect(body.unavailable).toBe(0)
    // The raw storage path must never reach the client.
    expect(JSON.stringify(body)).not.toContain('ws-1/kit-1/abc.jpg')
    expect(body.runs[0]).toMatchObject({ status: 'completed', item_count: 3 })
    // ENG-2417 — painted slides from a style round never reach the gallery list.
    expect(orFilters).toContainEqual({
      table: 'brand_kit_assets',
      filter: expect.stringMatching(/^storage_path\.not\.like\..+,kind\.neq\.image$/),
    })
  })

  it('leaves out one unsignable object and still returns the rest (ENG-204)', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      client: serviceClient(
        [
          { id: 'a1', storage_path: 'p1', kind: 'image', source_url: null, width: null, height: null },
          { id: 'a2', storage_path: 'p2', kind: 'image', source_url: null, width: null, height: null },
        ],
        [{ id: 'r1', source_type: 'instagram', source_ref: '@x', status: 'completed', item_count: 2, failure_reason: null, created_at: 't' }],
      ),
    } as never)
    createSignedUrls.mockResolvedValue({
      data: [
        { path: 'p1', signedUrl: 'https://signed/p1', error: null },
        { path: 'p2', signedUrl: null, error: { message: 'not found' } },
      ],
      error: null,
    })

    const res = await GET(req(), { params })
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.assets.map((asset: { id: string }) => asset.id)).toEqual(['a1'])
    expect(body.assets[0].url).toBe('https://signed/p1')
    expect(body.unavailable).toBe(1)
    expect(body.runs).toHaveLength(1)
    expect(JSON.stringify(body)).not.toContain('p2')
    expect(errorSpy).toHaveBeenCalledWith('[brand-kit/assets] 1 object(s) could not be signed')
    errorSpy.mockRestore()
  })

  it('still fails the request when the signing call itself fails', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      client: serviceClient(
        [{ id: 'a1', storage_path: 'p1', kind: 'image', source_url: null, width: null, height: null }],
        [],
      ),
    } as never)
    createSignedUrls.mockResolvedValue({
      data: null,
      error: { message: 'storage unavailable' },
    })

    const res = await GET(req(), { params })
    const body = await res.json()
    expect(res.status).toBe(502)
    expect(body.error).toBe('Failed to load brand asset files')
  })

  it('fails explicitly when a gallery database read fails', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      client: serviceClient([], [], null, {
        assets: { message: 'brand_kit_assets unavailable' },
      }),
    } as never)

    const res = await GET(req(), { params })
    const body = await res.json()
    expect(res.status).toBe(500)
    expect(body.error).toBe('Failed to load brand assets')
    expect(createSignedUrls).not.toHaveBeenCalled()
  })

  it('returns the extracted visual identity when the brand kit has one', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      client: serviceClient([], [], { palette: ['#112233'], mood: 'warm, photojournalistic' }),
    } as never)

    const res = await GET(req(), { params })
    const body = await res.json()
    expect(body.visualIdentity).toMatchObject({ mood: 'warm, photojournalistic' })
  })

  it('returns empty arrays when nothing has been scraped yet', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      client: serviceClient([], []),
    } as never)

    const res = await GET(req(), { params })
    const body = await res.json()
    // ENG-481 round 2 added the server-side source groups and the uploads bucket; both empty here.
    expect(body).toEqual({
      assets: [],
      carousels: [],
      runs: [],
      visualIdentity: null,
      sources: [],
      uploads: { assetIds: [] },
      // ENG-785 — the workspace's reference sets ride along; none yet.
      referenceSets: [],
      truncated: false,
      unavailable: 0,
    })
    expect(createSignedUrls).not.toHaveBeenCalled() // no assets -> no signing round-trip
  })
})
