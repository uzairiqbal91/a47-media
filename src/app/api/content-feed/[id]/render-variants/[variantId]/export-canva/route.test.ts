import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string } | null,
  output: { id: 'output-1', run_id: 'run-1', client_workspace_id: 'workspace-1' } as Record<string, unknown> | null,
  variant: {} as Record<string, unknown> | null,
  classification: 'layered' as 'layered' | 'partial' | 'unavailable',
  resolveWorkspaceActor: vi.fn(),
  forbidIfExternal: vi.fn(async () => null as Response | null),
  loadHtmlCarouselContext: vi.fn(),
  buildEditableCarouselDocument: vi.fn(),
  validateEditableCarouselAssets: vi.fn(),
  exportEditableCarouselPptx: vi.fn(),
  storeCanvaPptxExport: vi.fn(),
  assetResolver: vi.fn(async () => 'data:image/png;base64,ok'),
  CanvaExportTooLargeError: class CanvaExportTooLargeError extends Error {
    constructor(public readonly sizeBytes: number) {
      super('Canva export is too large to store')
      this.name = 'CanvaExportTooLargeError'
    }
  },
  CanvaExportStorageError: class CanvaExportStorageError extends Error {
    constructor(message: string, public readonly category: 'upload_failed' | 'sign_failed') {
      super(message)
      this.name = 'CanvaExportStorageError'
    }
  },
  CarouselAssetResolutionError: class CarouselAssetResolutionError extends Error {
    constructor(
      public readonly code: string,
      message: string,
      public readonly retryable = false,
      options?: { cause?: unknown },
    ) {
      super(message, options)
      this.name = 'CarouselAssetResolutionError'
    }
  },
  CarouselAssetValidationError: class CarouselAssetValidationError extends Error {
    constructor(
      public readonly sourceIndex: number,
      public readonly src: string,
      public readonly attempts: number,
      public readonly retryable: boolean,
      options: { cause: unknown },
    ) {
      super('Carousel export asset validation failed', options)
      this.name = 'CarouselAssetValidationError'
    }
  },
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
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfExternal: mocks.forbidIfExternal }))
vi.mock('@/lib/content/render-html-carousel', () => ({ loadHtmlCarouselContext: mocks.loadHtmlCarouselContext }))
vi.mock('@/lib/content/build-editable-carousel-document', () => ({ buildEditableCarouselDocument: mocks.buildEditableCarouselDocument }))
vi.mock('@/lib/content/export-editable-carousel-pptx', () => ({
  CarouselAssetResolutionError: mocks.CarouselAssetResolutionError,
  CarouselAssetValidationError: mocks.CarouselAssetValidationError,
  isRetryableCarouselAssetError: vi.fn((error: unknown) => {
    if (error instanceof mocks.CarouselAssetValidationError) return error.retryable
    if (error instanceof mocks.CarouselAssetResolutionError) return error.retryable
    return false
  }),
  createWorkspaceCarouselAssetResolver: vi.fn(() => mocks.assetResolver),
  exportEditableCarouselPptx: mocks.exportEditableCarouselPptx,
  validateEditableCarouselAssets: mocks.validateEditableCarouselAssets,
}))
vi.mock('@/lib/content/canva-export-storage', () => ({
  CANVA_EXPORT_MIME_TYPE: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  CanvaExportTooLargeError: mocks.CanvaExportTooLargeError,
  CanvaExportStorageError: mocks.CanvaExportStorageError,
  storeCanvaPptxExport: mocks.storeCanvaPptxExport,
}))

import { GET, POST } from './route'
import {
  CarouselAssetResolutionError,
  CarouselAssetValidationError,
} from '@/lib/content/export-editable-carousel-pptx'

const params = Promise.resolve({ id: 'output-1', variantId: 'variant-1' })

