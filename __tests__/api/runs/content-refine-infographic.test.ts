/**
 * POST /api/runs/[id]/content/refine — infographic branch (#346).
 *
 * Pins the money-path contract the review demanded: refund on EVERY post-deduct failure
 * (moderation 422, version-flip failure, insert failure — with the previous version's
 * is_current restored so the run is never stranded without a current row), instruction
 * ACCUMULATION across refines (a paid-for earlier instruction must not silently revert),
 * and provenance-first storyboard resolution (render from the artifact that produced the
 * image, not whatever artifact is newest).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const generateInfographicImage = vi.fn()
vi.mock('@/lib/content/infographic-image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/content/infographic-image')>()
  return {
    ...actual,
    generateInfographicImage: (...args: unknown[]) => generateInfographicImage(...args),
  }
})

const createClient = vi.fn()
const createServiceClient = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => createClient(),
  createServiceClient: () => createServiceClient(),
}))

import { POST } from '@/app/api/runs/[id]/content/refine/route'
import { NextRequest } from 'next/server'

const RUN = {
  id: 'run-1',
  publisher_id: 'user-1',
  news_id: 'news-run',
  client_workspace_id: 'ws-1',
  lens_versions: { json_payload: null },
  format_specs: { id: 'f1', spec_name: 'Infographic', format: 'graphic', spec_details: {} },
}

interface MockState {
  currentContent: Record<string, unknown>
  artifactById: Record<string, unknown> | null
  latestArtifact: Record<string, unknown> | null
  flipError: { message: string } | null
  insertError: { message: string } | null
  updates: Array<{ table: string; values: Record<string, unknown>; filters: Record<string, unknown> }>
  inserted: Array<Record<string, unknown>>
  rpcCalls: Array<{ fn: string; args: Record<string, unknown> }>
}

function makeState(overrides: Partial<MockState> = {}): MockState {
  return {
    currentContent: {
      id: 'co-prev',
      version_number: 2,
      infographic_image: {
        artifact_id: 'art-prov',
        news_id: 'news-meta',
        style_guidance: 'use a dark navy background',
        prompt_used: 'old gemini prompt',
      },
      hero_image: null,
    },
    artifactById: { id: 'art-prov', content: { graphic_structure: { slides_or_sections: [{ headline: 'T' }], visual_hierarchy: {}, design_specs: {} } } },
    latestArtifact: { id: 'art-latest', content: { graphic_structure: { slides_or_sections: [{ headline: 'NEW' }], visual_hierarchy: {}, design_specs: {} } } },
    flipError: null,
    insertError: null,
    updates: [],
    inserted: [],
    rpcCalls: [],
    ...overrides,
  }
}

function supabaseFor(state: MockState) {
  return {
    auth: { getUser: () => Promise.resolve({ data: { user: { id: 'user-1' } } }) },
    from(table: string) {
      const filters: Record<string, unknown> = {}
      const b: Record<string, unknown> = {}
      const chain = () => b
      b.select = chain
      b.order = chain
      b.limit = chain
      b.eq = (k: string, v: unknown) => {
        filters[k] = v
        return b
      }
      b.single = () => {
        if (table === 'runs') return Promise.resolve({ data: RUN, error: null })
        if (table === 'content_outputs') return Promise.resolve({ data: state.currentContent, error: null })
        return Promise.resolve({ data: null, error: { message: 'not found' } })
      }
      b.maybeSingle = () => {
        if (table === 'artifacts') {
          if (filters.id) return Promise.resolve({ data: filters.id === 'art-prov' ? state.artifactById : null, error: null })
          return Promise.resolve({ data: state.latestArtifact, error: null })
        }
        if (table === 'news') return Promise.resolve({ data: { title: 'Real Title', summary: 'Real summary' }, error: null })
        return Promise.resolve({ data: null, error: null })
      }
      b.update = (values: Record<string, unknown>) => {
        const ub: Record<string, unknown> = {}
        const done = () => {
          state.updates.push({ table, values, filters: { ...filters } })
          const isFlip = table === 'content_outputs' && values.is_current === false
          return Promise.resolve({ error: isFlip ? state.flipError : null })
        }
        ub.eq = (k: string, v: unknown) => {
          filters[k] = v
          return ub
        }
        ub.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => done().then(res, rej)
        return ub
      }
      b.insert = (values: Record<string, unknown>) => {
        state.inserted.push(values)
        return Promise.resolve({ error: state.insertError })
      }
      return b
    },
  }
}

function serviceFor(state: MockState, opts: { leaseHeld?: boolean } = {}) {
  return {
    rpc: (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args })
      if (fn === 'try_acquire_api_lease') {
        return Promise.resolve({ data: !opts.leaseHeld, error: null })
      }
      return Promise.resolve({ data: true, error: null })
    },
  }
}

function req(instruction = 'add more contrast') {
  return new NextRequest('http://test/api/runs/run-1/content/refine', {
    method: 'POST',
    body: JSON.stringify({ instruction, aspect_ratio: '9:16' }),
  })
}
const params = { params: Promise.resolve({ id: 'run-1' }) }

beforeEach(() => {
  vi.clearAllMocks()
  generateInfographicImage.mockResolvedValue({
    ok: true,
    imageUrl: 'https://sb.example/run-1/v3.png',
    storagePath: 'run-1/v3.png',
    model: 'seedream-5-0-260128',
    refTier: 'uploaded',
    promptUsed: 'field prompt',
    mimeType: 'image/png',
  })
})

function refunds(state: MockState) {
  return state.rpcCalls.filter((c) => c.fn === 'refund_credits')
}

describe('refine route — infographic branch', () => {
  it('success: renders from the provenance artifact, accumulates instructions, refunds nothing', async () => {
    const state = makeState()
    createClient.mockReturnValue(supabaseFor(state))
    createServiceClient.mockReturnValue(serviceFor(state))

    const res = await POST(req('add more contrast'), params)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.note).toMatch(/storyboard/)
    // Provenance artifact, not the newest one.
    const call = generateInfographicImage.mock.calls[0][0]
    expect(call.graphicStructure.slides_or_sections[0].headline).toBe('T')
    // Prior instruction carried forward + new one appended.
    expect(call.styleGuidance).toBe('use a dark navy background\nadd more contrast')
    // The run's own news row was used.
    expect(call.newsTitle).toBe('Real Title')
    // Metadata persists the accumulated guidance for the NEXT refine.
    expect(state.inserted[0].infographic_image).toMatchObject({
      style_guidance: 'use a dark navy background\nadd more contrast',
      ref_tier: 'uploaded',
      model: 'seedream-5-0-260128',
    })
    expect(refunds(state)).toHaveLength(0)
  })

  it('R2-gate: a 5th refine does NOT drop the earliest paid instruction (char-budget cap, not count)', async () => {
    // Four prior instructions already accumulated; the 5th must keep ALL of them (well under the
    // char budget) — a count cap (slice -4) would silently revert the 1st paid change.
    const state = makeState()
    ;(state.currentContent.infographic_image as Record<string, unknown>).style_guidance =
      'one navy background\ntwo bigger title\nthree rust accent\nfour tighter spacing'
    createClient.mockReturnValue(supabaseFor(state))
    createServiceClient.mockReturnValue(serviceFor(state))

    await POST(req('five add a source line'), params)
    const call = generateInfographicImage.mock.calls[0][0]
    expect(call.styleGuidance).toBe(
      'one navy background\ntwo bigger title\nthree rust accent\nfour tighter spacing\nfive add a source line',
    )
    expect(call.styleGuidance).toContain('one navy background') // the earliest paid change survives
  })

  it('falls back to the latest storyboard when the provenance artifact is gone', async () => {
    const state = makeState({ artifactById: null })
    createClient.mockReturnValue(supabaseFor(state))
    createServiceClient.mockReturnValue(serviceFor(state))

    const res = await POST(req(), params)
    expect(res.status).toBe(200)
    expect(generateInfographicImage.mock.calls[0][0].graphicStructure.slides_or_sections[0].headline).toBe('NEW')
  })

  it('moderation: refunds and returns 422 with the actionable message', async () => {
    const state = makeState()
    createClient.mockReturnValue(supabaseFor(state))
    createServiceClient.mockReturnValue(serviceFor(state))
    generateInfographicImage.mockResolvedValue({ ok: false, kind: 'moderation', message: 'declined: rephrase' })

    const res = await POST(req(), params)
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('declined: rephrase')
    expect(refunds(state)).toHaveLength(1)
    expect(state.inserted).toHaveLength(0)
  })

  it('version-flip failure: refunds and 500s without inserting', async () => {
    const state = makeState({ flipError: { message: 'db down' } })
    createClient.mockReturnValue(supabaseFor(state))
    createServiceClient.mockReturnValue(serviceFor(state))

    const res = await POST(req(), params)
    expect(res.status).toBe(500)
    expect(refunds(state)).toHaveLength(1)
    expect(state.inserted).toHaveLength(0)
  })

  it('insert failure: restores the previous current row AND refunds', async () => {
    const state = makeState({ insertError: { message: 'constraint' } })
    createClient.mockReturnValue(supabaseFor(state))
    createServiceClient.mockReturnValue(serviceFor(state))

    const res = await POST(req(), params)
    expect(res.status).toBe(500)
    expect(refunds(state)).toHaveLength(1)
    // The restore targets the previous version row by id with is_current: true.
    const restore = state.updates.find(
      (u) => u.table === 'content_outputs' && u.values.is_current === true && u.filters.id === 'co-prev',
    )
    expect(restore).toBeTruthy()
  })

  it('lock held (concurrent refine/generation): 409 before any credits are spent', async () => {
    const state = makeState()
    createClient.mockReturnValue(supabaseFor(state))
    createServiceClient.mockReturnValue(serviceFor(state, { leaseHeld: true }))

    const res = await POST(req(), params)
    expect(res.status).toBe(409)
    expect(state.rpcCalls.filter((c) => c.fn === 'deduct_credits')).toHaveLength(0)
    expect(generateInfographicImage).not.toHaveBeenCalled()
  })

  it('renderer throw: the handler-wide catch refunds exactly once', async () => {
    const state = makeState()
    createClient.mockReturnValue(supabaseFor(state))
    createServiceClient.mockReturnValue(serviceFor(state))
    generateInfographicImage.mockRejectedValue(new Error('Seedream API error 500: boom'))

    const res = await POST(req(), params)
    expect(res.status).toBe(500)
    expect(refunds(state)).toHaveLength(1)
  })
})
