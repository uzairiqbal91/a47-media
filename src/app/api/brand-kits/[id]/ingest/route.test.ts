import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getUserMock = vi.fn()
const serviceMock = vi.fn()
const resolveWorkspaceActorMock = vi.fn()
const isApifyConfiguredMock = vi.fn()
const startIngestMock = vi.fn()
const extractWebsiteBrandMock = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: getUserMock } }),
  createServiceClient: async () => serviceMock(),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return {
    ...actual,
    resolveWorkspaceActor: (...args: unknown[]) => resolveWorkspaceActorMock(...args),
  }
})
const leaseKeys: number[] = []
vi.mock('@/lib/api/advisory-lock', async (orig) => {
  const actual = await orig<typeof import('@/lib/api/advisory-lock')>()
  return {
    ...actual,
    withAdvisoryLock: async (_client: unknown, key: number, work: () => Promise<unknown>) => {
      leaseKeys.push(key)
      return { acquired: true, result: await work() }
    },
  }
})
vi.mock('@/lib/ingest/apify', () => ({
  isApifyConfigured: () => isApifyConfiguredMock(),
  normalizeInstagramUsername: (value: string) => value.replace(/^@/, ''),
  startIngest: (...args: unknown[]) => startIngestMock(...args),
}))
vi.mock('@/lib/ingest/website', () => ({
  extractWebsiteBrand: (...args: unknown[]) => extractWebsiteBrandMock(...args),
}))
vi.mock('@/lib/net/public-base-url', () => ({
  publicBaseUrl: () => 'https://app.example',
}))

import { POST } from './route'

const KIT = 'kit-1'
const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'user-1'
const params = Promise.resolve({ id: KIT })

