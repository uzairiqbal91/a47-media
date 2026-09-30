import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { POST as postRender } from '@/app/api/v1/content/[id]/render/route'
import { POST as postSlide } from '@/app/api/v1/content/[id]/render/slides/route'
import { renderCarouselVariantsForRun } from '@/lib/content/render-carousel-variants'
import { renderHtmlCarouselForRun } from '@/lib/content/render-html-carousel'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import {
  ACTOR_ID,
  SAME_LENGTH_WRONG_TOKEN,
  VALID_TOKEN,
  WORKSPACE_ID,
  bearerHeaders,
  makeChain,
  type Resolved,
} from '../../test-helpers'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(),
}))

vi.mock('@/lib/content/render-carousel-variants', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/content/render-carousel-variants')>()
  return {
    ...actual,
    renderCarouselVariantsForRun: vi.fn(),
  }
})

vi.mock('@/lib/content/render-html-carousel', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/content/render-html-carousel')>()
  return {
    ...actual,
    renderHtmlCarouselForRun: vi.fn(),
  }
})

const CONTENT_ID = '44444444-4444-4444-8444-444444444444'
const RUN_ID = '66666666-6666-4666-8666-666666666666'
const VARIANT_ID = '77777777-7777-4777-8777-777777777777'

const PARAMS = (id: string) => ({ params: Promise.resolve({ id }) })

function actorHeaders(extra: Record<string, string> = {}) {
  return { ...bearerHeaders(), 'x-actor-id': ACTOR_ID, ...extra }
}

