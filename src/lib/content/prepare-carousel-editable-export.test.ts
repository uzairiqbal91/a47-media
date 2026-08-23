import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({
  variant: {} as Record<string, unknown>,
  patchCarouselRenderVariantMetadata: vi.fn(),
  downloadImageAsBase64: vi.fn(),
  loadHtmlCarouselContext: vi.fn(),
  analyseReferenceSlide: vi.fn(),
  terminateOcr: vi.fn(),
  createCarouselCleanPlate: vi.fn(),
  recoverPrimaryCarouselMediaLayer: vi.fn(),
  compilePostRenderEditableManifest: vi.fn(),
  ensureEditableManifestContrast: vi.fn(),
}))

vi.mock('@/lib/net/safe-fetch', () => ({ downloadImageAsBase64: mocks.downloadImageAsBase64 }))
vi.mock('./render-html-carousel', () => ({ loadHtmlCarouselContext: mocks.loadHtmlCarouselContext }))
vi.mock('./carousel-render-variants', () => ({
  mapCarouselRenderVariant: vi.fn(() => mocks.variant),
  patchCarouselRenderVariantMetadata: mocks.patchCarouselRenderVariantMetadata,
}))
vi.mock('./eval/carousel-reference-analysis', () => ({ analyseReferenceSlide: mocks.analyseReferenceSlide }))
vi.mock('./eval/carousel-ocr-worker', () => ({
  createLazyCarouselOcrSession: vi.fn(() => ({ worker: {}, terminate: mocks.terminateOcr })),
}))
vi.mock('./create-carousel-clean-plate', () => ({ createCarouselCleanPlate: mocks.createCarouselCleanPlate }))
vi.mock('./extract-carousel-media-layer', () => ({
  recoverPrimaryCarouselMediaLayer: mocks.recoverPrimaryCarouselMediaLayer,
}))
vi.mock('./reconstruct-ai-carousel-slide', () => ({
  compilePostRenderEditableManifest: mocks.compilePostRenderEditableManifest,
  ensureEditableManifestContrast: mocks.ensureEditableManifestContrast,
}))

import { prepareCarouselEditableExport } from './prepare-carousel-editable-export'

const manifest = {
  manifestVersion: 1,
  revision: 1,
  canvas: { width: 1080, height: 1350, background: '#f7f2e8' },
  provenance: { fixture: 'test', sourceVariantId: 'variant-1', sourceMethod: 'ai_reference' },
  elements: [{
    id: 'background', name: 'Background', type: 'image', src: 'https://assets.example/base.png',
    box: { x: 0, y: 0, width: 1, height: 1 }, zIndex: 0, locked: false, origin: 'detected',
    warnings: [], fit: 'fill', objectPosition: '50% 50%', alt: '',
  }],
}

function client() {
  const uploads: Array<{ path: string; bytes: Buffer }> = []
  const query: Record<string, unknown> = {}
  query.select = vi.fn(() => query)
  query.eq = vi.fn(() => query)
  query.maybeSingle = vi.fn(async () => ({ data: { id: 'variant-1' }, error: null }))
  return {
    uploads,
    value: {
      from: vi.fn(() => query),
      storage: {
        from: vi.fn(() => ({
          upload: vi.fn(async (path: string, bytes: Buffer) => {
            uploads.push({ path, bytes })
            return { error: null }
          }),
          getPublicUrl: vi.fn((path: string) => ({ data: { publicUrl: `https://assets.example/${path}` } })),
        })),
      },
    },
  }
}