function request(body: unknown) {
  return new NextRequest(`http://localhost/api/brand-kits/${KIT}/ingest`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

function makeService(opts: {
  visualIdentity?: unknown
  kit?: { client_workspace_id: string | null; publisher_id: string | null } | null
} = {}) {
  const inserts: Array<{ table: string; payload: Record<string, unknown> }> = []
  const updates: Array<{ table: string; payload: Record<string, unknown> }> = []
  const client = {
    from: (table: string) => {
      let selected = ''
      const query: Record<string, unknown> = {}
      query.select = (columns: string) => {
        selected = columns
        return query
      }
      query.eq = () => query
      query.in = () => query
      query.limit = () => query
      query.maybeSingle = async () => {
        if (table === 'brand_kits' && selected.includes('client_workspace_id')) {
          return {
            data: opts.kit === null
              ? null
              : { id: KIT, ...(opts.kit ?? { client_workspace_id: WS, publisher_id: null }) },
            error: null,
          }
        }
        if (table === 'brand_kits' && selected.includes('visual_identity')) {
          return { data: { visual_identity: opts.visualIdentity ?? null }, error: null }
        }
        return { data: null, error: null }
      }
      query.insert = (payload: Record<string, unknown>) => {
        inserts.push({ table, payload })
        return {
          select: () => ({
            single: async () => ({ data: { id: 'run-1' }, error: null }),
          }),
        }
      }
      query.update = (payload: Record<string, unknown>) => {
        updates.push({ table, payload })
        return { eq: async () => ({ error: null }) }
      }
      return query
    },
  }

  return { client, inserts, updates }
}

beforeEach(() => {
  vi.clearAllMocks()
  leaseKeys.length = 0
  delete process.env.APIFY_WEBHOOK_SECRET
  getUserMock.mockResolvedValue({ data: { user: { id: USER } } })
  isApifyConfiguredMock.mockReturnValue(false)
  resolveWorkspaceActorMock.mockResolvedValue({
    ok: true,
    actorUserId: USER,
    workspaceId: WS,
    via: 'owner',
  })
})

describe('POST brand-kit ingest', () => {
  it('completes website ingest without Apify config and stores website_signal separately', async () => {
    const svc = makeService({
      visualIdentity: {
        palette: ['#111111'],
        operator_note: 'keep me',
      },
    })
    serviceMock.mockReturnValue(svc.client)
    const extractedSignal = {
      url: 'https://brand.example',
      title: 'Brand',
      description: 'Declared by site',
      colors: ['#0f7b6c', '#e8b04b'],
      fonts: ['Sora'],
      logoUrl: 'https://brand.example/logo.svg',
      tokens: { '--brand-primary': '#0F7B6C' },
      extracted_at: '2026-08-17T00:00:00.000Z',
    }
    const websiteSignal = {
      url: 'https://brand.example',
      title: 'Brand',
      description: 'Declared by site',
      colors: ['#0f7b6c', '#e8b04b'],
      fonts: ['Sora'],
      logoUrl: 'https://brand.example/logo.svg',
      tokens: { '--brand-primary': '#0F7B6C' },
      extracted_at: '2026-08-17T00:00:00.000Z',
    }
    extractWebsiteBrandMock.mockResolvedValue(extractedSignal)

    const res = await POST(request({ sourceType: 'website', sourceRef: 'brand.example' }), { params })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      ingestRunId: 'run-1',
      sourceType: 'website',
      status: 'completed',
      itemCount: 2,
      websiteSignal,
    })
    expect(startIngestMock).not.toHaveBeenCalled()
    expect(extractWebsiteBrandMock).toHaveBeenCalledWith('https://brand.example')
    expect(svc.inserts).toContainEqual({
      table: 'brand_kit_ingest_runs',
      payload: expect.objectContaining({
        brand_kit_id: KIT,
        source_type: 'website',
        source_ref: 'https://brand.example',
        status: 'running',
      }),
    })
    expect(svc.updates).toContainEqual({
      table: 'brand_kits',
      payload: {
        visual_identity: {
          // The existing palette WINS — a vision pass looked at the brand's pictures; a stylesheet
          // did not. The website fills gaps only, and never overwrites.
          palette: ['#111111'],
          operator_note: 'keep me',
          // ENG-477 — and the gap it DOES fill. This kit had no typography, so the site's declared
          // typefaces supply it. Before this, a website scrape stored the raw signal and derived
          // nothing, which left four production kits having read a site and learned nothing from it.
          typography: 'Declared on their site: Sora.',
          website_signal: websiteSignal,
        },
        updated_at: expect.any(String),
      },
    })
    expect(svc.updates).toContainEqual({
      table: 'brand_kit_ingest_runs',
      payload: expect.objectContaining({
        status: 'completed',
        failure_reason: null,
        item_count: 2,
      }),
    })
  })

  it('marks a website run failed and returns non-2xx when extraction fails', async () => {
    const svc = makeService()
    serviceMock.mockReturnValue(svc.client)
    extractWebsiteBrandMock.mockRejectedValue(new Error('SSRF: blocked'))

    const res = await POST(request({ sourceType: 'website', sourceRef: 'https://blocked.example' }), { params })

    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({
      ingestRunId: 'run-1',
      sourceType: 'website',
      status: 'failed',
      itemCount: 0,
      error: 'SSRF: blocked',
    })
    expect(svc.updates).toContainEqual({
      table: 'brand_kit_ingest_runs',
      payload: expect.objectContaining({
        status: 'failed',
        failure_reason: 'website_extract_failed',
        item_count: 0,
      }),
    })
    expect(svc.updates.some((update) => update.table === 'brand_kits')).toBe(false)
  })

  it('allows the owner of a legacy personal kit to ingest it', async () => {
    const svc = makeService({
      kit: { client_workspace_id: null, publisher_id: USER },
    })
    serviceMock.mockReturnValue(svc.client)
    extractWebsiteBrandMock.mockResolvedValue({
      url: 'https://brand.example',
      title: 'Brand',
      description: null,
      colors: [],
      fonts: [],
      logoUrl: null,
      tokens: {},
      extracted_at: '2026-08-21T00:00:00.000Z',
    })

    const res = await POST(request({ sourceType: 'website', sourceRef: 'brand.example' }), { params })

    expect(res.status).toBe(200)
    expect(resolveWorkspaceActorMock).not.toHaveBeenCalled()
    expect(svc.inserts).toContainEqual(expect.objectContaining({ table: 'brand_kit_ingest_runs' }))
  })

  it('conceals another user\'s legacy personal kit before making writes', async () => {
    const svc = makeService({
      kit: { client_workspace_id: null, publisher_id: 'another-user' },
    })
    serviceMock.mockReturnValue(svc.client)

    const res = await POST(request({ sourceType: 'website', sourceRef: 'brand.example' }), { params })

    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'Brand kit not found' })
    expect(resolveWorkspaceActorMock).not.toHaveBeenCalled()
    expect(svc.inserts).toHaveLength(0)
    expect(svc.updates).toHaveLength(0)
    expect(extractWebsiteBrandMock).not.toHaveBeenCalled()
  })

  it('rejects an unscoped ownerless kit before making writes', async () => {
    const svc = makeService({
      kit: { client_workspace_id: null, publisher_id: null },
    })
    serviceMock.mockReturnValue(svc.client)

    const res = await POST(request({ sourceType: 'website', sourceRef: 'brand.example' }), { params })

    expect(res.status).toBe(404)
    expect(svc.inserts).toHaveLength(0)
    expect(svc.updates).toHaveLength(0)
  })

  it('persists a null logo when the site declares none, and still completes', async () => {
    const svc = makeService()
    serviceMock.mockReturnValue(svc.client)
    extractWebsiteBrandMock.mockResolvedValue({
      url: 'https://brand.example',
      title: 'Brand',
      description: null,
      colors: ['#0f7b6c'],
      fonts: [],
      logoUrl: null,
      tokens: {},
      extracted_at: '2026-08-26T00:00:00.000Z',
    })

    const res = await POST(request({ sourceType: 'website', sourceRef: 'brand.example' }), { params })

    expect(res.status).toBe(200)
    const kitUpdate = svc.updates.find((update) => update.table === 'brand_kits')
    expect((kitUpdate?.payload as { visual_identity: { website_signal: { logoUrl: unknown } } })
      .visual_identity.website_signal.logoUrl).toBeNull()
  })

  it('drops a logo URL whose scheme is not http(s) — the site chose that string, we render it', async () => {
    const svc = makeService()
    serviceMock.mockReturnValue(svc.client)
    extractWebsiteBrandMock.mockResolvedValue({
      url: 'https://brand.example',
      title: 'Brand',
      description: null,
      colors: [],
      fonts: [],
      logoUrl: 'javascript:alert(1)',
      tokens: {},
      extracted_at: '2026-08-26T00:00:00.000Z',
    })

    const res = await POST(request({ sourceType: 'website', sourceRef: 'brand.example' }), { params })

    expect(res.status).toBe(200)
    const kitUpdate = svc.updates.find((update) => update.table === 'brand_kits')
    expect((kitUpdate?.payload as { visual_identity: { website_signal: { logoUrl: unknown } } })
      .visual_identity.website_signal.logoUrl).toBeNull()
  })

  it('keeps Instagram gated on Apify config', async () => {
    const svc = makeService()
    serviceMock.mockReturnValue(svc.client)

    const res = await POST(request({ sourceType: 'instagram', sourceRef: '@brand' }), { params })

    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({
      error: 'Ingestion is not configured (APIFY_TOKEN is unset).',
    })
    expect(svc.inserts).toHaveLength(0)
    expect(extractWebsiteBrandMock).not.toHaveBeenCalled()
  })
})

