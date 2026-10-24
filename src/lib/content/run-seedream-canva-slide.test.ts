import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/ai/openrouter', () => ({
  callOpenRouterVision: vi.fn(),
  GEMINI_FLASH_LATEST_MODEL: 'test-model',
  parseAIResponse: vi.fn(),
}))
vi.mock('./prepare-carousel-editable-export', () => ({ reconstructEditableCarouselSlide: vi.fn() }))
vi.mock('./render-html-carousel', () => ({ loadHtmlCarouselContext: vi.fn() }))
vi.mock('./eval/carousel-ocr-worker', () => ({ createLazyCarouselOcrSession: vi.fn() }))

const mocks = vi.hoisted(() => ({
  queueLayerJob: vi.fn(),
  queueEdit: vi.fn(),
  copyrightCheck: vi.fn(),
  storageDownload: vi.fn(),
  storageFrom: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: async () => ({ storage: { from: mocks.storageFrom } }),
}))
vi.mock('@/lib/ai/seedream-layer-jobs', () => ({ queueSeedreamLayerJob: mocks.queueLayerJob }))
vi.mock('@/lib/ai/seedream-image-edit-jobs', () => ({ queueCarouselSeedreamImageEdit: mocks.queueEdit }))
vi.mock('@/lib/net/safe-fetch', () => ({
  downloadImageAsBase64: vi.fn(async () => ({ base64: Buffer.from('png').toString('base64'), mimeType: 'image/png' })),
}))
vi.mock('./carousel-seedream-canva-vision', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./carousel-seedream-canva-vision')>()),
  checkCarouselSlideCopyright: mocks.copyrightCheck,
}))
vi.mock('./carousel-render-variants', () => ({
  mapCarouselRenderVariant: vi.fn((row) => row),
  updateCarouselRenderVariantMetadataIf: vi.fn(async ({ client, variantId, buildPatch }) => {
    const variant = client.rows.content_render_variants.find((row: { id: string }) => row.id === variantId)
    const patch = buildPatch(variant)
    if (!patch) return { applied: false, variant }
    variant.renderMetadata = { ...variant.renderMetadata, ...patch }
    return { applied: true, variant }
  }),
}))

import type { SupabaseClient } from '@supabase/supabase-js'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'
import {
  buildCopyrightFixEdit,
  buildLayerFriendlyRegeneratePrompt,
  continueSeedreamCanvaSlide,
  stableSeedreamRequestKey,
  startSeedreamCanvaSlide,
} from './run-seedream-canva-slide'

describe('buildCopyrightFixEdit', () => {
  it('selects one box around every flagged picture and keeps the lettering', () => {
    const edit = buildCopyrightFixEdit([
      { label: 'Totoro on shirt 3', reason: 'franchise character', box: { x: 0.5, y: 0.25, width: 0.2, height: 0.1 } },
      { label: 'Pikachu badge', reason: 'franchise character', box: { x: 0.1, y: 0.6, width: 0.1, height: 0.1 } },
    ])
    expect(edit.selection).toEqual({ type: 'bbox', x1: 100, y1: 250, x2: 699, y2: 699 })
    expect(edit.instruction).toContain('Totoro on shirt 3; Pikachu badge')
    expect(edit.instruction).toContain('Keep all words and lettering unchanged')
    expect(edit.instruction.length).toBeLessThanOrEqual(1000)
  })

  it('selects the whole slide when Seedream refused without saying which part', () => {
    const edit = buildCopyrightFixEdit([])
    expect(edit.selection).toEqual({ type: 'bbox', x1: 0, y1: 0, x2: 999, y2: 999 })
    expect(edit.instruction).toContain('franchise')
  })
})