describe('Canva carousel export route', () => {
  beforeEach(() => {
    mocks.user = { id: 'user-1' }
    mocks.output = { id: 'output-1', run_id: 'run-1', client_workspace_id: 'workspace-1' }
    mocks.variant = {
      id: 'variant-1', content_output_id: 'output-1', run_id: 'run-1', client_workspace_id: 'workspace-1',
      method: 'ai_reference', status: 'needs_review', attempt_number: 1, is_selected: true,
      image_urls: ['https://assets.example/slide.png'], qa_snapshot: {}, render_metadata: {
        editable_reconstruction: {
          version: 2, status: 'ready', requestedAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z', completedSlides: 1, expectedSlides: 1, slides: [],
        },
      },
      model: 'seedream-pro', prompt_version: 'v3', created_at: '2026-01-01', updated_at: '2026-01-01',
    }
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true })
    mocks.loadHtmlCarouselContext.mockResolvedValue({ input: { contentOutputId: 'output-1' }, articleTitle: 'Anthony Loke update' })
    mocks.buildEditableCarouselDocument.mockImplementation(() => ({
      documentVersion: 1, classification: mocks.classification, reasonCodes: mocks.classification === 'layered' ? [] : ['clean_source_photo_missing'], warnings: [], slides: [{}],
    }))
    mocks.validateEditableCarouselAssets.mockResolvedValue(undefined)
    mocks.exportEditableCarouselPptx.mockResolvedValue(Buffer.from('pptx'))
    mocks.storeCanvaPptxExport.mockResolvedValue({
      downloadUrl: 'https://storage.example/signed-export',
      filename: 'anthony-loke-update-canva-editable.pptx',
      sizeBytes: 4,
      expiresAt: '2026-08-20T12:10:00.000Z',
      storagePath: 'workspace-1/content-outputs/output-1/render-variants/variant-1/hash.pptx',
    })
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
    await expect(response.json()).resolves.toMatchObject({ classification: 'partial', slideIssues: [] })
  })

  it('returns retryable preflight failures while logging a sanitized asset diagnostic', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    mocks.validateEditableCarouselAssets.mockRejectedValueOnce(new CarouselAssetValidationError(
      2,
      'https://project.supabase.co/storage/v1/object/sign/brand-kit-assets/workspace-1/private/logo.png?token=secret',
      3,
      true,
      {
        cause: new CarouselAssetResolutionError(
          'private_asset_download_failed',
          'Carousel export private asset is not available',
          true,
        ),
      },
    ))

    const response = await GET(new NextRequest('http://localhost/api/export'), { params })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toMatchObject({
      classification: 'unavailable',
      reasonCodes: ['asset_unresolvable'],
      retryableAssetFailure: true,
    })
    expect(JSON.stringify(body)).not.toContain('private/logo.png')
    expect(warn).toHaveBeenCalledWith('[canva-export] editable asset resolution failed', expect.objectContaining({
      phase: 'preflight',
      contentOutputId: 'output-1',
      variantId: 'variant-1',
      sourceIndex: 2,
      attempts: 3,
      retryable: true,
      asset: expect.objectContaining({
        kind: 'url',
        host: 'project.supabase.co',
      }),
      cause: 'private_asset_download_failed',
    }))
  })

  it('requires asynchronous preparation before exporting a flattened AI-reference variant', async () => {
    mocks.variant = { ...mocks.variant!, render_metadata: {} }
    const response = await GET(new NextRequest('http://localhost/api/export'), { params })
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      classification: 'unavailable',
      requiresPreparation: true,
      preparationStatus: 'not_started',
    })
    // ENG-1725 — answered before the render context: a piece painted in a chosen style set
    // re-analyses that set there, which ran past the route's 60 s limit on production.
    expect(mocks.loadHtmlCarouselContext).not.toHaveBeenCalled()
    expect(mocks.buildEditableCarouselDocument).not.toHaveBeenCalled()
    expect(mocks.exportEditableCarouselPptx).not.toHaveBeenCalled()
  })

  it('refuses the download of an unprepared AI-reference variant without loading its render context', async () => {
    mocks.variant = { ...mocks.variant!, render_metadata: {} }
    const response = await POST(new NextRequest('http://localhost/api/export', { method: 'POST' }), { params })
    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toMatchObject({ requiresPreparation: true, preparationStatus: 'not_started' })
    expect(mocks.loadHtmlCarouselContext).not.toHaveBeenCalled()
    expect(mocks.exportEditableCarouselPptx).not.toHaveBeenCalled()
  })

  it('keeps an external (review-only) user out of the download before saying it needs preparing', async () => {
    mocks.variant = { ...mocks.variant!, render_metadata: {} }
    mocks.forbidIfExternal.mockResolvedValueOnce(Response.json({ error: 'Forbidden' }, { status: 403 }))
    const response = await POST(new NextRequest('http://localhost/api/export', { method: 'POST' }), { params })
    expect(response.status).toBe(403)
    await expect(response.json()).resolves.not.toHaveProperty('requiresPreparation')
  })

  it('still loads the render context once the editable copy is prepared', async () => {
    const response = await GET(new NextRequest('http://localhost/api/export'), { params })
    expect(response.status).toBe(200)
    expect(mocks.loadHtmlCarouselContext).toHaveBeenCalledTimes(1)
    expect(mocks.buildEditableCarouselDocument).toHaveBeenCalled()
  })

  it('returns a signed download JSON for a layered selected variant when requested by the new client', async () => {
    const response = await POST(new NextRequest('http://localhost/api/export', {
      headers: { Accept: 'application/json' },
    }), { params })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/json')
    await expect(response.json()).resolves.toMatchObject({
      downloadUrl: 'https://storage.example/signed-export',
      filename: 'anthony-loke-update-canva-editable.pptx',
      sizeBytes: 4,
      classification: 'layered',
    })
    expect(mocks.storeCanvaPptxExport).toHaveBeenCalledWith(expect.objectContaining({
      serviceClient: service,
      workspaceId: 'workspace-1',
      contentOutputId: 'output-1',
      variantId: 'variant-1',
      filename: 'anthony-loke-update-canva-editable.pptx',
      pptx: expect.any(Buffer),
    }))
  })

  it('keeps the binary PPTX attachment for an old client during rollout', async () => {
    const response = await POST(new NextRequest('http://localhost/api/export'), { params })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('presentationml.presentation')
    expect(response.headers.get('content-disposition')).toContain('anthony-loke-update-canva-editable.pptx')
    expect(response.headers.get('x-a47-canva-editability')).toBe('layered')
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe('pptx')
    expect(mocks.storeCanvaPptxExport).not.toHaveBeenCalled()
  })

  it('rejects a generated PPTX above the export bucket size limit', async () => {
    mocks.storeCanvaPptxExport.mockRejectedValueOnce(new mocks.CanvaExportTooLargeError(52_428_801))
    const response = await POST(new NextRequest('http://localhost/api/export', {
      headers: { Accept: 'application/json' },
    }), { params })
    expect(response.status).toBe(413)
    await expect(response.json()).resolves.toMatchObject({
      error: 'Canva export is larger than the 50 MB storage limit.',
      sizeBytes: 52_428_801,
    })
  })

  it('returns a bounded error when the signed URL cannot be created', async () => {
    mocks.storeCanvaPptxExport.mockRejectedValueOnce(new mocks.CanvaExportStorageError('sign failed', 'sign_failed'))
    const response = await POST(new NextRequest('http://localhost/api/export', {
      headers: { Accept: 'application/json' },
    }), { params })
    expect(response.status).toBe(500)
    await expect(response.json()).resolves.toMatchObject({
      error: 'Canva export was created but the download link could not be prepared.',
      classification: 'layered',
    })
  })

  it('returns a bounded error when the generated PPTX cannot be uploaded', async () => {
    mocks.storeCanvaPptxExport.mockRejectedValueOnce(new mocks.CanvaExportStorageError('private/path/token', 'upload_failed'))
    const response = await POST(new NextRequest('http://localhost/api/export', {
      headers: { Accept: 'application/json' },
    }), { params })
    expect(response.status).toBe(500)
    const body = await response.json()
    expect(body).toMatchObject({
      error: 'Canva export was created but could not be stored for download.',
      classification: 'layered',
    })
    expect(JSON.stringify(body)).not.toContain('private/path/token')
  })

  it('retries transient export asset misses before failing the download', async () => {
    mocks.exportEditableCarouselPptx.mockImplementationOnce(async ({ resolveAsset }: { resolveAsset: (src: string) => Promise<string> }) => {
      await resolveAsset('https://assets.example/slide.png')
      return Buffer.from('pptx')
    })
    mocks.assetResolver
      .mockRejectedValueOnce(new CarouselAssetResolutionError(
        'external_asset_fetch_failed',
        'Carousel export asset could not be fetched safely',
        true,
      ))
      .mockResolvedValueOnce('data:image/png;base64,ok')

    const response = await POST(new NextRequest('http://localhost/api/export'), { params })
    expect(response.status).toBe(200)
    expect(mocks.assetResolver).toHaveBeenCalledTimes(2)
  })
})
