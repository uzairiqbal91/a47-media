import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createServiceClient } from '@/lib/supabase/server'
import { GET } from '@/app/api/v1/content/[id]/render/route'
import {
  VALID_TOKEN,
  SAME_LENGTH_WRONG_TOKEN,
  WORKSPACE_ID,
  bearerHeaders,
  makeChain,
  makeRequest,
  type Resolved,
} from '../../test-helpers'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

const CONTENT_ID = '44444444-4444-4444-8444-444444444444'
const VARIANT_ID = '55555555-5555-4555-8555-555555555555'
const RUN_ID = '66666666-6666-4666-8666-666666666666'

function setTables(tables: Record<string, Resolved>) {
  const chains = Object.fromEntries(
    Object.entries(tables).map(([table, resolved]) => [table, makeChain(resolved)]),
  )
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from: vi.fn((table: string) => {
      const chain = chains[table]
      if (!chain) throw new Error(`unexpected table ${table}`)
      return chain
    }),
  }) as never)
  return chains
}

function outputRow(specName: string, format: string, extras: Record<string, unknown> = {}) {
  return {
    id: CONTENT_ID,
    created_at: '2026-09-23T05:00:00.000Z',
    generated_image_urls: [],
    carousel_structure: { total_slides: specName === 'Graphic' ? 1 : 7 },
    runs: {
      status: 'completed',
      format_specs: { spec_name: specName, format },
    },
    ...extras,
  }
}

function variantRow(status: string, imageUrls: string[] = []) {
  return {
    id: VARIANT_ID,
    content_output_id: CONTENT_ID,
    run_id: RUN_ID,
    client_workspace_id: WORKSPACE_ID,
    method: 'ai_reference',
    status,
    attempt_number: 1,
    is_selected: imageUrls.length > 0,
    image_urls: imageUrls,
    qa_snapshot: null,
    render_metadata: {},
    model: null,
    prompt_version: null,
    created_at: '2026-09-23T05:01:00.000Z',
    updated_at: '2026-09-23T05:02:00.000Z',
  }
}

const PARAMS = (id: string) => ({ params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.clearAllMocks()
  process.env.MASTER_LENS_EXPORT_TOKEN = VALID_TOKEN
})

afterEach(() => {
  delete process.env.MASTER_LENS_EXPORT_TOKEN
})

describe('GET /api/v1/content/:id/render', () => {
  it('returns 401 when Bearer is missing, even with a cookie session', async () => {
    const res = await GET(
      makeRequest({ Cookie: 'sb-access-token=session' }),
      PARAMS(CONTENT_ID),
    )
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('returns 401 for a wrong token of the same length', async () => {
    const res = await GET(
      makeRequest(bearerHeaders(SAME_LENGTH_WRONG_TOKEN)),
      PARAMS(CONTENT_ID),
    )
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
  })

  it('returns 404 for an unknown id', async () => {
    setTables({ content_outputs: { data: null, error: null } })
    const res = await GET(makeRequest(bearerHeaders()), PARAMS(CONTENT_ID))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
  })

  it('returns 404 for a malformed id without reading the database', async () => {
    const res = await GET(makeRequest(bearerHeaders()), PARAMS('not-a-uuid'))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('returns 404 for a current row that is not a carousel or Graphic', async () => {
    setTables({
      content_outputs: { data: outputRow('Article', 'text'), error: null },
    })
    const res = await GET(makeRequest(bearerHeaders()), PARAMS(CONTENT_ID))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
  })

  it('returns 404 for a visual spec that is neither a carousel nor Graphic', async () => {
    setTables({
      content_outputs: { data: outputRow('Infographic', 'graphic'), error: null },
    })
    const res = await GET(makeRequest(bearerHeaders()), PARAMS(CONTENT_ID))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
  })

  it('classifies a Carousel 7 stored under the graphic family as a carousel', async () => {
    const slides = Array.from({ length: 7 }, (_, i) => `https://cdn.example/slide-${i + 1}.png`)
    setTables({
      content_outputs: {
        data: outputRow('Carousel 7', 'graphic', { generated_image_urls: slides }),
        error: null,
      },
      content_render_variants: { data: [variantRow('pass', slides)], error: null },
    })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS(CONTENT_ID))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      id: CONTENT_ID,
      kind: 'carousel',
      spec_name: 'Carousel 7',
      status: 'ready',
      rendered_slides: 7,
      expected_slides: 7,
    })
  })

  it('maps a rendering carousel variant to running', async () => {
    setTables({
      content_outputs: {
        data: outputRow('Carousel 7', 'graphic', {
          runs: { status: 'rendering', format_specs: { spec_name: 'Carousel 7', format: 'graphic' } },
        }),
        error: null,
      },
      content_render_variants: { data: [variantRow('rendering')], error: null },
    })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS(CONTENT_ID))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      id: CONTENT_ID,
      kind: 'carousel',
      spec_name: 'Carousel 7',
      status: 'running',
      rendered_slides: 0,
      expected_slides: 7,
      variants: [
        {
          id: VARIANT_ID,
          status: 'running',
          is_selected: false,
          image_count: 0,
          attempt_number: 1,
          updated_at: '2026-09-23T05:02:00.000Z',
        },
      ],
      slide_regen: { status: 'running', variant_id: VARIANT_ID },
    })
  })

  it('maps a finished Graphic to ready and names it Graphic', async () => {
    const image = 'https://cdn.example/graphic.png'
    setTables({
      content_outputs: {
        data: outputRow('Graphic', 'graphic', { generated_image_urls: [image] }),
        error: null,
      },
      content_render_variants: { data: [variantRow('pass', [image])], error: null },
    })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS(CONTENT_ID))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      id: CONTENT_ID,
      kind: 'graphic',
      spec_name: 'Graphic',
      status: 'ready',
      rendered_slides: 1,
      expected_slides: 1,
      slide_regen: { status: 'ready', variant_id: VARIANT_ID },
    })
  })

  it('maps a graphics run still waiting for a picture to queued', async () => {
    setTables({
      content_outputs: {
        data: outputRow('Graphic', 'graphic', {
          carousel_structure: { total_slides: 1 },
          runs: {
            status: 'awaiting_image',
            format_specs: { spec_name: 'Graphic', format: 'graphic' },
          },
        }),
        error: null,
      },
      content_render_variants: { data: [], error: null },
    })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS(CONTENT_ID))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      kind: 'graphic',
      spec_name: 'Graphic',
      status: 'queued',
      slide_regen: { status: 'queued', variant_id: null },
    })
  })
})
