/**
 * Route-boundary tests for `POST /api/podcasts/generate` — the lens trust boundary (U12 · ENG-256).
 *
 * The defect this pins closed: the route read `lensVersionId` from the request body straight into
 * a service-client fetch — no ownership check, no resolver — so any authenticated caller could
 * point an episode at a superseded draft, or another tenant's lens version, and have its full
 * document rendered into the script. The request may now choose only WHICH of the caller's own
 * lenses speaks (`lensId`); the VERSION is resolved server-side through
 * `resolveApprovedLensVersion`, and each of its five outcomes is asserted separately here.
 *
 * Script generation/TTS (the fire-and-forget background half) is not under test; the AI call is
 * mocked to reject so the background settles harmlessly against the fake service client.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { ApprovedLensResolution } from '@/lib/lens/approved-lens'

const { resolveApprovedLensVersionMock } = vi.hoisted(() => ({
  resolveApprovedLensVersionMock: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/lens/approved-lens', () => ({
  resolveApprovedLensVersion: resolveApprovedLensVersionMock,
}))
vi.mock('@/lib/podcast/article-selector', () => ({
  fetchCandidateArticles: vi.fn(async () => ARTICLES),
  selectArticlesByTopic: vi.fn(async () => ARTICLES),
}))
vi.mock('@/lib/ai', () => ({
  callOpenRouter: vi.fn(async () => {
    throw new Error('script generation is not under test')
  }),
  parseAIResponse: vi.fn(() => null),
}))
vi.mock('@/lib/audio/synthesize-audio', () => ({ synthesizeAudio: vi.fn() }))
vi.mock('@/lib/content/slop/seam', () => ({ filterFieldsAtSeam: vi.fn() }))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { POST } from '@/app/api/podcasts/generate/route'

const USER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const LENS_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const ARTICLES = [
  { news_id: 'n1', title: 'One' },
  { news_id: 'n2', title: 'Two' },
  { news_id: 'n3', title: 'Three' },
] as never[]

interface Captured {
  inserts: Record<string, Array<Record<string, unknown>>>
  updates: Array<{ table: string; payload: Record<string, unknown> }>
  /** Filter calls per table, so the ownership conjuncts can be asserted one by one. */
  filters: Record<string, Array<[string, string, unknown]>>
}

/** Chainable, thenable fake for both the user-scoped and the service client. */
function makeClient(cfg: {
  ownedLens?: { id: string } | null
  /** Simulate a failed `lenses` ownership read (finding: a discarded error rendered as 404). */
  lensesReadFails?: boolean
  inProgress?: Array<{ id: string }>
}) {
  const captured: Captured = { inserts: {}, updates: [], filters: {} }

  function builder(table: string) {
    const b: Record<string, unknown> = {}
    let inserted = false
    const record = (method: string) => (col: string, val: unknown) => {
      ;(captured.filters[table] ??= []).push([method, col, val])
      return b
    }
    b.select = () => b
    b.eq = record('eq')
    b.is = record('is')
    b.in = record('in')
    b.lt = record('lt')
    b.order = () => b
    b.limit = () => b
    b.update = (payload: Record<string, unknown>) => {
      captured.updates.push({ table, payload })
      return b
    }
    b.insert = (payload: Record<string, unknown>) => {
      ;(captured.inserts[table] ??= []).push(payload)
      inserted = true
      return b
    }
    b.maybeSingle = async () => {
      if (table === 'lenses') {
        if (cfg.lensesReadFails) return { data: null, error: { message: 'boom' } }
        return { data: cfg.ownedLens ?? null, error: null }
      }
      return { data: null, error: null }
    }
    b.single = async () => {
      if (table === 'podcast_episodes' && inserted) return { data: { id: 'ep-1' }, error: null }
      return { data: null, error: null }
    }
    b.then = (resolve: (v: unknown) => void) =>
      resolve({ data: table === 'podcast_episodes' ? cfg.inProgress ?? [] : [], error: null })
    return b
  }

  const client = {
    auth: { getUser: async () => ({ data: { user: { id: USER_ID } } }) },
    from: (t: string) => builder(t),
  }
  return { client, captured }
}

function buildRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/podcasts/generate', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}

function buildRawRequest(rawBody: string): NextRequest {
  return new NextRequest('http://localhost/api/podcasts/generate', {
    method: 'POST',
    body: rawBody,
    headers: { 'content-type': 'application/json' },
  })
}

