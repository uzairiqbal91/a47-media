import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string } | null,
  variant: {
    id: '11111111-1111-4111-8111-111111111111',
    contentOutputId: 'output-1', runId: 'run-1', clientWorkspaceId: 'workspace-1',
    method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: true,
    imageUrls: ['https://assets.example/slide.png'], qaSnapshot: null, renderMetadata: {},
    model: 'gpt-image-2', promptVersion: 'v4', createdAt: '2026-01-01', updatedAt: '2026-01-01',
  } as Record<string, unknown>,
  resolveWorkspaceActor: vi.fn(),
  specName: 'Carousel 5',
  updateMetadataIf: vi.fn(),
  patchMetadata: vi.fn(),
  start: vi.fn(),
}))

function query(result: () => unknown) {
  const builder: Record<string, unknown> = {}
  for (const method of ['select', 'eq']) builder[method] = vi.fn(() => builder)
  builder.single = vi.fn(async () => ({ data: result() }))
  return builder
}

vi.mock('workflow/api', () => ({ start: mocks.start }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user } }) } })),
  createServiceClient: vi.fn(async () => ({
    from: vi.fn((table: string) => query(() => table === 'content_outputs'
      ? { id: 'output-1', client_workspace_id: 'workspace-1', runs: { format_specs: { spec_name: mocks.specName } } }
      : mocks.variant)),
  })),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
  workspaceActorErrorResponse: vi.fn(() => Response.json({ error: 'Forbidden' }, { status: 403 })),
}))
vi.mock('@/lib/content/carousel-render-variants', () => ({
  mapCarouselRenderVariant: vi.fn((value) => value),
  updateCarouselRenderVariantMetadataIf: mocks.updateMetadataIf,
  patchCarouselRenderVariantMetadata: mocks.patchMetadata,
}))
vi.mock('@/workflows/prepare-carousel-editable-export', () => ({
  prepareCarouselEditableExportWorkflow: vi.fn(),
}))

import { GET, POST } from './route'

const params = Promise.resolve({
  id: 'output-1',
  variantId: '11111111-1111-4111-8111-111111111111',
})

describe('prepare Canva reconstruction route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.user = { id: 'user-1' }
    mocks.specName = 'Carousel 5'
    mocks.variant.renderMetadata = {}
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true })
    mocks.start.mockResolvedValue({ runId: 'workflow-1' })
    mocks.updateMetadataIf.mockImplementation(async ({ buildPatch }: { buildPatch: (value: unknown) => Record<string, unknown> }) => {
      const patch = buildPatch(mocks.variant)
      const claimed = { ...mocks.variant, renderMetadata: { ...(mocks.variant.renderMetadata as object), ...patch } }
      return { applied: true, variant: claimed }
    })
  })

  it('ENG-708 — refuses a Graphic: one painted picture has no slide copy to reconstruct', async () => {
    mocks.specName = 'Graphic'
    const response = await POST(new NextRequest('http://localhost/api/prepare'), { params })
    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringMatching(/Graphic has no editable Canva export/) })
    expect(mocks.start).not.toHaveBeenCalled()
    expect(mocks.updateMetadataIf).not.toHaveBeenCalled()
  })

  it('reports that preparation has not started', async () => {
    const response = await GET(new NextRequest('http://localhost/api/prepare'), { params })
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({ status: 'not_started', completedSlides: 0 })
  })

  it('atomically claims the variant and starts the durable workflow', async () => {
    const response = await POST(new NextRequest('http://localhost/api/prepare'), { params })
    expect(response.status).toBe(202)
    const body = await response.json()
    expect(body).toMatchObject({ status: 'queued', completedSlides: 0, expectedSlides: 1 })
    expect(mocks.updateMetadataIf).toHaveBeenCalledTimes(1)
    expect(mocks.start).toHaveBeenCalledWith(expect.any(Function), [{
      variantId: mocks.variant.id,
      requestToken: expect.any(String),
    }])
  })

  it('does not dispatch a duplicate active preparation', async () => {
    mocks.variant.renderMetadata = {
      editable_reconstruction: {
        version: 2, status: 'analysing', requestedAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z', completedSlides: 0, expectedSlides: 1, slides: [],
      },
    }
    const response = await POST(new NextRequest('http://localhost/api/prepare'), { params })
    expect(response.status).toBe(202)
    expect(mocks.updateMetadataIf).not.toHaveBeenCalled()
    expect(mocks.start).not.toHaveBeenCalled()
  })
})
