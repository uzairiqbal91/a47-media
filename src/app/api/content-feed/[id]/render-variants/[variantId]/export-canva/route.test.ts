import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string } | null,
  output: { id: 'output-1', run_id: 'run-1', client_workspace_id: 'workspace-1' } as Record<string, unknown> | null,
  variant: {} as Record<string, unknown> | null,
  classification: 'layered' as 'layered' | 'partial' | 'unavailable',
  resolveWorkspaceActor: vi.fn(),
  loadHtmlCarouselContext: vi.fn(),
  buildEditableCarouselDocument: vi.fn(),
  exportEditableCarouselPptx: vi.fn(),
}))

function query(result: () => unknown) {
  const builder: Record<string, unknown> = {}
  for (const method of ['select', 'eq']) builder[method] = vi.fn(() => builder)
  builder.single = vi.fn(async () => ({ data: result() }))
  return builder
}

const service = {
  from: vi.fn((table: string) => query(() => table === 'content_outputs' ? mocks.output : mocks.variant)),
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user } }) } })),
  createServiceClient: vi.fn(async () => service),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
  workspaceActorErrorResponse: vi.fn(() => Response.json({ error: 'Forbidden' }, { status: 403 })),
}))
vi.mock('@/lib/content/render-html-carousel', () => ({ loadHtmlCarouselContext: mocks.loadHtmlCarouselContext }))
vi.mock('@/lib/content/build-editable-carousel-document', () => ({ buildEditableCarouselDocument: mocks.buildEditableCarouselDocument }))
vi.mock('@/lib/content/export-editable-carousel-pptx', () => ({
  createSafeCarouselAssetResolver: vi.fn(() => vi.fn()),
  exportEditableCarouselPptx: mocks.exportEditableCarouselPptx,
  validateEditableCarouselAssets: vi.fn(async () => undefined),
}))

import { GET, POST } from './route'

const params = Promise.resolve({ id: 'output-1', variantId: 'variant-1' })

describe('Canva carousel export route', () => {
  beforeEach(() => {
    mocks.user = { id: 'user-1' }
    mocks.output = { id: 'output-1', run_id: 'run-1', client_workspace_id: 'workspace-1' }
    mocks.variant = {
      id: 'variant-1', content_output_id: 'output-1', run_id: 'run-1', client_workspace_id: 'workspace-1',
      method: 'ai_reference', status: 'needs_review', attempt_number: 1, is_selected: true,
      image_urls: ['https://assets.example/slide.png'], qa_snapshot: {}, render_metadata: {},
      model: 'seedream-pro', prompt_version: 'v3', created_at: '2026-01-01', updated_at: '2026-01-01',
    }
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true })
    mocks.loadHtmlCarouselContext.mockResolvedValue({ input: { contentOutputId: 'output-1' }, articleTitle: 'Anthony Loke update' })
    mocks.buildEditableCarouselDocument.mockImplementation(() => ({
      documentVersion: 1, classification: mocks.classification, reasonCodes: mocks.classification === 'layered' ? [] : ['clean_source_photo_missing'], warnings: [], slides: [{}],
    }))
    mocks.exportEditableCarouselPptx.mockResolvedValue(Buffer.from('pptx'))
    mocks.classification = 'layered'
    vi.clearAllMocks()
  })

  it('rejects anonymous requests', async () => {
    mocks.user = null
    const response = await POST(new NextRequest('http://localhost/api/export'), { params })
    expect(response.status).toBe(401)
  })

  it('requires acknowledgement before a partial export', async () => {
    mocks.classification = 'partial'
    const response = await POST(new NextRequest('http://localhost/api/export'), { params })
    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toMatchObject({ classification: 'partial' })
    expect(mocks.exportEditableCarouselPptx).not.toHaveBeenCalled()
  })

  it('preflights editability before showing the download action', async () => {
    mocks.classification = 'partial'
    const response = await GET(new NextRequest('http://localhost/api/export'), { params })
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({ classification: 'partial' })
  })

  it('returns a scoped PPTX attachment for a layered selected variant', async () => {
    const response = await POST(new NextRequest('http://localhost/api/export'), { params })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('presentationml.presentation')
    expect(response.headers.get('content-disposition')).toContain('anthony-loke-update-canva-editable.pptx')
    expect(response.headers.get('x-a47-canva-editability')).toBe('layered')
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe('pptx')
  })
})