describe('prepareCarouselEditableExport media recovery integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.variant = {
      id: 'variant-1', method: 'ai_reference', isSelected: true, status: 'needs_review',
      imageUrls: ['https://assets.example/generated.png'], runId: 'run-1',
      clientWorkspaceId: 'workspace-1', contentOutputId: 'output-1', renderMetadata: {},
    }
    mocks.patchCarouselRenderVariantMetadata.mockImplementation(async ({ patch }) => {
      mocks.variant = {
        ...mocks.variant,
        renderMetadata: { ...(mocks.variant.renderMetadata as object), ...patch },
      }
      return mocks.variant
    })
    mocks.downloadImageAsBase64.mockResolvedValue({ base64: Buffer.from('source').toString('base64') })
    mocks.loadHtmlCarouselContext.mockResolvedValue({
      input: {
        runId: 'run-1', contentOutputId: 'output-1', width: 1080, height: 1350,
        theme: { background: '#f7f2e8' },
        slides: [{ position: 1, kind: 'news', headline: 'Headline', asset: { assetType: 'real_photo' } }],
      },
    })
    mocks.analyseReferenceSlide.mockResolvedValue({
      version: 1, position: 1, status: 'analysed', slideType: 'image_text_split', warnings: [], components: [],
    })
    mocks.createCarouselCleanPlate.mockResolvedValue({
      bytes: Buffer.from('clean'), method: 'deterministic_patch', reasonCodes: [],
    })
    mocks.compilePostRenderEditableManifest.mockReturnValue({ manifest, bindings: [], reasonCodes: [] })
    mocks.ensureEditableManifestContrast.mockResolvedValue(manifest)
    mocks.terminateOcr.mockResolvedValue(undefined)
  })

  it('persists a recovered base and movable primary-media layer for Mission Control export', async () => {
    mocks.recoverPrimaryCarouselMediaLayer.mockResolvedValue({
      status: 'extracted',
      candidate: {
        box: { x: 0.1, y: 0.55, width: 0.8, height: 0.35 }, confidence: 0.94,
        fit: 'contain', mediaType: 'chart', evidence: 'Detected chart', source: 'existing_analysis',
      },
      mediaBytes: Buffer.from('media'), baseBackgroundBytes: Buffer.from('base'),
      baseMethod: 'deterministic_patch', mediaMethod: 'alpha_matte', reasonCodes: [],
      alphaDiagnostics: {
        coverage: 0.6, largestRegionRatio: 0.98, edgeContactRatio: 0,
        clearCornerRatio: 0.9, recompositionMeanError: 1,
      },
    })
    const scoped = client()

    const result = await prepareCarouselEditableExport({
      client: scoped.value as unknown as SupabaseClient,
      variantId: 'variant-1',
      workflowRunId: 'workflow-1',
      requestToken: 'request-1',
    })

    expect(result).toMatchObject({ status: 'ready', completedSlides: 1, expectedSlides: 1 })
    expect(scoped.uploads.map((upload) => upload.path)).toEqual([
      'CarouselVariants/run-1/variant-1/editable-v1/slide-1/base-background.png',
      'CarouselVariants/run-1/variant-1/editable-v1/slide-1/primary-media.png',
    ])
    expect(mocks.compilePostRenderEditableManifest).toHaveBeenCalledWith(expect.objectContaining({
      cleanBackgroundUrl: expect.stringContaining('base-background.png'),
      primaryMedia: expect.objectContaining({
        url: expect.stringContaining('primary-media.png'),
        box: { x: 0.1, y: 0.55, width: 0.8, height: 0.35 },
        fit: 'contain',
      }),
    }))
    const finalPatch = mocks.patchCarouselRenderVariantMetadata.mock.calls.at(-1)?.[0].patch
    expect(finalPatch.editable_reconstruction.slides[0]).toMatchObject({
      status: 'ready',
      primaryMediaUrl: expect.stringContaining('primary-media.png'),
      primaryMediaMethod: 'alpha_matte',
      primaryMediaBaseMethod: 'deterministic_patch',
    })
  })

  it('keeps a text-only slide ready when no separable primary media exists', async () => {
    mocks.recoverPrimaryCarouselMediaLayer.mockResolvedValue({
      status: 'fallback', reasonCodes: ['media_not_detected'],
    })
    const scoped = client()

    const result = await prepareCarouselEditableExport({
      client: scoped.value as unknown as SupabaseClient,
      variantId: 'variant-1', workflowRunId: 'workflow-1', requestToken: 'request-1',
    })

    expect(result.status).toBe('ready')
    expect(scoped.uploads.map((upload) => upload.path)).toEqual([
      'CarouselVariants/run-1/variant-1/editable-v1/slide-1/clean-background.png',
    ])
    expect(mocks.compilePostRenderEditableManifest).toHaveBeenCalledWith(expect.objectContaining({
      primaryMedia: undefined,
    }))
  })

  it('re-prepares a settled version-one manifest so Mission Control receives movable media', async () => {
    mocks.variant = {
      ...mocks.variant,
      renderMetadata: {
        editable_reconstruction: {
          version: 1, status: 'ready', requestedAt: '2026-08-19T00:00:00.000Z',
          updatedAt: '2026-08-19T00:00:00.000Z', completedSlides: 1, expectedSlides: 1, slides: [],
        },
      },
    }
    mocks.recoverPrimaryCarouselMediaLayer.mockResolvedValue({
      status: 'fallback', reasonCodes: ['media_not_detected'],
    })

    const result = await prepareCarouselEditableExport({
      client: client().value as unknown as SupabaseClient,
      variantId: 'variant-1', workflowRunId: 'workflow-1', requestToken: 'request-1',
    })

    expect(result.status).toBe('ready')
    expect(mocks.analyseReferenceSlide).toHaveBeenCalled()
    const firstPatch = mocks.patchCarouselRenderVariantMetadata.mock.calls[0]?.[0].patch
    expect(firstPatch.editable_reconstruction.version).toBe(2)
  })

  it('marks the export partial when a detected media layer cannot be recovered safely', async () => {
    mocks.recoverPrimaryCarouselMediaLayer.mockResolvedValue({
      status: 'fallback', reasonCodes: ['media_overlaps_editable_copy'],
    })

    const result = await prepareCarouselEditableExport({
      client: client().value as unknown as SupabaseClient,
      variantId: 'variant-1', workflowRunId: 'workflow-1', requestToken: 'request-1',
    })

    expect(result.status).toBe('partial')
    const finalPatch = mocks.patchCarouselRenderVariantMetadata.mock.calls.at(-1)?.[0].patch
    expect(finalPatch.editable_reconstruction.slides[0].reasonCodes).toContain('media_overlaps_editable_copy')
  })
})
