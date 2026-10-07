/**
 * ENG-848 (A8) — `renderGraphicForRun` wiring: two first-pass paints at once on the same plan, the
 * first whose words pass ships, the redraw is today's redraw, and a refusal fails the Graphic.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({
  loadContext: vi.fn(),
  generate: vi.fn(),
  normalize: vi.fn(),
  check: vi.fn(),
  createVariant: vi.fn(),
  completeVariant: vi.fn(),
  buildPrompt: vi.fn((params: { misspelled: string[] }) => `prompt misspelled=${params.misspelled.join('|')}`),
}))

vi.mock('@/lib/content/render-html-carousel', () => ({
  loadHtmlCarouselContext: (...args: unknown[]) => mocks.loadContext(...args),
}))
vi.mock('@/lib/content/carousel-reference-manifest', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-reference-manifest')>()),
  buildCarouselReferenceManifests: async () => [{
    entries: [{ url: 'https://refs.example/style.png', role: 'style' }],
    logoStamped: false,
  }],
  carouselBrandIsolationReasonCodes: () => [],
  sanitizeCarouselReferenceManifest: (manifest: unknown) => manifest,
}))
vi.mock('@/lib/ai/generate-graphic-image', async (original) => ({
  ...(await original<typeof import('@/lib/ai/generate-graphic-image')>()),
  generateGraphicImage: (...args: unknown[]) => mocks.generate(...args),
}))
vi.mock('@/lib/ai/graphic-paint-prompt', () => ({
  GRAPHIC_PAINT_PROMPT_VERSION: 'test-v1',
  buildGraphicPaintPrompt: (params: { misspelled: string[] }) => mocks.buildPrompt(params),
}))
vi.mock('@/lib/content/render-ai-reference-carousel', () => ({
  normalizePaintedSlide: (...args: unknown[]) => mocks.normalize(...args),
  paintedTextReasonCodes: () => [],
}))
vi.mock('@/lib/content/graphic-word-check', async (original) => ({
  ...(await original<typeof import('@/lib/content/graphic-word-check')>()),
  checkGraphicWords: (...args: unknown[]) => mocks.check(...args),
}))
vi.mock('@/lib/content/carousel-render-variants', () => ({
  createCarouselRenderVariant: (...args: unknown[]) => mocks.createVariant(...args),
  completeCarouselRenderVariant: (...args: unknown[]) => mocks.completeVariant(...args),
}))
vi.mock('@/lib/content/eval/carousel-ocr-worker', () => ({
  createLazyCarouselOcrSession: () => ({ worker: null, warmUp: () => {}, terminate: async () => {} }),
}))

import { GraphicModerationError } from '@/lib/ai/generate-graphic-image'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { renderGraphicForRun } from '@/lib/content/render-graphic'

const match = { status: 'match', cutAtEdge: [] }
const mismatch = (word: string) => ({ status: 'mismatch', misspelled: [word], missing: [], unexpectedText: [], cutAtEdge: [] })

function painted(tag: string, model = 'gpt-image-2.5-flare') {
  return { bytes: Buffer.from(tag), contentType: 'image/png', model, fellBackFrom: [], referenceTrace: [] }
}

function serviceClient() {
  const single = async () => ({ data: { client_workspace_id: 'ws-1', metadata: {} } })
  const eq = () => ({ single })
  return {
    from: () => ({ select: () => ({ eq }) }),
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://storage.example/${path}` } }),
      }),
    },
  } as unknown as SupabaseClient
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset()
  mocks.buildPrompt.mockImplementation((params: { misspelled: string[] }) => `prompt misspelled=${params.misspelled.join('|')}`)
  mocks.loadContext.mockResolvedValue({
    carouselCopy: {
      picture_brief: { headline: 'Rates rise', elements: [{ text: 'Up 0.25%' }], visual_direction: 'A chart.', wordless: false },
    },
    input: {
      contentOutputId: 'output-1',
      theme: { brandName: 'Example' },
      styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slides: [{ position: 1, kind: 'cover', headline: 'Rates rise', body: '', asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' } }],
    },
    styleReferenceAssetIds: [],
    adHocStyleReferenceUrls: [],
  })
  mocks.createVariant.mockResolvedValue({ id: 'variant-1', status: 'rendering' })
  mocks.completeVariant.mockImplementation(async (params: Record<string, unknown>) => ({ id: 'variant-1', ...params }))
  mocks.normalize.mockImplementation(async (params: { bytes: Buffer }) => ({ png: params.bytes, geometry: null, verdict: undefined }))
})

describe('renderGraphicForRun — two first-pass candidates (ENG-848 A8)', () => {
  it('paints two at once on the SAME plan and shares their references; the one that passes ships, no redraw', async () => {
    let inFlight = 0
    let maxInFlight = 0
    mocks.generate.mockImplementation(async () => {
      const tag = `paint-${mocks.generate.mock.calls.length}`
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      // The first candidate finishes first, and mismatches.
      await new Promise((resolve) => setTimeout(resolve, tag === 'paint-1' ? 5 : 15))
      inFlight -= 1
      return painted(tag)
    })
    mocks.check.mockImplementation(async (png: Buffer) => (png.toString() === 'paint-1' ? mismatch('Rtaes') : match))

    const result = await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })

    expect(result.ok).toBe(true)
    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(maxInFlight).toBe(2)
    const [first, second] = mocks.generate.mock.calls.map((call) => call[0] as Record<string, unknown>)
    for (const key of ['model', 'budgetMs', 'fallbackModels', 'quality', 'resolution', 'aspectRatio', 'describeStyleReferences', 'referenceImageUrls', 'referenceLabels']) {
      expect(second[key], key).toEqual(first[key])
    }
    // One shared warm-up: the style reference is fetched, described and face-scanned once for both.
    expect(first.referencePrewarm).toBeDefined()
    expect(second.referencePrewarm).toBe(first.referencePrewarm)
    const completed = mocks.completeVariant.mock.calls.at(-1)![0] as {
      renderMetadata: Record<string, unknown>
      qaSnapshot: { reasonCodes: string[] }
    }
    expect(completed.renderMetadata.first_pass_candidates).toBe(2)
    expect(completed.renderMetadata.paint_attempts).toBe(2)
    const slide = (completed.renderMetadata.slides as Array<{ word_check: { attempts: Array<Record<string, unknown>> } }>)[0]
    expect(slide.word_check.attempts).toEqual([
      expect.objectContaining({ attempt: 1, candidate: 1, verdict: 'mismatch' }),
      expect.objectContaining({ attempt: 1, candidate: 2, verdict: 'match', shipped: true }),
    ])
    expect(slide.word_check.attempts[0].shipped).toBeUndefined()
    expect(completed.qaSnapshot.reasonCodes).not.toContain('painted_text_mismatch')
  })

  it('both candidates mismatch: today\'s redraw runs — told the FIRST mismatch\'s words, with no fallback model — and ships', async () => {
    mocks.generate.mockImplementation(async () => painted(`paint-${mocks.generate.mock.calls.length}`))
    mocks.check.mockImplementation(async (png: Buffer) => {
      if (png.toString() === 'paint-1') return mismatch('Rtaes')
      if (png.toString() === 'paint-2') return mismatch('Riss')
      return match
    })

    const result = await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })

    expect(result.ok).toBe(true)
    expect(mocks.generate).toHaveBeenCalledTimes(3)
    const redraw = mocks.generate.mock.calls[2][0] as { fallbackModels: unknown[]; prompt: (model: string) => string }
    expect(redraw.fallbackModels).toEqual([])
    expect(redraw.prompt('gpt-image-2.5-flare')).toBe('prompt misspelled=Rtaes')
    const completed = mocks.completeVariant.mock.calls.at(-1)![0] as { renderMetadata: Record<string, unknown> }
    const slide = (completed.renderMetadata.slides as Array<{ word_check: { attempts: Array<Record<string, unknown>> } }>)[0]
    expect(slide.word_check.attempts.map((attempt) => [attempt.attempt, attempt.verdict, attempt.shipped ?? false])).toEqual([
      [1, 'mismatch', false], [1, 'mismatch', false], [2, 'match', true],
    ])
  })

  it('a refusal on either candidate fails the Graphic as refused — nothing painted after the "no" ships', async () => {
    mocks.generate.mockImplementation(async () => {
      if (mocks.generate.mock.calls.length === 1) {
        throw new GraphicModerationError('gpt-image-2.5-flare', 'Your request was rejected by the safety system')
      }
      await new Promise((resolve) => setTimeout(resolve, 5))
      return painted('after-the-no', 'nano-banana-pro')
    })
    mocks.check.mockResolvedValue(match)

    const result = await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })

    expect(result.ok).toBe(false)
    const failed = mocks.completeVariant.mock.calls.at(-1)![0] as { status: string; qaSnapshot: { reasonCodes: string[] } }
    expect(failed.status).toBe('failed')
    expect(failed.qaSnapshot.reasonCodes).toContain('image_model_refused')
    // Every paint asked for the operator's model; no call switched model after the refusal.
    for (const call of mocks.generate.mock.calls) expect((call[0] as { model: string }).model).toBe('gpt-image-2.5-flare')
  })
})