function setup(cfg: {
  ownedLens?: { id: string } | null
  lensesReadFails?: boolean
  resolution?: ApprovedLensResolution
}) {
  const user = makeClient({ ownedLens: cfg.ownedLens ?? null, lensesReadFails: cfg.lensesReadFails })
  const service = makeClient({ ownedLens: null })
  vi.mocked(createClient).mockResolvedValue(user.client as never)
  vi.mocked(createServiceClient).mockResolvedValue(service.client as never)
  resolveApprovedLensVersionMock.mockReset()
  resolveApprovedLensVersionMock.mockResolvedValue(
    cfg.resolution ?? { outcome: 'none', version: null },
  )
  return { user, service }
}

/** The stuck-episode fail-out issued against the SERVICE client (the >15-min cleanup). */
const stuckCleanup = (service: ReturnType<typeof makeClient>) =>
  service.captured.updates.find(
    (u) => u.table === 'podcast_episodes' && u.payload.status === 'failed',
  )

beforeEach(() => vi.clearAllMocks())

describe('POST /api/podcasts/generate — the request can never choose the voice', () => {
  it('400s a body that is not a JSON object — one fixture per shape, never a raw TypeError 500', async () => {
    // `request.json()` happily returns primitives for valid JSON, and the old `'lensVersionId' in
    // body` probe THREW on them — a pre-auth 500 carrying the engine's message. Each shape
    // exercises exactly one arm of the validation: parse failure, null, primitive, array.
    setup({})

    const malformed = await POST(buildRawRequest('{not json'))
    expect(malformed.status).toBe(400)
    expect((await malformed.json()).error).toMatch(/valid JSON/i)

    const nullBody = await POST(buildRawRequest('null'))
    expect(nullBody.status).toBe(400)
    expect((await nullBody.json()).error).toMatch(/JSON object/i)

    const primitive = await POST(buildRawRequest('"just a string"'))
    expect(primitive.status).toBe(400)
    expect((await primitive.json()).error).toMatch(/JSON object/i)

    const arr = await POST(buildRawRequest('[1, 2]'))
    expect(arr.status).toBe(400)
    expect((await arr.json()).error).toMatch(/JSON object/i)
  })

  it('refuses a request carrying lensVersionId outright (never silently ignored)', async () => {
    const { user } = setup({})
    const res = await POST(buildRequest({ topic: 'ai', lensVersionId: 'lv-foreign' }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toMatch(/lensVersionId/)
    // Nothing downstream ran: no resolution, no episode row.
    expect(resolveApprovedLensVersionMock).not.toHaveBeenCalled()
    expect(user.captured.inserts.podcast_episodes).toBeUndefined()
  })

  it('lensId: null means neutral tone — the old contract, identical to an absent field', async () => {
    const { user } = setup({})
    const res = await POST(buildRequest({ topic: 'ai', lensId: null }))
    expect(res.status).toBe(200)
    expect(user.captured.inserts.podcast_episodes?.[0]?.lens_version_id).toBeNull()
    expect(resolveApprovedLensVersionMock).not.toHaveBeenCalled()
  })

  it('still 400s a wrong-typed non-null lensId', async () => {
    const { user } = setup({})
    const res = await POST(buildRequest({ topic: 'ai', lensId: 42 }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/lensId/)
    expect(user.captured.inserts.podcast_episodes).toBeUndefined()
  })

  it('404s a lensId the caller does not own, before any version resolution', async () => {
    const { user } = setup({ ownedLens: null })
    const res = await POST(buildRequest({ topic: 'ai', lensId: LENS_ID }))
    expect(res.status).toBe(404)
    expect(resolveApprovedLensVersionMock).not.toHaveBeenCalled()
    expect(user.captured.inserts.podcast_episodes).toBeUndefined()
  })

  it('500s a FAILED ownership read — a transient error is not "you do not own this lens"', async () => {
    const { user } = setup({ lensesReadFails: true })
    const res = await POST(buildRequest({ topic: 'ai', lensId: LENS_ID }))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toMatch(/retry/i)
    // The generic message, never the raw engine/library error.
    expect(body.error).not.toMatch(/boom/)
    expect(resolveApprovedLensVersionMock).not.toHaveBeenCalled()
    expect(user.captured.inserts.podcast_episodes).toBeUndefined()
  })

  it('scopes the ownership read by id AND publisher AND non-archived — one filter per conjunct', async () => {
    // The fake cannot evaluate the predicate, so each conjunct is pinned structurally: dropping
    // `publisher_id` reopens the cross-tenant read; dropping `archived_at` serves a deleted voice.
    const { user } = setup({ ownedLens: { id: LENS_ID }, resolution: { outcome: 'none', version: null } })
    await POST(buildRequest({ topic: 'ai', lensId: LENS_ID }))
    const lensFilters = user.captured.filters.lenses ?? []
    expect(lensFilters).toContainEqual(['eq', 'id', LENS_ID])
    expect(lensFilters).toContainEqual(['eq', 'publisher_id', USER_ID])
    expect(lensFilters).toContainEqual(['is', 'archived_at', null])
  })

  it('422s an owned master lens that is awaiting promotion — never serves the draft, never goes silently neutral', async () => {
    const { user, service } = setup({
      ownedLens: { id: LENS_ID },
      resolution: { outcome: 'awaiting_promotion', version: null },
    })
    const res = await POST(buildRequest({ topic: 'ai', lensId: LENS_ID }))
    expect(res.status).toBe(422)
    expect((await res.json()).error).toMatch(/awaiting promotion/i)
    expect(user.captured.inserts.podcast_episodes).toBeUndefined()
    // The >15-min stuck-episode fail-out needs nothing but auth, so a lens refusal must not skip
    // it — main ran it for every authenticated request and that behavior is restored.
    expect(stuckCleanup(service)).toBeTruthy()
  })

  it('422s a lens with no versions at all', async () => {
    const { user } = setup({
      ownedLens: { id: LENS_ID },
      resolution: { outcome: 'none', version: null },
    })
    const res = await POST(buildRequest({ topic: 'ai', lensId: LENS_ID }))
    expect(res.status).toBe(422)
    expect((await res.json()).error).toMatch(/no versions/i)
    expect(user.captured.inserts.podcast_episodes).toBeUndefined()
  })

  it('500s a resolver ERROR — a failed read is retryable, not "no lens"', async () => {
    const { user } = setup({
      ownedLens: { id: LENS_ID },
      resolution: { outcome: 'error', version: null },
    })
    const res = await POST(buildRequest({ topic: 'ai', lensId: LENS_ID }))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toMatch(/retry/i)
    expect(user.captured.inserts.podcast_episodes).toBeUndefined()
  })

  it('persists the RESOLVED definitive version id — provenance the request never supplied', async () => {
    const { user, service } = setup({
      ownedLens: { id: LENS_ID },
      resolution: {
        outcome: 'definitive',
        version: { id: 'lv-approved', version_number: 2, is_definitive: true, lens_type: 'master', json_payload: {} },
      },
    })
    const res = await POST(buildRequest({ topic: 'ai', lensId: LENS_ID }))
    expect(res.status).toBe(200)
    expect((await res.json()).episodeId).toBe('ep-1')
    expect(user.captured.inserts.podcast_episodes?.[0]).toMatchObject({
      publisher_id: USER_ID,
      lens_version_id: 'lv-approved',
    })
    // Resolved through the spine, against the OWNED lens id, on the service client.
    expect(resolveApprovedLensVersionMock).toHaveBeenCalledWith(service.client, LENS_ID)
  })

  it('newest_current pins too — the personal-workspace arm (sample/qa lenses with no definitive row)', async () => {
    const { user } = setup({
      ownedLens: { id: LENS_ID },
      resolution: {
        outcome: 'newest_current',
        version: { id: 'lv-current', version_number: 3, is_definitive: false, lens_type: 'sample', json_payload: {} },
      },
    })
    const res = await POST(buildRequest({ topic: 'ai', lensId: LENS_ID }))
    expect(res.status).toBe(200)
    expect(user.captured.inserts.podcast_episodes?.[0]?.lens_version_id).toBe('lv-current')
  })

  it('no lensId at all generates voiceless: null provenance, resolver never called', async () => {
    const { user } = setup({})
    const res = await POST(buildRequest({ topic: 'ai' }))
    expect(res.status).toBe(200)
    expect(user.captured.inserts.podcast_episodes?.[0]?.lens_version_id).toBeNull()
    expect(resolveApprovedLensVersionMock).not.toHaveBeenCalled()
  })
})