describe('stableSeedreamRequestKey', () => {
  it('gives the same uuid for the same attempt so a retry reuses the paid job', () => {
    const key = stableSeedreamRequestKey(['seedream-canva-layers', 'variant', '1', 'https://x/1.png', '0'])
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(stableSeedreamRequestKey(['seedream-canva-layers', 'variant', '1', 'https://x/1.png', '0'])).toBe(key)
    expect(stableSeedreamRequestKey(['seedream-canva-layers', 'variant', '1', 'https://x/1.png', '1'])).not.toBe(key)
  })
})

describe('buildLayerFriendlyRegeneratePrompt', () => {
  it('asks for clearer separate parts while keeping the words, logo, and layout', () => {
    const prompt = buildLayerFriendlyRegeneratePrompt()
    expect(prompt).toContain('every word of text')
    expect(prompt).toContain('publisher logo')
    expect(prompt).toContain('stands apart from the background')
    expect(prompt).not.toContain('Image 1')
  })
})

const VARIANT_ID = '11111111-1111-4111-8111-111111111111'
const LAYER_JOB_ID = '22222222-2222-4222-8222-222222222222'
const EDIT_JOB_ID = '33333333-3333-4333-8333-333333333333'
const RUN_TOKEN = 'run-1'

type Rows = Record<string, Array<Record<string, unknown>>>

/** Enough of Supabase for the runner: equality filters over in-memory rows. */
function fakeClient(rows: Rows) {
  const from = (table: string) => {
    const filters: Array<[string, unknown]> = []
    const matching = () => (rows[table] ?? []).filter((row) => filters.every(([key, value]) => row[key] === value))
    const builder = {
      select: () => builder,
      order: () => builder,
      eq: (key: string, value: unknown) => { filters.push([key, value]); return builder },
      is: (key: string, value: unknown) => { filters.push([key, value]); return builder },
      limit: async () => ({ data: matching(), error: null }),
      maybeSingle: async () => ({ data: matching()[0] ?? null, error: null }),
    }
    return builder
  }
  return { rows, from } as unknown as SupabaseClient & { rows: Rows }
}

function setup(slide: Record<string, unknown>, extra: Rows = {}) {
  const variant = {
    id: VARIANT_ID,
    contentOutputId: 'output-1',
    runId: 'run-id',
    clientWorkspaceId: 'workspace-1',
    imageUrls: ['https://assets.example/slide-1.png'],
    renderMetadata: {
      seedream_canva: {
        version: 1,
        slides: [{
          position: 1,
          runToken: RUN_TOKEN,
          updatedAt: new Date().toISOString(),
          sourceImageUrl: 'https://assets.example/slide-1.png',
          publisherId: 'user-1',
          ...slide,
        }],
      },
    },
  }
  const client = fakeClient({ content_render_variants: [variant], ...extra })
  const stored = () => (variant.renderMetadata.seedream_canva.slides[0]) as Record<string, unknown>
  return { client, stored, params: { client, variantId: VARIANT_ID, position: 1, runToken: RUN_TOKEN } }
}