/**
 * ENG-477 — the lease must not make two unrelated reads fight.
 *
 * It was keyed `brand-kit-ingest:{kitId}`, one step wider than the invariant it guards: the
 * in-flight check and the insert inside it BOTH filter by `source_type`, so a website read and an
 * Instagram read have nothing to say to each other. Keyed together they contended anyway — the
 * loser took a 409 and, because the run row is inserted inside the lease, left no row for the board
 * to show or retry. Every client with both a website and an Instagram, which is most of them, hit a
 * permanently stuck screen 2.
 *
 * This asserts the SCOPE the route actually asks for, not a helper's output, because the defect was
 * in the call site rather than in `hashLockKey`.
 */
describe('the ingest lease is per source, not per kit', () => {
  it('gives a website read and an Instagram read different lease keys', async () => {
    process.env.APIFY_WEBHOOK_SECRET = 'secret'
    isApifyConfiguredMock.mockReturnValue(true)
    startIngestMock.mockResolvedValue({ externalRunId: 'ext-1', actorId: 'actor-1' })
    extractWebsiteBrandMock.mockResolvedValue({
      url: 'https://brand.example',
      colors: [],
      fonts: [],
      tokens: {},
      extracted_at: '2026-09-02T00:00:00.000Z',
    })

    serviceMock.mockReturnValue(makeService().client)
    await POST(request({ sourceType: 'website', sourceRef: 'https://brand.example' }), { params })

    serviceMock.mockReturnValue(makeService().client)
    await POST(request({ sourceType: 'instagram', sourceRef: '@brand' }), { params })

    expect(leaseKeys).toHaveLength(2)
    // Same kit, different source — they must never be able to block one another.
    expect(leaseKeys[0]).not.toBe(leaseKeys[1])
  })

  it('still gives two reads of the SAME source the same key, so a duplicate is refused', async () => {
    process.env.APIFY_WEBHOOK_SECRET = 'secret'
    isApifyConfiguredMock.mockReturnValue(true)
    startIngestMock.mockResolvedValue({ externalRunId: 'ext-1', actorId: 'actor-1' })

    serviceMock.mockReturnValue(makeService().client)
    await POST(request({ sourceType: 'instagram', sourceRef: '@brand' }), { params })

    serviceMock.mockReturnValue(makeService().client)
    await POST(request({ sourceType: 'instagram', sourceRef: '@brand' }), { params })

    expect(leaseKeys[0]).toBe(leaseKeys[1])
  })
})
