import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CarouselRenderInput, CarouselRenderSlide } from '@/lib/content/carousel-render-contract'

const loadContextMock = vi.fn()
const generateImageMock = vi.fn()
const createVariantMock = vi.fn()
const completeVariantMock = vi.fn()

vi.mock('@/lib/content/render-html-carousel', () => ({
  loadHtmlCarouselContext: (...args: unknown[]) => loadContextMock(...args),
}))
vi.mock('@/lib/ai/generate-graphic-image', () => ({
  generateGraphicImage: (...args: unknown[]) => generateImageMock(...args),
}))
vi.mock('@/lib/content/carousel-render-variants', () => ({
  createCarouselRenderVariant: (...args: unknown[]) => createVariantMock(...args),
  completeCarouselRenderVariant: (...args: unknown[]) => completeVariantMock(...args),
}))

import {
  materializeResolvedContentReferences,
  renderAiReferenceCarouselForRun,
} from '@/lib/content/render-ai-reference-carousel'
import { CAROUSEL_AI_MAX_CONCURRENCY, carouselAiPerSlideBudgetMs } from '@/lib/content/carousel-ai-models'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'

const ONE_PIXEL_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

describe('AI carousel content reference materialization', () => {
  it('uses a signed provider-readable URL instead of a public storage URL', async () => {
    const upload = vi.fn().mockResolvedValue({ error: null })
    const createSignedUrl = vi.fn().mockResolvedValue({
      data: { signedUrl: 'https://storage.example/signed-content.png?token=provider' },
      error: null,
    })
    const getPublicUrl = vi.fn()
    const from = vi.fn().mockReturnValue({ upload, createSignedUrl, getPublicUrl })
    const client = { storage: { from } } as unknown as SupabaseClient

    const urls = await materializeResolvedContentReferences({
      runId: 'run-1',
      variantId: 'variant-1',
      slides: [{ resolvedImageUrl: ONE_PIXEL_PNG } as CarouselRenderSlide],
      client,
    })

    expect(upload).toHaveBeenCalledWith(
      'CarouselVariants/run-1/variant-1/references/slide-1-content.png',
      expect.any(Buffer),
      { contentType: 'image/png', upsert: true },
    )
    expect(createSignedUrl).toHaveBeenCalledWith(
      'CarouselVariants/run-1/variant-1/references/slide-1-content.png',
      3_600,
    )
    expect(getPublicUrl).not.toHaveBeenCalled()
    expect(urls).toEqual(['https://storage.example/signed-content.png?token=provider'])
  })

  it('parses large wrapped base64 payloads without a greedy-regexp failure', async () => {
    const upload = vi.fn().mockResolvedValue({ error: null })
    const createSignedUrl = vi.fn().mockResolvedValue({
      data: { signedUrl: 'https://storage.example/large-signed-content.png' },
      error: null,
    })
    const client = {
      storage: { from: () => ({ upload, createSignedUrl }) },
    } as unknown as SupabaseClient
    const [header, payload] = ONE_PIXEL_PNG.split(',')
    const wrappedPayload = payload.split('').join(`\n${' '.repeat(4_096)}`)

    const urls = await materializeResolvedContentReferences({
      runId: 'run-large',
      variantId: 'variant-large',
      slides: [{ resolvedImageUrl: `${header},${wrappedPayload}` } as CarouselRenderSlide],
      client,
    })

    expect(upload).toHaveBeenCalledOnce()
    expect(urls).toEqual(['https://storage.example/large-signed-content.png'])
  })
})