describe('startSeedreamCanvaSlide / continueSeedreamCanvaSlide', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.copyrightCheck.mockResolvedValue([])
    mocks.queueLayerJob.mockResolvedValue({ id: LAYER_JOB_ID })
    mocks.queueEdit.mockResolvedValue({ id: EDIT_JOB_ID })
  })

  it('reserves a billed layer job with a stable request key and keeps waiting on it', async () => {
    const { params, stored } = setup({ status: 'checking' })
    await expect(startSeedreamCanvaSlide({ ...params, action: 'prepare' })).resolves.toBe(true)
    expect(mocks.queueLayerJob).toHaveBeenCalledWith(params.client, expect.objectContaining({
      publisherId: 'user-1',
      sourceKind: 'carousel_slide',
      sourceVariantId: VARIANT_ID,
      sourceSlideNumber: 1,
      requestKey: stableSeedreamRequestKey(['seedream-canva-layers', VARIANT_ID, '1', 'https://assets.example/slide-1.png', '0']),
    }))
    expect(stored()).toMatchObject({ status: 'layering', decompositionId: LAYER_JOB_ID })
  })

  it('reuses a paid layer job for the same picture instead of reserving credits again', async () => {
    const { params, stored } = setup({ status: 'layering' }, {
      image_layer_decompositions: [{
        id: LAYER_JOB_ID, status: 'processing', source_kind: 'carousel_slide', source_variant_id: VARIANT_ID,
        source_slide_number: 1, source_image_url: 'https://assets.example/slide-1.png', size: 'auto', prompt: null,
      }],
    })
    await expect(startSeedreamCanvaSlide({ ...params, action: 'prepare' })).resolves.toBe(true)
    expect(mocks.queueLayerJob).not.toHaveBeenCalled()
    expect(stored()).toMatchObject({ decompositionId: LAYER_JOB_ID })
  })

  it('ENG-588 — reads a slide stored in A47 with the service client for the copyright check', async () => {
    const supabase = 'https://proj.supabase.co'
    const slideUrl = `${supabase}/storage/v1/object/public/A47/CarouselVariants/run-id/v-1/slide-1.png`
    const prior = process.env.NEXT_PUBLIC_SUPABASE_URL
    process.env.NEXT_PUBLIC_SUPABASE_URL = supabase
    try {
      mocks.storageFrom.mockImplementation(() => ({ download: mocks.storageDownload }))
      mocks.storageDownload.mockResolvedValue({ data: new Blob([Buffer.from('slide png')], { type: 'image/png' }), error: null })
      const { params } = setup({ status: 'checking', sourceImageUrl: slideUrl })
      await startSeedreamCanvaSlide({ ...params, action: 'prepare' })
      expect(mocks.storageFrom).toHaveBeenCalledWith('A47')
      expect(mocks.copyrightCheck).toHaveBeenCalledWith(expect.objectContaining({ image: Buffer.from('slide png') }))
      expect(downloadImageAsBase64).not.toHaveBeenCalled()
    } finally {
      if (prior === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
      else process.env.NEXT_PUBLIC_SUPABASE_URL = prior
    }
  })

  it('stops at the copyright choice without paying for layers', async () => {
    mocks.copyrightCheck.mockResolvedValue([{ label: 'Totoro', reason: 'franchise', box: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 } }])
    const { params, stored } = setup({ status: 'checking' })
    await expect(startSeedreamCanvaSlide({ ...params, action: 'prepare' })).resolves.toBe(false)
    expect(mocks.queueLayerJob).not.toHaveBeenCalled()
    expect(stored()).toMatchObject({ status: 'flagged' })
  })

  it('says so plainly when the operator has no credits left', async () => {
    mocks.queueLayerJob.mockRejectedValue(new Error('Insufficient credits'))
    const { params, stored } = setup({ status: 'checking' })
    await expect(startSeedreamCanvaSlide({ ...params, action: 'prepare' })).resolves.toBe(false)
    expect(stored()).toMatchObject({ status: 'failed', errorKind: 'insufficient_credits' })
  })

  it('shows an unknown layer outcome as unknown, never as a failure to retry', async () => {
    const { params, stored } = setup({ status: 'layering', decompositionId: LAYER_JOB_ID }, {
      image_layer_decompositions: [{ id: LAYER_JOB_ID, status: 'provider_unknown', error_message: null }],
    })
    await expect(continueSeedreamCanvaSlide(params)).resolves.toBe(false)
    expect(stored()).toMatchObject({ status: 'provider_unknown' })
    expect(stored().errorKind).toBeUndefined()
  })

  it('keeps checking while the layer job is still running', async () => {
    const { params, stored } = setup({ status: 'layering', decompositionId: LAYER_JOB_ID }, {
      image_layer_decompositions: [{ id: LAYER_JOB_ID, status: 'persisting', error_message: null }],
    })
    await expect(continueSeedreamCanvaSlide(params)).resolves.toBe(true)
    expect(stored()).toMatchObject({ status: 'layering' })
  })

  it('keeps a queued slide alive when its heartbeat loses the race for the shared row', async () => {
    const { params, stored } = setup({
      status: 'layering',
      decompositionId: LAYER_JOB_ID,
      updatedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    }, {
      image_layer_decompositions: [{ id: LAYER_JOB_ID, status: 'processing', error_message: null }],
    })
    // Every slide of a carousel writes one variant row, so a heartbeat (retries: 1) can exhaust its
    // single compare-and-set attempt against a sibling's real state write.
    const patchMock = vi.mocked((await import('./carousel-render-variants')).updateCarouselRenderVariantMetadataIf)
    const realPatch = patchMock.getMockImplementation()!
    patchMock.mockImplementation(async (args) => {
      if (args.retries === 1) throw new Error('render variant metadata patch conflicted too many times')
      return await realPatch(args)
    })

    try {
      await expect(continueSeedreamCanvaSlide(params)).resolves.toBe(true)
      expect(stored()).toMatchObject({ status: 'layering' })
      expect(stored().errorKind).toBeUndefined()
    } finally {
      patchMock.mockImplementation(realPatch)
    }
  })

  it('offers the redraw when the refunded layer job could not split the picture', async () => {
    const { params, stored } = setup({ status: 'layering', decompositionId: LAYER_JOB_ID }, {
      image_layer_decompositions: [{ id: LAYER_JOB_ID, status: 'failed', error_message: 'InvalidParameter: The image content could not be processed for layer decomposition' }],
    })
    await expect(continueSeedreamCanvaSlide(params)).resolves.toBe(false)
    expect(stored()).toMatchObject({ status: 'failed', errorKind: 'seedream_unprocessable' })
  })

  it('does not reuse an edit the operator discarded', async () => {
    const instruction = buildCopyrightFixEdit([]).instruction
    const { params, stored } = setup({ status: 'fixing', rejectedEditJobIds: [EDIT_JOB_ID] }, {
      seedream_image_edits: [{
        id: EDIT_JOB_ID, status: 'ready', source_kind: 'carousel_slide', source_variant_id: VARIANT_ID,
        source_slide_number: 1, instruction,
      }],
    })
    mocks.queueEdit.mockResolvedValue({ id: '44444444-4444-4444-8444-444444444444' })
    await expect(startSeedreamCanvaSlide({ ...params, action: 'fix' })).resolves.toBe(true)
    expect(mocks.queueEdit).toHaveBeenCalledWith(expect.objectContaining({ publisherId: 'user-1', instruction, requestKey: expect.any(String) }))
    expect(stored()).toMatchObject({ editJobId: '44444444-4444-4444-8444-444444444444' })
  })

  it('puts a finished billed edit up for review', async () => {
    const { params, stored } = setup({ status: 'fixing', editJobId: EDIT_JOB_ID, fixReason: 'copyright' }, {
      seedream_image_edits: [{ id: EDIT_JOB_ID, status: 'ready', result_variant_id: 'result-variant', error_message: null }],
    })
    params.client.rows.content_render_variants.push({ id: 'result-variant', imageUrls: ['https://assets.example/fixed.png'], renderMetadata: {} })
    await expect(continueSeedreamCanvaSlide(params)).resolves.toBe(false)
    expect(stored()).toMatchObject({
      status: 'fix_review',
      pendingFix: { imageUrl: 'https://assets.example/fixed.png', beforeImageUrl: 'https://assets.example/slide-1.png', reason: 'copyright' },
    })
  })

  it('ignores a run that a newer click replaced', async () => {
    const { params } = setup({ status: 'checking', runToken: 'newer-run' })
    await expect(startSeedreamCanvaSlide({ ...params, action: 'prepare' })).resolves.toBe(false)
    expect(mocks.copyrightCheck).not.toHaveBeenCalled()
    expect(mocks.queueLayerJob).not.toHaveBeenCalled()
  })
})