function call(
  handler: (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => Promise<Response>,
  url: string,
  headers: Record<string, string>,
  body?: unknown,
  id = CONTENT_ID,
) {
  return handler(
    new NextRequest(url, {
      method: 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    PARAMS(id),
  )
}

function setTables(tables: Record<string, Resolved>) {
  const chains = Object.fromEntries(
    Object.entries(tables).map(([table, resolved]) => [table, makeChain(resolved)]),
  )
  const from = vi.fn((table: string) => {
    if (table === 'credits' || table.startsWith('ai_')) {
      throw new Error(`${table} must not be touched`)
    }
    const chain = chains[table]
    if (!chain) throw new Error(`unexpected table ${table}`)
    return chain
  })
  vi.mocked(createServiceClient).mockImplementation(async () => ({ from }) as never)
  return { from, chains }
}

function outputRow(specName: string, extras: Record<string, unknown> = {}) {
  return {
    id: CONTENT_ID,
    run_id: RUN_ID,
    client_workspace_id: WORKSPACE_ID,
    created_at: '2026-09-23T05:00:00.000Z',
    generated_image_urls: [],
    carousel_structure: { total_slides: specName === 'Graphic' ? 1 : 7 },
    runs: {
      status: 'completed',
      metadata: null,
      format_specs: { spec_name: specName, format: 'graphic' },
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

function painted(specName: string, imageUrls: string[]) {
  return setTables({
    content_outputs: {
      data: outputRow(specName, { generated_image_urls: imageUrls }),
      error: null,
    },
    content_render_variants: { data: [variantRow('pass', imageUrls)], error: null },
  })
}

function authorizeOwner() {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspaceId: WORKSPACE_ID,
    actorUserId: ACTOR_ID,
    via: 'owner',
  } as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.MASTER_LENS_EXPORT_TOKEN = VALID_TOKEN
  authorizeOwner()
  vi.mocked(renderCarouselVariantsForRun).mockResolvedValue({
    ok: true,
    method: 'ai_reference',
    rendered: 1,
    total: 1,
    imageUrls: ['https://cdn.example/graphic.png'],
    variants: [],
  })
  vi.mocked(renderHtmlCarouselForRun).mockResolvedValue({
    ok: true,
    rendered: 7,
    total: 7,
    imageUrls: Array.from({ length: 7 }, (_, i) => `https://cdn.example/slide-${i + 1}.png`),
  })
})

afterEach(() => {
  delete process.env.MASTER_LENS_EXPORT_TOKEN
})

describe('POST /api/v1/content/:id/render', () => {
  it('returns 401 for a cookie session with no bearer token', async () => {
    const res = await call(
      postRender,
      'http://localhost/api/v1/content/x/render',
      { Cookie: 'sb-access-token=session' },
      {},
    )
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(createServiceClient).not.toHaveBeenCalled()
    expect(renderCarouselVariantsForRun).not.toHaveBeenCalled()
  })

  it('returns 401 for a wrong token of the same length', async () => {
    const res = await call(
      postRender,
      'http://localhost/api/v1/content/x/render',
      { ...bearerHeaders(SAME_LENGTH_WRONG_TOKEN), 'x-actor-id': ACTOR_ID },
      {},
    )
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(renderCarouselVariantsForRun).not.toHaveBeenCalled()
  })

  it('returns 403 when the actor header is missing', async () => {
    const res = await call(
      postRender,
      'http://localhost/api/v1/content/x/render',
      bearerHeaders(),
      {},
    )
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Forbidden' })
    expect(createServiceClient).not.toHaveBeenCalled()
    expect(renderCarouselVariantsForRun).not.toHaveBeenCalled()
  })

  it('returns 404 for a malformed id without reading the database', async () => {
    const res = await call(
      postRender,
      'http://localhost/api/v1/content/x/render',
      actorHeaders(),
      {},
      'not-a-uuid',
    )
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('returns 404 for an unknown id and does not paint', async () => {
    setTables({ content_outputs: { data: null, error: null } })
    const res = await call(postRender, 'http://localhost/api/v1/content/x/render', actorHeaders(), {})
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
    expect(renderCarouselVariantsForRun).not.toHaveBeenCalled()
  })

  it('returns 404 for Infographic and does not paint', async () => {
    setTables({ content_outputs: { data: outputRow('Infographic'), error: null } })
    const res = await call(postRender, 'http://localhost/api/v1/content/x/render', actorHeaders(), {})
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
    expect(renderCarouselVariantsForRun).not.toHaveBeenCalled()
  })

  it('returns 403 when the actor cannot use the workspace', async () => {
    setTables({ content_outputs: { data: outputRow('Carousel 7'), error: null } })
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' })
    const res = await call(postRender, 'http://localhost/api/v1/content/x/render', actorHeaders(), {})
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Forbidden' })
    expect(resolveWorkspaceActor).toHaveBeenCalledWith(WORKSPACE_ID, ACTOR_ID, expect.anything())
    expect(renderCarouselVariantsForRun).not.toHaveBeenCalled()
  })

  it('returns 400 for an unknown field and does not paint', async () => {
    setTables({ content_outputs: { data: outputRow('Carousel 7'), error: null } })
    const res = await call(
      postRender,
      'http://localhost/api/v1/content/x/render',
      actorHeaders(),
      { prepareCanva: true },
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_request' })
    expect(renderCarouselVariantsForRun).not.toHaveBeenCalled()
  })

  it('does not start a Higgsfield model', async () => {
    setTables({ content_outputs: { data: outputRow('Graphic'), error: null } })
    const res = await call(
      postRender,
      'http://localhost/api/v1/content/x/render',
      actorHeaders(),
      { imageModel: 'higgsfield-generate' },
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_request' })
    expect(renderCarouselVariantsForRun).not.toHaveBeenCalled()
    expect(renderHtmlCarouselForRun).not.toHaveBeenCalled()
  })

  it('paints a carousel with the requested method', async () => {
    const slides = Array.from({ length: 7 }, (_, i) => `https://cdn.example/slide-${i + 1}.png`)
    painted('Carousel 7', slides)
    vi.mocked(renderCarouselVariantsForRun).mockResolvedValue({
      ok: true,
      method: 'html_css',
      rendered: 7,
      total: 7,
      imageUrls: slides,
      variants: [],
    })

    const res = await call(
      postRender,
      'http://localhost/api/v1/content/x/render',
      actorHeaders({ Cookie: 'sb-access-token=session' }),
      { method: 'html_css', imageModel: 'seedream', referenceMode: 'structured' },
    )

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      id: CONTENT_ID,
      kind: 'carousel',
      spec_name: 'Carousel 7',
      status: 'ready',
      rendered_slides: 7,
      expected_slides: 7,
    })
    expect(renderCarouselVariantsForRun).toHaveBeenCalledWith(expect.objectContaining({
      runId: RUN_ID,
      expectedWorkspaceId: WORKSPACE_ID,
      actorUserId: ACTOR_ID,
      method: 'html_css',
      imageModel: 'seedream',
      referenceMode: 'structured',
      typographyMode: 'adapt_brand_to_reference',
      // ENG-917 — set by the route (a machine start has no operator to ask), never by the body.
      unattended: true,
    }))
    expect(renderHtmlCarouselForRun).not.toHaveBeenCalled()
  })

  it('paints a Graphic as one slide and ignores carousel HTML and typography picks', async () => {
    const image = 'https://cdn.example/graphic.png'
    painted('Graphic', [image])

    const res = await call(
      postRender,
      'http://localhost/api/v1/content/x/render',
      actorHeaders(),
      { method: 'html_css', typographyMode: 'force_brand', imageModel: 'seedream' },
    )

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      id: CONTENT_ID,
      kind: 'graphic',
      spec_name: 'Graphic',
      status: 'ready',
      rendered_slides: 1,
      expected_slides: 1,
    })
    const [params] = vi.mocked(renderCarouselVariantsForRun).mock.calls[0]
    expect(params.method).toBeUndefined()
    expect(params.typographyMode).toBeUndefined()
    expect(params.imageModel).toBe('seedream')
    expect(params.actorUserId).toBe(ACTOR_ID)
    expect(renderHtmlCarouselForRun).not.toHaveBeenCalled()
  })

  it('returns 202 while the carousel paint is still running', async () => {
    setTables({
      content_outputs: {
        data: outputRow('Carousel 7', {
          runs: {
            status: 'rendering',
            metadata: null,
            format_specs: { spec_name: 'Carousel 7', format: 'graphic' },
          },
        }),
        error: null,
      },
      content_render_variants: { data: [variantRow('rendering')], error: null },
    })
    vi.mocked(renderCarouselVariantsForRun).mockResolvedValue({
      ok: true,
      method: 'ai_reference',
      rendered: 0,
      total: 7,
      imageUrls: [],
      variants: [],
    })

    const res = await call(postRender, 'http://localhost/api/v1/content/x/render', actorHeaders(), {})
    expect(res.status).toBe(202)
    expect(await res.json()).toMatchObject({ kind: 'carousel', status: 'running', expected_slides: 7 })
  })

  it('returns render_failed when the painter declines', async () => {
    setTables({ content_outputs: { data: outputRow('Graphic'), error: null } })
    vi.mocked(renderCarouselVariantsForRun).mockResolvedValue({
      ok: false,
      method: 'ai_reference',
      rendered: 0,
      total: 1,
      imageUrls: [],
      variants: [],
      error: 'The image model declined to paint this graphic.',
    })

    const res = await call(postRender, 'http://localhost/api/v1/content/x/render', actorHeaders(), {})
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'render_failed' })
  })

  it('returns server_error when the painter throws', async () => {
    setTables({ content_outputs: { data: outputRow('Carousel 7'), error: null } })
    vi.mocked(renderCarouselVariantsForRun).mockRejectedValue(new Error('provider exploded'))

    const res = await call(postRender, 'http://localhost/api/v1/content/x/render', actorHeaders(), {})
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'server_error' })
  })
})