describe('7-slide raw ai_reference fan-out (GPT Image 2 comparison)', () => {
  it('renders all 7 slides through the raw AI path with bounded concurrency and no browser', async () => {
    const slides: CarouselRenderSlide[] = Array.from({ length: 7 }, (_, index) => ({
      position: index + 1,
      kind: index === 0 ? 'cover' : 'body',
      headline: `Headline ${index + 1}`,
      body: `Body copy for slide ${index + 1}.`,
      asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' },
    } as CarouselRenderSlide))
    const input = {
      runId: 'run-7',
      contentOutputId: 'output-7',
      width: 1080,
      height: 1350,
      theme: {
        background: '#000000', surface: '#111111', foreground: '#ffffff', muted: '#888888',
        accent: '#00aa88', headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Example',
      },
      styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slides,
    } as unknown as CarouselRenderInput
    loadContextMock.mockResolvedValue({
      input,
      styleReferenceAssetIds: [],
      // ENG-409: the real loader always returns these, and the renderer persists them so an
      // ai_reference variant exports by its semantic assignment rather than by array position.
      subjectRequirements: [],
      semanticAssignments: [],
      imageMatch: { model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] },
    })
    createVariantMock.mockResolvedValue({ id: 'variant-7', status: 'rendering' })
    completeVariantMock.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({
      id: 'variant-7',
      method: 'ai_reference',
      status: params.status,
      imageUrls: params.imageUrls,
    }))

    let inFlight = 0
    let maxInFlight = 0
    const onePixelPng = Buffer.from(ONE_PIXEL_PNG.split(',')[1], 'base64')
    generateImageMock.mockImplementation(async () => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight -= 1
      return { bytes: onePixelPng, model: 'gpt-image-2', fellBackFrom: [], referenceTrace: [] }
    })

    const uploadedPaths: string[] = []
    const storageApi = {
      upload: vi.fn().mockImplementation(async (path: string) => {
        uploadedPaths.push(path)
        return { error: null }
      }),
      getPublicUrl: vi.fn().mockImplementation((path: string) => ({
        data: { publicUrl: `https://storage.example/${path}` },
      })),
      createSignedUrl: vi.fn(),
    }
    const serviceClient = { storage: { from: () => storageApi } } as unknown as SupabaseClient

    const result = await renderAiReferenceCarouselForRun({
      runId: 'run-7',
      serviceClient,
      expectedWorkspaceId: 'workspace-7',
      referenceMode: 'raw',
    })

    expect(result.ok).toBe(true)
    expect(result.rendered).toBe(7)
    expect(result.total).toBe(7)
    expect(result.imageUrls).toHaveLength(7)
    // Order preserved even though slides render concurrently.
    for (let index = 0; index < 7; index += 1) {
      expect(result.imageUrls[index]).toContain(`slide-${index + 1}.png`)
    }

    // Every slide went through the default model with the 7-slide budget — no browser involved.
    expect(generateImageMock).toHaveBeenCalledTimes(7)
    const expectedBudget = carouselAiPerSlideBudgetMs(7, 'gpt-image-2')
    for (const call of generateImageMock.mock.calls) {
      expect(call[0]).toMatchObject({ model: 'gpt-image-2', budgetMs: expectedBudget })
      expect(call[0].prompt).toContain('STYLE controls visual language only')
      expect(call[0].prompt).not.toContain('STRUCTURED GUIDANCE')
    }
    expect(maxInFlight).toBeLessThanOrEqual(CAROUSEL_AI_MAX_CONCURRENCY)
    expect(maxInFlight).toBeGreaterThan(1)

    // Content-asset fallbacks in the context loader must use single-rung Seedream Lite — never the
    // auto ladder whose GPT-Image-2 rung burned ~45s/slide timing out (2026-08-14 live probe).
    expect(loadContextMock).toHaveBeenCalledWith(
      'run-7',
      serviceClient,
      'workspace-7',
      expect.objectContaining({ contentAssetModel: 'seedream' }),
    )

    expect(completeVariantMock).toHaveBeenCalledTimes(1)
    expect(createVariantMock).toHaveBeenCalledWith(expect.objectContaining({
      promptVersion: 'carousel-ai-raw-reference-v3',
    }))
    expect(completeVariantMock.mock.calls[0][0]).toMatchObject({
      status: 'needs_review',
      renderMetadata: expect.objectContaining({
        generation_strategy: 'raw_reference_first',
        guidance_mode: 'raw',
        requested_model: 'gpt-image-2',
      }),
    })
  })
})