describe('POST /api/v1/content/:id/render/slides', () => {
  it('returns 401 for a cookie-only call', async () => {
    const res = await call(
      postSlide,
      'http://localhost/api/v1/content/x/render/slides',
      { Cookie: 'sb-access-token=session' },
      { slideIndex: 0 },
    )
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(renderHtmlCarouselForRun).not.toHaveBeenCalled()
  })

  it('rebuilds one carousel slide', async () => {
    const slides = Array.from({ length: 7 }, (_, i) => `https://cdn.example/slide-${i + 1}.png`)
    painted('Carousel 7', slides)

    const res = await call(
      postSlide,
      'http://localhost/api/v1/content/x/render/slides',
      actorHeaders(),
      { slideIndex: 2 },
    )

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      kind: 'carousel',
      status: 'ready',
      slide_regen: { status: 'ready', variant_id: VARIANT_ID },
    })
    // ENG-890 review round 3, finding 9 — the retry hands the render its deadline.
    // ENG-917 — and a machine start is unattended: artwork for "no illustrations" slides with no photo.
    expect(renderHtmlCarouselForRun).toHaveBeenCalledWith(RUN_ID, expect.anything(), WORKSPACE_ID, { deadlineAt: expect.any(Number), unattended: true })
    expect(renderCarouselVariantsForRun).not.toHaveBeenCalled()
  })

  it('refuses Graphic slide regen and does not use the HTML painter', async () => {
    painted('Graphic', ['https://cdn.example/graphic.png'])
    const res = await call(
      postSlide,
      'http://localhost/api/v1/content/x/render/slides',
      actorHeaders(),
      { slideIndex: 0 },
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_request' })
    expect(renderHtmlCarouselForRun).not.toHaveBeenCalled()
    expect(renderCarouselVariantsForRun).not.toHaveBeenCalled()
  })

  it('returns 400 when the slide index is outside the painted deck', async () => {
    painted('Carousel 7', ['https://cdn.example/only.png'])
    vi.mocked(renderHtmlCarouselForRun).mockResolvedValue({
      ok: true,
      rendered: 1,
      total: 1,
      imageUrls: ['https://cdn.example/only.png'],
    })

    const res = await call(
      postSlide,
      'http://localhost/api/v1/content/x/render/slides',
      actorHeaders(),
      { slideIndex: 3 },
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_request' })
  })

  it('rejects feedback and other slide-edit fields', async () => {
    painted('Carousel 7', ['https://cdn.example/slide.png'])
    const res = await call(
      postSlide,
      'http://localhost/api/v1/content/x/render/slides',
      actorHeaders(),
      { slideIndex: 0, feedback: 'make the headline shorter' },
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_request' })
    expect(renderHtmlCarouselForRun).not.toHaveBeenCalled()
  })
})
