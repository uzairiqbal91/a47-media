/**
 * The generated-graphics model ladder (2026-07-26, operator-directed).
 *
 * GPT Image 2.5 Flare → Nano Banana Pro → Seedream. Three properties carry this, and each of them fails
 * SILENTLY if it regresses, which is why they are asserted rather than assumed:
 *
 *  1. The recorded model is the one that ACTUALLY answered. Recording the primary would make a
 *     fallback invisible — an unexplainable image reaching a client with the wrong provenance.
 *  2. A moderation refusal STOPS the ladder. Falling through would shop the prompt to another vendor
 *     until one agreed, turning a policy verdict into a latency problem.
 *  3. The style reference reaches whichever rung runs. Before this work `callOpenRouterImageGen`
 *     attached references for GPT Image 2.5 Flare only, so a fallback to Nano Banana Pro produced an
 *     unconditioned image that looked like a perfectly successful render.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import sharp from 'sharp'

const imageGenMock = vi.fn()
vi.mock('@/lib/ai/openrouter', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/openrouter')>()
  return { ...actual, callOpenRouterImageGen: (...a: unknown[]) => imageGenMock(...a) }
})

const geminiImageGenMock = vi.fn()
vi.mock('@/lib/ai/gemini-image', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/gemini-image')>()
  return { ...actual, callGeminiImageGen: (...a: unknown[]) => geminiImageGenMock(...a) }
})

const seedreamMock = vi.fn()
vi.mock('@/lib/ai/seedream', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/seedream')>()
  return { ...actual, generateSingleImage: (...a: unknown[]) => seedreamMock(...a) }
})

const maskMock = vi.fn()
vi.mock('@/lib/ai/mask-reference-faces', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/mask-reference-faces')>()
  return { ...actual, maskReferenceFaces: (...a: unknown[]) => maskMock(...a) }
})

const describeMock = vi.fn()
vi.mock('@/lib/ai/describe-style-reference', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/describe-style-reference')>()
  return { ...actual, describeStyleReference: (...a: unknown[]) => describeMock(...a) }
})

const safeFetchMock = vi.fn()
vi.mock('@/lib/net/safe-fetch', async (orig) => {
  const actual = await orig<typeof import('@/lib/net/safe-fetch')>()
  return { ...actual, safeFetch: (...a: unknown[]) => safeFetchMock(...a) }
})

const storageMock = vi.hoisted(() => ({ download: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: async () => ({ storage: { from: storageMock.from } }),
}))

import {
  createReferenceLoadCache,
  createReferencePrewarm,
  referenceLoadCacheable,
  generateGraphicImage,
  graphicLadderReportOf,
  GraphicLadderExhaustedError,
  GraphicModerationError,
} from '@/lib/ai/generate-graphic-image'
import {
  GPT_IMAGE_25_FLARE_OPENROUTER_MODEL,
  GPT_IMAGE_25_SUNBURST_OPENROUTER_MODEL,
} from '@/lib/ai/openrouter'
import { carouselAiSlidePlan } from '@/lib/content/carousel-ai-models'

/** A 1x1 PNG, base64 — real bytes so the magic-byte-shaped assertions stay honest. */
const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function imageOk() {
  return { base64Data: PNG_B64, mimeType: 'image/png' }
}

beforeEach(() => {
  vi.clearAllMocks()
  imageGenMock.mockResolvedValue(imageOk())
  geminiImageGenMock.mockResolvedValue(imageOk())
  seedreamMock.mockResolvedValue({ tempUrl: 'https://cdn.example/out.png' })
  maskMock.mockImplementation(async (bytes: Buffer, mimeType: string) =>
    ({ bytes, mimeType, facesDetected: 0, facesMasked: 0 }))
  describeMock.mockResolvedValue({
    summary: 'STYLE, DESCRIBED — this is what to take from the STYLE reference:\n- Palette: #E8452C',
    palette: ['#E8452C'], typography: '', composition: '', treatment: '',
    excludedSubjects: ['Petronas Towers'],
  })
  safeFetchMock.mockImplementation(async () =>
    new Response(new Uint8Array(Buffer.from(PNG_B64, 'base64')) as unknown as BodyInit, {
      headers: { 'content-type': 'image/png' },
    }),
  )
})

const modelOf = (call: unknown[]) => (call[1] as { model?: string }).model

describe('the ladder picks GPT Image 2.5 Flare first', () => {
  it('uses GPT Image 2.5 Flare and records it', async () => {
    const result = await generateGraphicImage({ prompt: 'a doodle' })
    expect(result.model).toBe('gpt-image-2.5-flare')
    expect(result.fellBackFrom).toEqual([])
    // ENG-806 — one painted rung, with its time; no references were given, so that step is ~0.
    expect(result.timings).toEqual({ referencesMs: expect.any(Number), rungs: [{ model: 'gpt-image-2.5-flare', ms: expect.any(Number), outcome: 'painted' }] })
    expect(modelOf(imageGenMock.mock.calls[0])).toBe(GPT_IMAGE_25_FLARE_OPENROUTER_MODEL)
    expect(seedreamMock).not.toHaveBeenCalled()
  })

  it('returns real decoded bytes, not the base64 string', async () => {
    const result = await generateGraphicImage({ prompt: 'a doodle' })
    expect(Buffer.isBuffer(result.bytes)).toBe(true)
    // PNG magic bytes.
    expect(result.bytes[0]).toBe(0x89)
    expect(result.bytes[1]).toBe(0x50)
  })
})

describe('an explicit model choice is exclusive', () => {
  it.each([
    ['gpt-image-2.5-flare', GPT_IMAGE_25_FLARE_OPENROUTER_MODEL],
    ['gpt-image-2.5-sunburst', GPT_IMAGE_25_SUNBURST_OPENROUTER_MODEL],
  ] as const)('routes %s exclusively to its OpenRouter slug', async (model, providerModel) => {
    const result = await generateGraphicImage({ prompt: 'a doodle', model })

    expect(result.model).toBe(model)
    expect(modelOf(imageGenMock.mock.calls[0])).toBe(providerModel)
    expect(geminiImageGenMock).not.toHaveBeenCalled()
    expect(seedreamMock).not.toHaveBeenCalled()
  })

  it('runs only Nano Banana Pro when selected', async () => {
    const result = await generateGraphicImage({ prompt: 'a doodle', model: 'nano-banana-pro' })
    expect(result.model).toBe('nano-banana-pro')
    expect(geminiImageGenMock).toHaveBeenCalledTimes(1)
    expect(imageGenMock).not.toHaveBeenCalled()
    expect(seedreamMock).not.toHaveBeenCalled()
  })

  it('does not silently fall back when the selected model fails', async () => {
    imageGenMock.mockRejectedValue(new Error('selected provider timeout'))
    await expect(generateGraphicImage({ prompt: 'a doodle', model: 'gpt-image-2.5-flare' }))
      .rejects.toThrow('Selected image model gpt-image-2.5-flare failed: selected provider timeout')
    expect(imageGenMock).toHaveBeenCalledTimes(1)
    expect(seedreamMock).not.toHaveBeenCalled()
  })

  it('gives an explicitly selected GPT model the full safe rung allocation', async () => {
    await generateGraphicImage({ prompt: 'a doodle', model: 'gpt-image-2.5-flare', budgetMs: 65_000 })
    const opts = imageGenMock.mock.calls[0][1] as { timeoutMs?: number }
    expect(opts.timeoutMs).toBeGreaterThanOrEqual(64_000)
    expect(opts.timeoutMs).toBeLessThanOrEqual(65_000)
  })

  it('allows selected GPT Image 2.5 Flare the adaptive 180s foreground window', async () => {
    await generateGraphicImage({ prompt: 'a doodle', model: 'gpt-image-2.5-flare', budgetMs: 180_000 })
    const opts = imageGenMock.mock.calls[0][1] as { timeoutMs?: number }
    expect(opts.timeoutMs).toBeGreaterThanOrEqual(179_000)
    expect(opts.timeoutMs).toBeLessThanOrEqual(180_000)
  })

  // Pinned at a budget a REAL caller supplies (render-html-carousel and the clean-plate path both
  // pass 150_000), not at one only this test provides. A ceiling asserted above every caller's
  // budget proves nothing about production: the ladder takes the smaller of the two.
  it('caps selected Nano Banana Pro at its 180s provider window', async () => {
    await generateGraphicImage({ prompt: 'a doodle', model: 'nano-banana-pro', budgetMs: 300_000 })
    const opts = geminiImageGenMock.mock.calls[0][1] as { timeoutMs?: number }
    expect(opts.timeoutMs).toBe(180_000)
  })

  it('gives selected Nano Banana Pro the whole caller budget when it is under the cap', async () => {
    await generateGraphicImage({ prompt: 'a doodle', model: 'nano-banana-pro', budgetMs: 150_000 })
    const opts = geminiImageGenMock.mock.calls[0][1] as { timeoutMs?: number }
    expect(opts.timeoutMs).toBeGreaterThanOrEqual(149_000)
    expect(opts.timeoutMs).toBeLessThanOrEqual(150_000)
  })

  it('runs Seedream directly when selected', async () => {
    const result = await generateGraphicImage({ prompt: 'a doodle', model: 'seedream' })
    expect(result.model).toBe('seedream')
    expect(imageGenMock).not.toHaveBeenCalled()
    expect(seedreamMock).toHaveBeenCalledTimes(1)
  })
})

/**
 * ENG-616 — the availability ladder has to be RUNNABLE inside one slide's window: a fallback rung
 * that always finds the budget spent is a comment, not a fallback.
 */
describe('a fallback rung gets a real share of the budget (ENG-616)', () => {
  it('the primary keeps its full cap when the budget carries the fallback’s reserve', async () => {
    // 180 s cap + 45 s reserve: the primary is not shortened to make room.
    await generateGraphicImage({ prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: ['nano-banana-pro'], budgetMs: 225_000 })
    const opts = imageGenMock.mock.calls[0][1] as { timeoutMs?: number }
    expect(opts.timeoutMs).toBeGreaterThanOrEqual(179_000)
    expect(opts.timeoutMs).toBeLessThanOrEqual(180_000)
  })

  it('after the primary times out, the fallback RUNS — it is not "skipped: out of time budget"', async () => {
    // The primary spends its whole rung and fails; what is left is the reserve, and the reserve
    // is enough to start a rung (the old floor-only reservation left ~20 s, then skipped it).
    vi.useFakeTimers()
    try {
      imageGenMock.mockImplementation(async (_p: unknown, o: { timeoutMs?: number }) => {
        await vi.advanceTimersByTimeAsync(o.timeoutMs ?? 0)
        throw new Error('OpenRouter timed out')
      })
      // The budget is the carousel PLAN's, so the plan's `cap + reserve` and the ladder's derived
      // reserve are pinned against each other here, not by construction.
      const plan = carouselAiSlidePlan(5, 'gpt-image-2.5-flare', { windowMs: 240_000 })
      expect(plan.fallbackModels).toEqual(['nano-banana-pro'])
      const result = await generateGraphicImage({
        prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: plan.fallbackModels, budgetMs: plan.budgetMs,
      })
      expect(result.model).toBe('nano-banana-pro')
      expect(result.fellBackFrom).toEqual([{ model: 'gpt-image-2.5-flare', error: 'OpenRouter timed out' }])
      const nanoOpts = geminiImageGenMock.mock.calls[0][1] as { timeoutMs?: number }
      expect(nanoOpts.timeoutMs).toBeGreaterThanOrEqual(44_000)
      // ENG-806 — each rung it reached, in order, with its time: the primary spent its window.
      expect(result.timings?.rungs.map((rung) => [rung.model, rung.outcome])).toEqual([
        ['gpt-image-2.5-flare', 'failed'],
        ['nano-banana-pro', 'painted'],
      ])
      expect(result.timings!.rungs[0].ms).toBeGreaterThanOrEqual(plan.budgetMs - 60_000)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a Seedream rung takes a share too, not the whole remainder — the rung after it still runs', async () => {
    // The bug: the Seedream rung bound itself to `remainingMs()` whole, so a hang consumed the
    // entire budget and the rung after it was 'skipped: out of time budget'. A hang to the
    // deadline — not an instant rejection, which left the remainder untouched on main too.
    vi.useFakeTimers()
    try {
      seedreamMock.mockImplementation(() => new Promise(() => {}))
      const pending = generateGraphicImage({
        prompt: 'a doodle', model: 'seedream', fallbackModels: ['nano-banana-pro'], budgetMs: 195_000,
      })
      // Its share is 195 − 45 = 150 s (its selected ceiling); past that, the deadline fires.
      await vi.advanceTimersByTimeAsync(151_000)
      const result = await pending
      expect(result.model).toBe('nano-banana-pro')
      expect(result.fellBackFrom).toEqual([{ model: 'seedream', error: 'seedream exceeded the image budget' }])
      const nanoOpts = geminiImageGenMock.mock.calls[0][1] as { timeoutMs?: number }
      expect(nanoOpts.timeoutMs).toBeGreaterThanOrEqual(43_000)
    } finally {
      vi.useRealTimers()
    }
  })

  it('the auto ladder’s primary under a small budget is exactly what it was — the reserve is the caller’s, not the ladder’s', async () => {
    // body-images passes ~90 s to `auto`; a 45 s reservation per later rung would have left GPT 1 s.
    await generateGraphicImage({ prompt: 'a doodle', model: 'auto', budgetMs: 90_000 })
    const opts = imageGenMock.mock.calls[0][1] as { timeoutMs?: number }
    expect(opts.timeoutMs).toBeGreaterThanOrEqual(44_000)
    expect(opts.timeoutMs).toBeLessThanOrEqual(45_000)
  })

  it('the LAST rung takes its model’s own ceiling, not the bounded middle-rung share', async () => {
    // A primary that fails in an instant leaves almost the whole budget; the fallback may use it.
    imageGenMock.mockRejectedValueOnce(new Error('OpenRouter 502'))
    await generateGraphicImage({ prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: ['gpt-image-2.5-sunburst'], budgetMs: 225_000 })
    const fallbackOpts = imageGenMock.mock.calls[1][1] as { timeoutMs?: number; model?: string }
    expect(fallbackOpts.timeoutMs).toBeGreaterThanOrEqual(179_000)
    expect(fallbackOpts.timeoutMs).toBeLessThanOrEqual(180_000)
  })

  it('the auto ladder’s terminal Seedream rung takes the remainder, not the 45 s middle-rung cap', async () => {
    // Seedream's deadline is a race, not a parameter: hang it, and watch WHEN the ladder gives up.
    vi.useFakeTimers()
    try {
      imageGenMock.mockRejectedValue(new Error('OpenRouter 502'))
      geminiImageGenMock.mockRejectedValue(new Error('Gemini 503'))
      seedreamMock.mockImplementation(() => new Promise(() => {}))
      let settled = false
      const pending = generateGraphicImage({ prompt: 'a doodle', model: 'auto', budgetMs: 210_000 })
        .catch((e: unknown) => e)
        .finally(() => { settled = true })
      // Past a 45 s cap it would already have failed; it has not.
      await vi.advanceTimersByTimeAsync(60_000)
      expect(settled).toBe(false)
      // At the ladder's remainder it does.
      await vi.advanceTimersByTimeAsync(160_000)
      const failure = await pending
      expect(settled).toBe(true)
      expect(failure).toBeInstanceOf(GraphicLadderExhaustedError)
      expect((failure as GraphicLadderExhaustedError).fellBackFrom.at(-1)).toEqual({ model: 'seedream', error: 'seedream exceeded the image budget' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('a hung reference stage is bounded by the rung’s window — it cannot spend the whole ladder before a rung is judged', async () => {
    vi.useFakeTimers()
    try {
      // The vision describer hangs (an OpenRouter outage); the reference stage would never finish.
      describeMock.mockImplementation(() => new Promise(() => {}))
      const pending = generateGraphicImage({
        prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: ['nano-banana-pro'], budgetMs: 225_000,
        referenceImageUrls: ['https://refs.example/a.png'], referenceLabels: ['style'], describeStyleReferences: true,
      }).catch((e: unknown) => e)
      // GPT's window is 180 s; past it the rung fails on its references, and Nano waits within ITS window.
      await vi.advanceTimersByTimeAsync(181_000)
      await vi.advanceTimersByTimeAsync(46_000)
      const failure = await pending
      expect(failure).toBeInstanceOf(GraphicLadderExhaustedError)
      expect((failure as GraphicLadderExhaustedError).fellBackFrom).toEqual([
        { model: 'gpt-image-2.5-flare', error: 'gpt-image-2.5-flare references exceeded the image budget' },
        { model: 'nano-banana-pro', error: 'nano-banana-pro references exceeded the image budget' },
      ])
      // The inlining was started ONCE for both rungs.
      expect(describeMock).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('ENG-2060 — a one-rung slide paints with the references that are ready while one real attempt is left, not after its whole budget', async () => {
    // Production 12 Nov: one style reference's description hung; the slide waited 180 s and went to the template.
    vi.useFakeTimers()
    try {
      describeMock
        .mockImplementationOnce(() => new Promise(() => {}))
        .mockResolvedValue({ summary: 'DECK ANCHOR, DESCRIBED', palette: [], typography: '', composition: '', treatment: '', excludedSubjects: [] })
      const pending = generateGraphicImage({
        prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: [], budgetMs: 180_000,
        referenceImageUrls: ['https://refs.example/style.png', 'https://refs.example/anchor.png', 'https://refs.example/story.png'],
        referenceLabels: ['style', 'style', 'content'], describeStyleReferences: true,
      })
      // Not before one real attempt's worth of time is all that is left.
      await vi.advanceTimersByTimeAsync(130_000)
      expect(imageGenMock).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(6_000)
      const result = await pending
      expect(result.model).toBe('gpt-image-2.5-flare')
      expect(result.referenceTrace.find((entry) => entry.index === 0)).toMatchObject({ status: 'dropped', reason: 'reference_deadline' })
      expect(result.referenceTrace.filter((entry) => entry.status === 'loaded').map((entry) => entry.index)).toEqual([1, 2])
      const gpt = imageGenMock.mock.calls[0][1] as { timeoutMs?: number; referenceImageBase64s?: unknown[] }
      expect(gpt.timeoutMs).toBeGreaterThanOrEqual(44_000)
      // The prompt says which of its references the two attached images are.
      expect(JSON.stringify(imageGenMock.mock.calls[0])).toContain('image 1 is Reference 2 (style); image 2 is Reference 3 (content)')
    } finally {
      vi.useRealTimers()
    }
  })

  it('ENG-2060 (review) — a style reference that lands after the cut point is still taken: the cut is checked again', async () => {
    vi.useFakeTimers()
    try {
      describeMock
        .mockImplementationOnce(() => new Promise(() => {}))
        .mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({
          summary: 'DECK ANCHOR, DESCRIBED', palette: [], typography: '', composition: '', treatment: '', excludedSubjects: [],
        }), 140_000)))
      const pending = generateGraphicImage({
        prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: [], budgetMs: 180_000,
        referenceImageUrls: ['https://refs.example/style.png', 'https://refs.example/anchor.png', 'https://refs.example/story.png'],
        referenceLabels: ['style', 'style', 'content'], describeStyleReferences: true,
      })
      await vi.advanceTimersByTimeAsync(138_000)
      expect(imageGenMock).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(4_000)
      const result = await pending
      expect(result.model).toBe('gpt-image-2.5-flare')
      expect(result.referenceTrace.filter((entry) => entry.status === 'loaded').map((entry) => entry.index)).toEqual([1, 2])
    } finally {
      vi.useRealTimers()
    }
  })

  it('ENG-2060 (review) — never paints without the slide\'s own LAYOUT reference or its brand mark', async () => {
    vi.useFakeTimers()
    try {
      // The layout reference's description hangs; the deck anchor (style) is ready.
      describeMock
        .mockImplementationOnce(() => new Promise(() => {}))
        .mockResolvedValue({ summary: 'DECK ANCHOR, DESCRIBED', palette: [], typography: '', composition: '', treatment: '', excludedSubjects: [] })
      const pending = generateGraphicImage({
        prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: [], budgetMs: 180_000,
        referenceImageUrls: ['https://refs.example/layout.png', 'https://refs.example/anchor.png', 'https://refs.example/story.png'],
        referenceLabels: ['layout', 'style', 'content'], describeStyleReferences: true,
      }).catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(181_000)
      expect(String(await pending)).toContain('references exceeded the image budget')
      expect(imageGenMock).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('ENG-2060 (review) — a rung with a later rung behind it waits its window, as before (no cut)', async () => {
    vi.useFakeTimers()
    try {
      describeMock
        .mockImplementationOnce(() => new Promise(() => {}))
        .mockResolvedValue({ summary: 'DECK ANCHOR, DESCRIBED', palette: [], typography: '', composition: '', treatment: '', excludedSubjects: [] })
      const pending = generateGraphicImage({
        prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: ['nano-banana-pro'], budgetMs: 225_000,
        referenceImageUrls: ['https://refs.example/style.png', 'https://refs.example/anchor.png', 'https://refs.example/story.png'],
        referenceLabels: ['style', 'style', 'content'], describeStyleReferences: true,
      }).catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(170_000)
      // GPT never painted with a partial set; it waited its window.
      expect(imageGenMock).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(60_000)
      await pending
    } finally {
      vi.useRealTimers()
    }
  })

  it('ENG-2060 — with no style reference ready, the rung still waits its whole window, as before', async () => {
    vi.useFakeTimers()
    try {
      describeMock.mockImplementation(() => new Promise(() => {}))
      const pending = generateGraphicImage({
        prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: [], budgetMs: 180_000,
        referenceImageUrls: ['https://refs.example/style.png', 'https://refs.example/story.png'],
        referenceLabels: ['style', 'content'], describeStyleReferences: true,
      }).catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(181_000)
      const failure = await pending
      expect(String(failure)).toContain('gpt-image-2.5-flare references exceeded the image budget')
      expect(imageGenMock).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('ENG-2244 — the full set misses its share: the slide paints from the reduced set, prepared again without descriptions', async () => {
    vi.useFakeTimers()
    try {
      // Every style description hangs (a vision outage): the full set is never ready, and the
      // ENG-2060 cut has no described style reference to paint with.
      describeMock.mockImplementation(() => new Promise(() => {}))
      const pending = generateGraphicImage({
        prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: [], budgetMs: 180_000,
        referenceImageUrls: ['https://refs.example/style.png', 'https://refs.example/anchor.png', 'https://refs.example/story.png', 'https://refs.example/body.png'],
        referenceLabels: ['style', 'style', 'content', 'style'], describeStyleReferences: true,
        reducedReferences: { indexes: [0, 1, 2] },
        referenceCache: createReferenceLoadCache(),
      })
      // Not before one real attempt's worth of time is all that is left.
      await vi.advanceTimersByTimeAsync(130_000)
      expect(imageGenMock).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(6_000)
      const result = await pending
      expect(result.model).toBe('gpt-image-2.5-flare')
      expect(result.referencesReduced).toEqual({ from: 4, to: 3 })
      expect(result.referenceTrace.map((entry) => [entry.index, entry.status, entry.reason ?? null])).toEqual([
        [0, 'loaded', null], [1, 'loaded', null], [2, 'loaded', null], [3, 'dropped', 'reference_reduced'],
      ])
      // The retry described nothing: the three describe calls are the full set's own.
      expect(describeMock).toHaveBeenCalledTimes(3)
      // The retry was face-scanned all the same (the full set's two style scans, then the retry's two).
      expect(maskMock).toHaveBeenCalledTimes(5)
      // Its references came from the render's cache: each URL was fetched once.
      expect(safeFetchMock.mock.calls.filter((call) => String(call[0]).startsWith('https://refs.example/'))).toHaveLength(4)
      const gpt = imageGenMock.mock.calls[0][1] as { timeoutMs?: number; referenceImageBase64s?: unknown[] }
      expect(gpt.referenceImageBase64s).toHaveLength(3)
      expect(gpt.timeoutMs).toBeGreaterThanOrEqual(43_000)
      expect(JSON.stringify(imageGenMock.mock.calls[0])).toContain('Reference 4 (style) could not be attached')
    } finally {
      vi.useRealTimers()
    }
  })

  it('ENG-2244 (review) — the retry starts early enough that a several-second face scan does not eat the paint\'s window', async () => {
    vi.useFakeTimers()
    try {
      describeMock.mockImplementation(() => new Promise(() => {}))
      // Every face scan takes 6 s: the full set's (stuck behind its descriptions anyway) and the retry's.
      maskMock.mockImplementation((bytes: Buffer, mimeType: string) => new Promise((resolve) => setTimeout(() => resolve({ bytes, mimeType, facesDetected: 0, facesMasked: 0 }), 6_000)))
      const pending = generateGraphicImage({
        prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: [], budgetMs: 180_000,
        referenceImageUrls: ['https://refs.example/style.png', 'https://refs.example/anchor.png', 'https://refs.example/story.png'],
        referenceLabels: ['style', 'style', 'content'], describeStyleReferences: true,
        reducedReferences: { indexes: [0, 1, 2] },
      })
      await vi.advanceTimersByTimeAsync(119_000)
      expect(maskMock).toHaveBeenCalledTimes(2)
      // 15 s before the cut point, the retry's own scans start…
      await vi.advanceTimersByTimeAsync(2_000)
      expect(maskMock).toHaveBeenCalledTimes(4)
      // …and the slide still paints AT the cut point, with one whole attempt's window.
      await vi.advanceTimersByTimeAsync(15_000)
      const result = await pending
      expect(result.referencesReduced).toEqual({ from: 3, to: 3 })
      const gpt = imageGenMock.mock.calls[0][1] as { timeoutMs?: number }
      expect(gpt.timeoutMs).toBeGreaterThanOrEqual(44_000)
      // The retry asked for its own short scan, never only the shared one.
      expect(maskMock.mock.calls.slice(2).every((call) => (call[3] as { ownAttempt?: { timeoutMs: number } })?.ownAttempt?.timeoutMs === 12_000)).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('ENG-2244 (review) — a retry whose own scan does not answer leaves that reference out, never painted unscanned', async () => {
    vi.useFakeTimers()
    try {
      describeMock.mockImplementation(() => new Promise(() => {}))
      // The full set's scans answer; the retry's own scan of the STYLE hangs, the anchor's answers.
      maskMock.mockImplementation(async (bytes: Buffer, mimeType: string, _attribution: unknown, options?: { ownAttempt?: unknown }) => {
        if (options?.ownAttempt && bytes.length > 0 && maskMock.mock.calls.filter((call) => call[3]).length === 1) return new Promise(() => {})
        return { bytes, mimeType, facesDetected: 0, facesMasked: 0 }
      })
      const pending = generateGraphicImage({
        prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: [], budgetMs: 180_000,
        referenceImageUrls: ['https://refs.example/style.png', 'https://refs.example/anchor.png', 'https://refs.example/story.png'],
        referenceLabels: ['style', 'style', 'content'], describeStyleReferences: true,
        reducedReferences: { indexes: [0, 1, 2] },
      })
      await vi.advanceTimersByTimeAsync(136_000)
      const result = await pending
      expect(result.referencesReduced).toEqual({ from: 3, to: 2 })
      const unscanned = result.referenceTrace.find((entry) => entry.status === 'dropped')
      expect(unscanned).toMatchObject({ reason: 'reference_deadline', faceScanFailed: true })
      expect((imageGenMock.mock.calls[0][1] as { referenceImageBase64s?: unknown[] }).referenceImageBase64s).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('ENG-2244 (review 2) — a reduced set without its story picture loaded never paints: the template is right then', async () => {
    vi.useFakeTimers()
    try {
      describeMock.mockImplementation(() => new Promise(() => {}))
      safeFetchMock.mockImplementation(async (url: unknown) => (String(url).includes('story')
        ? new Response('nope', { status: 503 })
        : new Response(new Uint8Array(Buffer.from(PNG_B64, 'base64')) as unknown as BodyInit, { headers: { 'content-type': 'image/png' } })))
      const pending = generateGraphicImage({
        prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: [], budgetMs: 180_000,
        referenceImageUrls: ['https://refs.example/style.png', 'https://refs.example/story.png'],
        referenceLabels: ['style', 'content'], describeStyleReferences: true,
        reducedReferences: { indexes: [0, 1] },
      }).catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(181_000)
      expect(String(await pending)).toContain('references exceeded the image budget')
      expect(imageGenMock).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('ENG-2244 (review 2) — a pre-keyed window served only by the prewarm is never fetched by the retry', async () => {
    vi.useFakeTimers()
    try {
      const WINDOW = 'prekeyed-window://slide-2'
      const windowPrepared = { image: { base64: PNG_B64, mimeType: 'image/png' }, trace: { index: 0, status: 'loaded' as const, facesDetected: 0, facesMasked: 0 } }
      const prewarm = {
        warm: () => {},
        take: (url: string) => (url === WINDOW ? Promise.resolve(windowPrepared) : undefined),
        snapshot: () => ({ references: 0, startedAt: null, finishedAt: null }),
        servesOnly: (url: string) => url === WINDOW,
      }
      const pending = generateGraphicImage({
        prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: [], budgetMs: 180_000,
        referenceImageUrls: [WINDOW, 'https://refs.example/story.png'], referenceLabels: ['style', 'content'],
        describeStyleReferences: true, referencePrewarm: prewarm,
        reducedReferences: { indexes: [0, 1] }, fullReferencesDelayMs: 180_000,
      })
      await vi.advanceTimersByTimeAsync(136_000)
      const result = await pending
      expect(result.referencesReduced).toEqual({ from: 2, to: 2 })
      expect(safeFetchMock.mock.calls.some((call) => String(call[0]) === WINDOW)).toBe(false)
      expect(maskMock).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('ENG-2244 (review 2) — an own attempt that failed waits for a warm-up still running, and takes it when it works', async () => {
    vi.useFakeTimers()
    try {
      const STYLE = 'https://refs.example/warm-style.png'
      // The retry's own scan fails at once; the warm-up of the same reference answers 8 s after it is asked.
      maskMock.mockImplementation(async (bytes: Buffer, mimeType: string, _a: unknown, options?: { ownAttempt?: unknown }) =>
        (options?.ownAttempt ? { bytes, mimeType, facesDetected: 0, facesMasked: 0, detectionFailed: true } : { bytes, mimeType, facesDetected: 0, facesMasked: 0 }))
      const warmPrepared = { image: { base64: PNG_B64, mimeType: 'image/png' }, trace: { index: 0, label: 'style', status: 'loaded' as const, facesDetected: 0, facesMasked: 0 } }
      const prewarm = {
        warm: () => {},
        take: (url: string) => (url === STYLE ? new Promise<typeof warmPrepared>((resolve) => setTimeout(() => resolve(warmPrepared), 8_000)) : undefined),
        snapshot: () => ({ references: 0, startedAt: null, finishedAt: null }),
      }
      const pending = generateGraphicImage({
        prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: [], budgetMs: 180_000,
        referenceImageUrls: [STYLE, 'https://refs.example/story.png'], referenceLabels: ['style', 'content'],
        describeStyleReferences: true, referencePrewarm: prewarm,
        reducedReferences: { indexes: [0, 1] }, fullReferencesDelayMs: 180_000,
      })
      await vi.advanceTimersByTimeAsync(136_000)
      const result = await pending
      expect(result.referencesReduced).toEqual({ from: 2, to: 2 })
      expect(result.referenceTrace[0]).toMatchObject({ index: 0, status: 'loaded' })
      expect(result.referenceTrace[0].faceScanFailed).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('ENG-2244 (review 2) — a short first-rung window never starts the retry at once', async () => {
    vi.useFakeTimers()
    try {
      describeMock.mockImplementation(() => new Promise(() => {}))
      // Three rungs on 50 s: the first rung's window is 10 s, shorter than the retry's own 15 s, and it
      // is two rungs from the last — it never starts the retry.
      const pending = generateGraphicImage({
        prompt: 'a doodle', model: 'auto', budgetMs: 50_000,
        referenceImageUrls: ['https://refs.example/style.png'], referenceLabels: ['style'], describeStyleReferences: true,
        reducedReferences: { indexes: [0] },
      }).catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(maskMock.mock.calls.filter((call) => call[3])).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(200_000)
      await pending
    } finally {
      vi.useRealTimers()
    }
  })

  it('ENG-2244 — the ready full set (the ENG-2060 cut) is still preferred over the reduced set', async () => {
    vi.useFakeTimers()
    try {
      describeMock
        .mockImplementationOnce(() => new Promise(() => {}))
        .mockResolvedValue({ summary: 'DECK ANCHOR, DESCRIBED', palette: [], typography: '', composition: '', treatment: '', excludedSubjects: [] })
      const pending = generateGraphicImage({
        prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: [], budgetMs: 180_000,
        referenceImageUrls: ['https://refs.example/style.png', 'https://refs.example/anchor.png', 'https://refs.example/story.png'],
        referenceLabels: ['style', 'style', 'content'], describeStyleReferences: true,
        reducedReferences: { indexes: [0, 1, 2] },
      })
      await vi.advanceTimersByTimeAsync(136_000)
      const result = await pending
      expect(result.referencesReduced).toBeUndefined()
      expect(result.referenceTrace.find((entry) => entry.index === 0)).toMatchObject({ status: 'dropped', reason: 'reference_deadline' })
      expect(describeMock).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('ENG-2244 — a reduced set that cannot be prepared either fails as before, and the failure says how long the references ran', async () => {
    vi.useFakeTimers()
    try {
      describeMock.mockImplementation(() => new Promise(() => {}))
      // The face scan hangs too: the retry has no style reference to paint with.
      maskMock.mockImplementation(() => new Promise(() => {}))
      const pending = generateGraphicImage({
        prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: [], budgetMs: 180_000,
        referenceImageUrls: ['https://refs.example/style.png', 'https://refs.example/story.png'],
        referenceLabels: ['style', 'content'], describeStyleReferences: true,
        reducedReferences: { indexes: [0, 1] },
      }).catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(181_000)
      const failure = await pending
      expect(String(failure)).toContain('Selected image model gpt-image-2.5-flare failed: gpt-image-2.5-flare references exceeded the image budget')
      expect(imageGenMock).not.toHaveBeenCalled()
      const report = graphicLadderReportOf(failure)
      expect(report?.timings).toEqual({ referencesMs: null, rungs: [{ model: 'gpt-image-2.5-flare', ms: expect.any(Number), outcome: 'failed' }] })
      expect(report?.referencesUnfinishedAfterMs).toBeGreaterThanOrEqual(179_000)
      expect(report?.referencesReduced).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('ENG-2244 — the staging switch delays the full set, so the reduced retry paints', async () => {
    vi.useFakeTimers()
    try {
      const pending = generateGraphicImage({
        prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: [], budgetMs: 180_000,
        referenceImageUrls: ['https://refs.example/style.png', 'https://refs.example/story.png'],
        referenceLabels: ['style', 'content'], describeStyleReferences: true,
        reducedReferences: { indexes: [0, 1] },
        fullReferencesDelayMs: 180_000,
      })
      await vi.advanceTimersByTimeAsync(119_000)
      // Nothing was prepared yet: the full set has not started, and the retry waits for its time.
      expect(safeFetchMock).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(17_000)
      const result = await pending
      expect(result.referencesReduced).toEqual({ from: 2, to: 2 })
      expect(result.referenceTrace.every((entry) => entry.status === 'loaded' && !entry.styleDescribed)).toBe(true)
      expect(describeMock).not.toHaveBeenCalled()
      expect(result.timings?.referencesMs).toBeGreaterThanOrEqual(134_000)
      // Review — once the ladder answered, the delayed full set never starts (no paid call after it).
      const fetched = safeFetchMock.mock.calls.length
      await vi.advanceTimersByTimeAsync(200_000)
      expect(safeFetchMock.mock.calls.length).toBe(fetched)
      expect(maskMock).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a slow-but-healthy reference stage does not evict a rung the ladder still has room for', async () => {
    // Round-11 finding: bounding the reference wait by the rung's PROVIDER cap (45 s for auto's
    // GPT) evicted GPT when references took 50 s, although the ladder had 160 s left for it.
    vi.useFakeTimers()
    try {
      describeMock.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({
        summary: 'STYLE, DESCRIBED', palette: [], typography: '', composition: '', treatment: '', excludedSubjects: [],
      }), 50_000)))
      const pending = generateGraphicImage({
        prompt: 'a doodle', model: 'auto', budgetMs: 210_000,
        referenceImageUrls: ['https://refs.example/a.png'], referenceLabels: ['style'], describeStyleReferences: true,
      })
      await vi.advanceTimersByTimeAsync(51_000)
      const result = await pending
      expect(result.model).toBe('gpt-image-2.5-flare')
      expect(result.fellBackFrom).toEqual([])
      const gpt = imageGenMock.mock.calls[0][1] as { timeoutMs?: number }
      expect(gpt.timeoutMs).toBeGreaterThanOrEqual(44_000)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a Seedream primary fetches, describes and masks its references ONCE, not once per concurrent reader', async () => {
    seedreamMock.mockResolvedValue({ tempUrl: 'https://seedream.example/out.png' })
    await generateGraphicImage({
      prompt: 'a doodle', model: 'seedream-pro',
      referenceImageUrls: ['https://refs.example/a.png', 'https://refs.example/b.png'],
      referenceLabels: ['style', 'style'],
      describeStyleReferences: true,
    })
    const referenceFetches = safeFetchMock.mock.calls.filter((call) => String(call[0]).startsWith('https://refs.example/'))
    expect(referenceFetches).toHaveLength(2)
    expect(describeMock).toHaveBeenCalledTimes(2)
  })

  it('ENG-1822 — maskReferenceText blurs only the positions asked for, after the description; a failing mask leaves the reference as it was', async () => {
    seedreamMock.mockResolvedValue({ tempUrl: 'https://seedream.example/out.png' })
    const mask = vi.fn(async (bytes: Buffer, mimeType: string) => ({ bytes, mimeType, masked: 3 }))
    const result = await generateGraphicImage({
      prompt: 'a doodle', model: 'seedream-pro',
      referenceImageUrls: ['https://refs.example/a.png', 'https://refs.example/b.png'],
      referenceLabels: ['style', 'style'],
      describeStyleReferences: true,
      maskReferenceText: { indexes: [0], mask, note: 'WORDS: blurred on purpose' },
    })
    expect(String(seedreamMock.mock.calls.at(-1)?.[0] ?? JSON.stringify(seedreamMock.mock.calls.at(-1)))).toContain('WORDS: blurred on purpose')
    expect(mask).toHaveBeenCalledTimes(1)
    expect(describeMock).toHaveBeenCalledTimes(2)
    expect(result.referenceTrace.find((entry) => entry.index === 0)).toMatchObject({ textMasked: 3 })
    expect(result.referenceTrace.find((entry) => entry.index === 1)?.textMasked).toBeUndefined()

    const failing = vi.fn(async () => { throw new Error('ocr died') })
    seedreamMock.mockClear()
    const unmasked = await generateGraphicImage({
      prompt: 'a doodle', model: 'seedream-pro',
      referenceImageUrls: ['https://refs.example/a.png'], referenceLabels: ['style'],
      maskReferenceText: { indexes: [0], mask: failing, note: 'WORDS: blurred on purpose' },
    })
    expect(unmasked.referenceTrace[0]).toMatchObject({ status: 'loaded', textMaskFailed: true })
    // Nothing was blurred: the painter is not told it was.
    expect(JSON.stringify(seedreamMock.mock.calls.at(-1))).not.toContain('WORDS: blurred on purpose')
  })

  it('ENG-1903 — a cleaned reference is said before the closing note (the slide keeps its last word), and only when one really was cleaned', async () => {
    seedreamMock.mockResolvedValue({ tempUrl: 'https://seedream.example/out.png' })
    const cleaning = vi.fn(async (bytes: Buffer, mimeType: string, index: number) => ({ bytes, mimeType, masked: 0, cleaned: index === 0 ? 2 : 0 }))
    const result = await generateGraphicImage({
      prompt: 'a doodle', model: 'seedream-pro',
      referenceImageUrls: ['https://refs.example/a.png'], referenceLabels: ['style'],
      closingNote: 'LAST WORD',
      maskReferenceText: { indexes: [0], mask: cleaning, note: 'WORDS: blurred on purpose', cleanedNote: 'PICTURES: cleaned on purpose' },
    })
    expect(cleaning).toHaveBeenCalledWith(expect.any(Buffer), expect.any(String), 0)
    expect(result.referenceTrace[0]).toMatchObject({ referenceCleaned: 2 })
    const sent = JSON.stringify(seedreamMock.mock.calls.at(-1))
    expect(sent.indexOf('PICTURES: cleaned on purpose')).toBeGreaterThan(-1)
    expect(sent.indexOf('PICTURES: cleaned on purpose')).toBeLessThan(sent.indexOf('LAST WORD'))
    expect(sent).not.toContain('WORDS: blurred on purpose')

    seedreamMock.mockClear()
    const untouched = vi.fn(async (bytes: Buffer, mimeType: string) => ({ bytes, mimeType, masked: 0, cleaned: 0 }))
    await generateGraphicImage({
      prompt: 'a doodle', model: 'seedream-pro',
      referenceImageUrls: ['https://refs.example/a.png'], referenceLabels: ['style'],
      maskReferenceText: { indexes: [0], mask: untouched, cleanedNote: 'PICTURES: cleaned on purpose' },
    })
    expect(JSON.stringify(seedreamMock.mock.calls.at(-1))).not.toContain('PICTURES: cleaned on purpose')
  })

  it('the reserve is whatever the budget leaves above the primary’s ceiling, clamped between the floor and one real attempt', async () => {
    // 200 s with GPT (180 s ceiling) and a named fallback: 20 s of room → the floor; the primary
    // keeps its whole ceiling rather than being cut to make a reserve the budget never held.
    await generateGraphicImage({ prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: ['nano-banana-pro'], budgetMs: 200_000 })
    const tight = imageGenMock.mock.calls[0][1] as { timeoutMs?: number }
    expect(tight.timeoutMs).toBeGreaterThanOrEqual(179_000)
    expect(tight.timeoutMs).toBeLessThanOrEqual(180_000)
    // 300 s: 120 s of room → clamped to the 45 s attempt; the primary is still its ceiling.
    imageGenMock.mockClear()
    await generateGraphicImage({ prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: ['nano-banana-pro'], budgetMs: 300_000 })
    const roomy = imageGenMock.mock.calls[0][1] as { timeoutMs?: number }
    expect(roomy.timeoutMs).toBeGreaterThanOrEqual(179_000)
    expect(roomy.timeoutMs).toBeLessThanOrEqual(180_000)
  })

  it('a prompt given as a function is built for the rung that runs — the fallback is told ITS canvas', async () => {
    imageGenMock.mockRejectedValueOnce(new Error('OpenRouter 502'))
    const prompt = vi.fn((model: string) => `canvas for ${model}`)
    const result = await generateGraphicImage({ prompt, model: 'gpt-image-2.5-flare', fallbackModels: ['nano-banana-pro'], budgetMs: 225_000 })
    expect(result.model).toBe('nano-banana-pro')
    expect(imageGenMock.mock.calls[0][0]).toContain('canvas for gpt-image-2.5-flare')
    expect(geminiImageGenMock.mock.calls[0][0]).toContain('canvas for nano-banana-pro')
  })

  it('a budget below the primary’s ceiling reserves only the floor — the primary keeps its window, the fallback runs on a fast failure', async () => {
    // The layered carousel: 150 s with Seedream named. The budget leaves no room above GPT's
    // 180 s ceiling, so the reserve is the 20 s floor and GPT keeps the 130 s it had before
    // ENG-616 — no caller has to know the arithmetic.
    await generateGraphicImage({ prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: ['seedream'], budgetMs: 150_000 })
    const opts = imageGenMock.mock.calls[0][1] as { timeoutMs?: number }
    expect(opts.timeoutMs).toBeGreaterThanOrEqual(129_000)
    expect(opts.timeoutMs).toBeLessThanOrEqual(130_000)
    // …and a primary that fails at once still reaches Seedream with the remainder.
    imageGenMock.mockClear()
    imageGenMock.mockRejectedValueOnce(new Error('OpenRouter 502'))
    const result = await generateGraphicImage({ prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: ['seedream'], budgetMs: 150_000 })
    expect(result.model).toBe('seedream')
  })

  it('a prompt builder that throws is the caller’s error — no rung is blamed, no reference work is spent', async () => {
    const failure = await generateGraphicImage({
      prompt: () => { throw new Error('manifest entry has an unexpected role') },
      model: 'gpt-image-2.5-flare', fallbackModels: ['nano-banana-pro'], budgetMs: 225_000,
      referenceImageUrls: ['https://refs.example/a.png'], referenceLabels: ['style'],
    }).catch((e: unknown) => e)
    expect((failure as Error).message).toBe('manifest entry has an unexpected role')
    expect(failure).not.toBeInstanceOf(GraphicLadderExhaustedError)
    expect(imageGenMock).not.toHaveBeenCalled()
    expect(geminiImageGenMock).not.toHaveBeenCalled()
    expect(safeFetchMock).not.toHaveBeenCalled()
  })

  it('`auto` ignores fallbackModels, so naming them must not reserve 45 s per rung off its primary', async () => {
    // Nothing rejects the combination; had the reserve keyed on the option alone, GPT would get 90 − 90 s.
    await generateGraphicImage({ prompt: 'a doodle', model: 'auto', fallbackModels: ['seedream'], budgetMs: 90_000 })
    const opts = imageGenMock.mock.calls[0][1] as { timeoutMs?: number }
    expect(opts.timeoutMs).toBeGreaterThanOrEqual(44_000)
  })

  it('a refusal on the FALLBACK rung keeps the primary’s availability failure on the error', async () => {
    imageGenMock.mockRejectedValueOnce(new Error('OpenRouter timed out'))
    geminiImageGenMock.mockRejectedValueOnce(new Error('Request blocked by content policy'))
    const failure = await generateGraphicImage({
      prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: ['nano-banana-pro'], budgetMs: 225_000,
    }).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(GraphicModerationError)
    expect((failure as GraphicModerationError).model).toBe('nano-banana-pro')
    expect((failure as GraphicModerationError).fellBackFrom).toEqual([{ model: 'gpt-image-2.5-flare', error: 'OpenRouter timed out' }])
  })

  it('when every rung fails, the error lists each rung it reached — structurally, not only in the sentence', async () => {
    imageGenMock.mockRejectedValueOnce(new Error('OpenRouter 502'))
    geminiImageGenMock.mockRejectedValueOnce(new Error('Gemini 503'))
    const failure = await generateGraphicImage({
      prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: ['nano-banana-pro'], budgetMs: 225_000,
    }).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(GraphicLadderExhaustedError)
    expect((failure as GraphicLadderExhaustedError).fellBackFrom).toEqual([
      { model: 'gpt-image-2.5-flare', error: 'OpenRouter 502' },
      { model: 'nano-banana-pro', error: 'Gemini 503' },
    ])
    expect((failure as Error).message).toContain('gpt-image-2.5-flare (OpenRouter 502); nano-banana-pro (Gemini 503)')
  })
})

describe('an explicit primary may declare a bounded fallback', () => {
  it('uses GPT Image 2.5 Flare first and does not call Seedream when GPT succeeds', async () => {
    const result = await generateGraphicImage({
      prompt: 'a text-free carousel background',
      model: 'gpt-image-2.5-flare',
      fallbackModels: ['seedream'],
    })

    expect(result.model).toBe('gpt-image-2.5-flare')
    expect(imageGenMock).toHaveBeenCalledTimes(1)
    expect(modelOf(imageGenMock.mock.calls[0])).toBe(GPT_IMAGE_25_FLARE_OPENROUTER_MODEL)
    expect(seedreamMock).not.toHaveBeenCalled()
  })

  it('falls directly from GPT Image 2.5 Flare to Seedream and records the provider failure', async () => {
    imageGenMock.mockRejectedValue(new Error('OpenRouter unavailable'))

    const result = await generateGraphicImage({
      prompt: 'a text-free carousel background',
      model: 'gpt-image-2.5-flare',
      fallbackModels: ['seedream'],
    })

    expect(imageGenMock).toHaveBeenCalledTimes(1)
    expect(seedreamMock).toHaveBeenCalledTimes(1)
    expect(result.model).toBe('seedream')
    expect(result.fellBackFrom).toEqual([
      { model: 'gpt-image-2.5-flare', error: 'OpenRouter unavailable' },
    ])
  })

  it('does not fall back after a moderation refusal', async () => {
    imageGenMock.mockRejectedValue(new Error('Request blocked by content policy'))

    await expect(generateGraphicImage({
      prompt: 'a text-free carousel background',
      model: 'gpt-image-2.5-flare',
      fallbackModels: ['seedream'],
    })).rejects.toBeInstanceOf(GraphicModerationError)

    expect(seedreamMock).not.toHaveBeenCalled()
  })
})

describe('falling back', () => {
  it('GPT failing falls to Nano Banana Pro, and RECORDS that it did', async () => {
    imageGenMock.mockRejectedValue(new Error('502 upstream'))
    const result = await generateGraphicImage({ prompt: 'a doodle' })
    expect(result.model).toBe('nano-banana-pro')
    expect(geminiImageGenMock).toHaveBeenCalledTimes(1)
    // The failure is explainable after the fact rather than invisible.
    expect(result.fellBackFrom).toEqual([{ model: 'gpt-image-2.5-flare', error: '502 upstream' }])
  })

  it('GPT and Gemini failing falls to Seedream', async () => {
    imageGenMock.mockRejectedValue(new Error('gateway down'))
    geminiImageGenMock.mockRejectedValue(new Error('Gemini unavailable'))
    const result = await generateGraphicImage({ prompt: 'a doodle', seedreamSize: '1024x1024' })
    expect(result.model).toBe('seedream')
    expect(seedreamMock).toHaveBeenCalledTimes(1)
    expect(seedreamMock.mock.calls[0][1]).toBe('1024x1024') // its exact-pixel contract is preserved
    expect(result.fellBackFrom.map((f) => f.model)).toEqual(['gpt-image-2.5-flare', 'nano-banana-pro'])
  })

  it('all three failing raises ONE error naming all three, not a stack of unrelated messages', async () => {
    imageGenMock.mockRejectedValue(new Error('gateway down'))
    geminiImageGenMock.mockRejectedValue(new Error('Gemini unavailable'))
    seedreamMock.mockRejectedValue(new Error('ark timeout'))
    await expect(generateGraphicImage({ prompt: 'a doodle' })).rejects.toThrow(
      /gpt-image-2.5-flare[\s\S]*nano-banana-pro[\s\S]*seedream/,
    )
  })
})

describe('a moderation refusal is a verdict, not an outage', () => {
  it('stops the ladder instead of shopping the prompt to the next vendor', async () => {
    imageGenMock.mockRejectedValue(new Error('Request blocked by content policy'))
    await expect(generateGraphicImage({ prompt: 'a doodle' })).rejects.toBeInstanceOf(
      GraphicModerationError,
    )
    // Exactly one attempt: no second provider was asked to agree with a prompt the first refused.
    expect(imageGenMock).toHaveBeenCalledTimes(1)
    expect(seedreamMock).not.toHaveBeenCalled()
  })

  it('an ordinary transport failure is NOT read as moderation — the ladder still works', async () => {
    // The guard is deliberately loose, so this is the control that keeps it from swallowing outages.
    imageGenMock.mockRejectedValue(new Error('fetch failed: ECONNRESET'))
    const result = await generateGraphicImage({ prompt: 'a doodle' })
    expect(result.model).toBe('nano-banana-pro')
  })
})

describe('ENG-860 — a caller that abandons the picture', () => {
  const abandonedBy = (signal: AbortSignal) => new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason))
  })

  it('hands the GPT request its signal and tag, and says when the request goes out — after the references', async () => {
    const controller = new AbortController()
    const events: string[] = []
    describeMock.mockImplementation(async () => {
      events.push('references')
      return { summary: 'STYLE, DESCRIBED', palette: [], typography: '', composition: '', treatment: '', excludedSubjects: [] }
    })
    imageGenMock.mockImplementation(async () => {
      events.push('request')
      return imageOk()
    })
    await generateGraphicImage({
      prompt: 'a slide',
      model: 'gpt-image-2.5-flare',
      referenceImageUrls: ['https://storage.example/style.png'],
      referenceLabels: ['style'],
      describeStyleReferences: true,
      usageTag: 'carousel.paint-hedge',
      signal: controller.signal,
      onProviderCall: (model) => events.push(`call:${model}`),
    })
    expect(events).toEqual(['references', 'call:gpt-image-2.5-flare', 'request'])
    expect(imageGenMock.mock.calls[0][1]).toMatchObject({ signal: controller.signal, tag: 'carousel.paint-hedge' })
  })

  it('an abort mid-request is thrown as it is — it never walks the ladder to another model', async () => {
    const controller = new AbortController()
    imageGenMock.mockImplementation((_prompt: string, options: { signal: AbortSignal }) => abandonedBy(options.signal))
    const painting = generateGraphicImage({
      prompt: 'a slide',
      model: 'gpt-image-2.5-flare',
      fallbackModels: ['nano-banana-pro'],
      budgetMs: 225_000,
      signal: controller.signal,
    })
    await vi.waitFor(() => expect(imageGenMock).toHaveBeenCalledTimes(1))
    controller.abort(new Error('paint abandoned: the other paint of this slide was kept'))
    await expect(painting).rejects.toThrow('paint abandoned')
    expect(geminiImageGenMock).not.toHaveBeenCalled()
    expect(seedreamMock).not.toHaveBeenCalled()
  })

  it('an already-abandoned picture sends no request at all', async () => {
    const controller = new AbortController()
    controller.abort(new Error('paint abandoned'))
    await expect(generateGraphicImage({ prompt: 'a slide', model: 'gpt-image-2.5-flare', signal: controller.signal }))
      .rejects.toThrow('paint abandoned')
    expect(imageGenMock).not.toHaveBeenCalled()
  })

  it('a Nano fallback in flight is aborted too', async () => {
    const controller = new AbortController()
    imageGenMock.mockRejectedValue(new Error('502 upstream'))
    geminiImageGenMock.mockImplementation((_prompt: string, options: { signal: AbortSignal }) => abandonedBy(options.signal))
    const painting = generateGraphicImage({
      prompt: 'a slide',
      model: 'gpt-image-2.5-flare',
      fallbackModels: ['nano-banana-pro'],
      budgetMs: 225_000,
      signal: controller.signal,
    })
    await vi.waitFor(() => expect(geminiImageGenMock).toHaveBeenCalledTimes(1))
    expect(geminiImageGenMock.mock.calls[0][1]).toMatchObject({ signal: controller.signal })
    controller.abort(new Error('paint abandoned'))
    await expect(painting).rejects.toThrow('paint abandoned')
  })
})

describe('the style reference reaches whichever rung runs', () => {
  const refs = ['https://storage.example/ref-a.png']

  it('is attached to GPT Image 2.5 Flare', async () => {
    const result = await generateGraphicImage({
      prompt: 'a doodle',
      referenceImageUrls: refs,
      referenceLabels: ['layout'],
    })
    const opts = imageGenMock.mock.calls[0][1] as { referenceImageBase64s?: unknown[] }
    expect(opts.referenceImageBase64s).toHaveLength(1)
    expect(result.referenceTrace).toEqual([expect.objectContaining({
      index: 0,
      label: 'layout',
      host: 'storage.example',
      status: 'loaded',
    })])
  })

  it('is attached to the Nano Banana Pro FALLBACK too', async () => {
    // The regression this guards: while references were GPT-only, a fallback silently produced an
    // unconditioned image that looked like a successful render.
    imageGenMock.mockRejectedValue(new Error('502'))
    await generateGraphicImage({ prompt: 'a doodle', referenceImageUrls: refs })
    const opts = geminiImageGenMock.mock.calls[0][1] as { referenceImageBase64s?: unknown[] }
    expect(opts.referenceImageBase64s).toHaveLength(1)
  })

  it('is fetched ONCE and shared, so a fallback does not re-pay for the same bytes', async () => {
    imageGenMock.mockRejectedValue(new Error('502'))
    await generateGraphicImage({ prompt: 'a doodle', referenceImageUrls: refs })
    expect(safeFetchMock).toHaveBeenCalledTimes(1)
  })

  it('an unreachable reference is dropped, not fatal — a render without style beats no render', async () => {
    safeFetchMock.mockRejectedValue(new Error('404'))
    const result = await generateGraphicImage({ prompt: 'a doodle', referenceImageUrls: refs })
    expect(result.model).toBe('gpt-image-2.5-flare')
    const opts = imageGenMock.mock.calls[0][1] as { referenceImageBase64s?: unknown[] }
    expect(opts.referenceImageBase64s).toBeUndefined()
  })

  /**
   * ENG-422. Seedream used to receive `refUrls` verbatim and let BytePlus fetch them, which meant
   * this rung never ran `startInliningReferences` and therefore never ran face masking. The carousel's
   * Stage-1 content asset is pinned to Seedream, so the step that DRAWS the photograph was the one
   * step with no protection.
   *
   * BytePlus accepts a `data:` URI in the same field (probed 2026-08-31, Lite, 697 KB, 25.7s), so
   * the rung now carries the same masked bytes as every other. The original URLs must NOT appear.
   */
  it('Seedream receives the masked bytes as data URIs, never the original URLs', async () => {
    imageGenMock.mockRejectedValue(new Error('gateway down'))
    geminiImageGenMock.mockRejectedValue(new Error('Gemini unavailable'))
    const result = await generateGraphicImage({
      prompt: 'a doodle',
      referenceImageUrls: refs,
      referenceLabels: ['content'],
    })

    const sent = seedreamMock.mock.calls[0][4] as string[]
    expect(sent).toHaveLength(1)
    expect(sent[0].startsWith('data:image/')).toBe(true)
    expect(sent).not.toContain(refs[0])
    expect(result.referenceTrace).toEqual([expect.objectContaining({
      index: 0,
      label: 'content',
      host: 'storage.example',
      status: 'loaded',
    })])
  })

  /**
   * The defect this closes is not "Seedream is unmasked" but "masking depends on which provider
   * answered". A ladder that falls through mid-render must not quietly drop the safeguard, and it
   * fails over precisely when the system is under load.
   */
  it('a fallback from GPT to Seedream still masks the style reference', async () => {
    maskMock.mockResolvedValue({
      bytes: Buffer.from('masked-style-bytes'),
      mimeType: 'image/jpeg',
      facesDetected: 1,
      facesMasked: 1,
    })
    imageGenMock.mockRejectedValue(new Error('gateway down'))
    geminiImageGenMock.mockRejectedValue(new Error('Gemini unavailable'))

    const result = await generateGraphicImage({
      prompt: 'a doodle',
      referenceImageUrls: refs,
      referenceLabels: ['style'],
    })

    expect(result.model).toBe('seedream')
    expect(maskMock).toHaveBeenCalledTimes(1)
    const sent = seedreamMock.mock.calls[0][4] as string[]
    expect(sent[0]).toBe(`data:image/jpeg;base64,${Buffer.from('masked-style-bytes').toString('base64')}`)
    expect(result.referenceTrace[0]).toMatchObject({ facesMasked: 1, status: 'loaded' })
  })
})

// ═══ The time budget — the defect that reached the operator on 2026-07-26 ═══════════════════════

/**
 * Measured: GPT Image 2 RETURNED its image and the function was then killed at 300s with the result
 * in hand, twice, stranding both runs in `generating` forever. The ladder let each provider claim its
 * own most-generous default (270s x 2 retries for GPT alone) inside a turn that had already spent
 * part of the same 300s on research — so the render could not fit even when it worked.
 */
describe('the ladder cannot outlive its caller', () => {
  it('bounds the PRIMARY rung to a fraction of the budget, leaving room for the fallbacks', async () => {
    await generateGraphicImage({ prompt: 'a doodle', budgetMs: 100_000 })
    const opts = imageGenMock.mock.calls[0][1] as { timeoutMs?: number; maxRetries?: number }
    expect(opts.timeoutMs).toBeGreaterThan(0)
    expect(opts.timeoutMs).toBeLessThan(100_000) // never the whole budget
    // Retries multiply the wall clock; inside a shared turn budget that is what made 270s become 540s.
    expect(opts.maxRetries).toBe(1)
  })

  it('caps the primary rung at 45s so later providers retain viable attempts', async () => {
    await generateGraphicImage({ prompt: 'a doodle', budgetMs: 150_000 })
    const opts = imageGenMock.mock.calls[0][1] as { timeoutMs?: number }
    expect(opts.timeoutMs).toBe(45_000)
  })

  it('never lets a rung claim the provider default that caused the timeout', async () => {
    await generateGraphicImage({ prompt: 'a doodle' })
    const opts = imageGenMock.mock.calls[0][1] as { timeoutMs?: number }
    expect(opts.timeoutMs).toBeLessThan(270_000)
  })

  it('defaults to medium quality — high is GPT Image\'s slow mode and it is what timed out', async () => {
    await generateGraphicImage({ prompt: 'a doodle' })
    expect((imageGenMock.mock.calls[0][1] as { quality?: string }).quality).toBe('medium')
    // An explicit caller choice still wins.
    imageGenMock.mockClear()
    await generateGraphicImage({ prompt: 'a doodle', quality: 'high' })
    expect((imageGenMock.mock.calls[0][1] as { quality?: string }).quality).toBe('high')
  })

  it('lets a latency-sensitive caller lower only the GPT Images API resolution', async () => {
    await generateGraphicImage({ prompt: 'a doodle', resolution: '1K' })
    expect((imageGenMock.mock.calls[0][1] as { resolution?: string }).resolution).toBe('1K')

    // Nano Banana remains on Gemini's own image config and does not receive GPT's resolution knob.
    await generateGraphicImage({ prompt: 'a doodle', model: 'nano-banana-pro', resolution: '1K' })
    expect((geminiImageGenMock.mock.calls[0][1] as { resolution?: string }).resolution).toBeUndefined()
  })

  it('SKIPS a rung it cannot finish rather than starting one that will be cut off', async () => {
    // A rung begun with seconds left burns them and fails anyway — which is exactly how the measured
    // runs ended up with an image and no time left to store it.
    // A budget barely above the per-rung floor, and a first rung slow enough to spend past it.
    imageGenMock.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 1_200))
      throw new Error('502')
    })
    // Rung 1 runs and fails; rungs 2 and 3 are SKIPPED for want of budget rather than started and
    // cut off — and the skip is named, not silent.
    await expect(
      generateGraphicImage({ prompt: 'a doodle', budgetMs: 21_000 }),
    ).rejects.toThrow(/out of time budget/)
    expect(seedreamMock).not.toHaveBeenCalled()
  })
})

/**
 * ENG-422 — the role gate on face masking.
 *
 * Reproduced on prod run 86c897a4: a brand style reference carrying a real person's face was handed
 * to this function, the model drew that person, and the resulting portrait was promoted to the next
 * stage's CONTENT slot where the prompt hard-requires preserving a face exactly. The likeness can
 * only be stopped here, before the model sees it.
 *
 * Both directions are asserted. Masking a `content` reference would be its own defect — it would
 * destroy the story subject the caller is asking to preserve — so "does not mask" is a real
 * requirement, not the absence of one.
 */
describe('ENG-422 — faces are masked out of style references only', () => {
  it('masks a style reference and records the count on the trace', async () => {
    maskMock.mockResolvedValue({
      bytes: Buffer.from('masked-bytes'),
      mimeType: 'image/png',
      facesDetected: 2,
      facesMasked: 2,
    })
    const result = await generateGraphicImage({
      prompt: 'a doodle',
      referenceImageUrls: ['https://cdn.example/brand.png'],
      referenceLabels: ['style'],
    })
    expect(maskMock).toHaveBeenCalledTimes(1)
    expect(result.referenceTrace[0]).toMatchObject({
      label: 'style', status: 'loaded', facesDetected: 2, facesMasked: 2,
    })
    expect(result.referenceTrace[0].faceScanFailed).toBeUndefined()
  })

  it('leaves a content reference alone — masking the story subject would be the bug', async () => {
    const result = await generateGraphicImage({
      prompt: 'a doodle',
      referenceImageUrls: ['https://cdn.example/subject.png'],
      referenceLabels: ['content'],
    })
    expect(maskMock).not.toHaveBeenCalled()
    expect(result.referenceTrace[0].facesMasked).toBeUndefined()
  })

  it('leaves a logo and an unlabelled reference alone', async () => {
    await generateGraphicImage({
      prompt: 'a doodle',
      referenceImageUrls: ['https://cdn.example/logo.png', 'https://cdn.example/adhoc.png'],
      referenceLabels: ['logo'],
    })
    expect(maskMock).not.toHaveBeenCalled()
  })

  it('flags an unchecked reference instead of letting a zero count imply "no face"', async () => {
    maskMock.mockResolvedValue({
      bytes: Buffer.from('unchanged'),
      mimeType: 'image/png',
      facesDetected: 0,
      facesMasked: 0,
      detectionFailed: true,
    })
    const result = await generateGraphicImage({
      prompt: 'a doodle',
      referenceImageUrls: ['https://cdn.example/brand.png'],
      referenceLabels: ['style'],
    })
    expect(result.referenceTrace[0].faceScanFailed).toBe(true)
  })
})


/**
 * ENG-527 — a STYLE reference must contribute visual language, never subject matter.
 *
 * Reproduced 2026-09-04: a Merdeka collage attached as the style reference for a story about an
 * American UFC fighter put Kuala Lumpur landmarks onto the slide in 5 of 6 generations. Describing
 * the reference in words is only worth anything if the description actually reaches the model, and
 * a wiring that silently does nothing looks identical to one that works.
 */
describe('ENG-527 — the style description reaches the model, and only when asked', () => {
  const withStyleRef = {
    prompt: 'draw a slide',
    referenceImageUrls: ['https://cdn.example/style.png'],
    referenceLabels: ['style'],
  }

  it('does NOT describe by default — every other caller is unchanged', async () => {
    await generateGraphicImage(withStyleRef)
    expect(describeMock).not.toHaveBeenCalled()
    expect(imageGenMock.mock.calls[0][0]).toBe('draw a slide')
  })

  it('appends the description to the prompt the model receives', async () => {
    await generateGraphicImage({ ...withStyleRef, describeStyleReferences: true })
    const sent = imageGenMock.mock.calls[0][0] as string
    expect(sent).toContain('draw a slide')
    expect(sent).toContain('STYLE, DESCRIBED')
    expect(sent).toContain('#E8452C')
    // The caller keeps the last word on structure: the description follows, never precedes.
    expect(sent.indexOf('draw a slide')).toBeLessThan(sent.indexOf('STYLE, DESCRIBED'))
  })

  it('staging 29 Sep — a closing note has the last word, after the description; absent, the prompt is as before', async () => {
    await generateGraphicImage({ ...withStyleRef, describeStyleReferences: true, closingNote: 'THIS SLIDE\'S PICTURE IS ARTWORK' })
    const sent = imageGenMock.mock.calls[0][0] as string
    expect(sent.indexOf('STYLE, DESCRIBED')).toBeGreaterThan(sent.indexOf('draw a slide'))
    expect(sent.indexOf('THIS SLIDE\'S PICTURE IS ARTWORK')).toBeGreaterThan(sent.indexOf('#E8452C'))
    expect(sent.endsWith('THIS SLIDE\'S PICTURE IS ARTWORK')).toBe(true)
    imageGenMock.mockClear()
    // With no description it still closes the prompt.
    await generateGraphicImage({ ...withStyleRef, closingNote: 'THE LAST WORD' })
    expect(imageGenMock.mock.calls[0][0]).toBe('draw a slide\n\nTHE LAST WORD')
  })

  it('describes only style/layout roles, never content or logo', async () => {
    await generateGraphicImage({
      prompt: 'draw a slide',
      referenceImageUrls: ['https://cdn.example/content.png', 'https://cdn.example/logo.png'],
      referenceLabels: ['content', 'logo'],
      describeStyleReferences: true,
    })
    expect(describeMock).not.toHaveBeenCalled()
  })

  it('records on the trace that the reference was described', async () => {
    const r = await generateGraphicImage({ ...withStyleRef, describeStyleReferences: true })
    expect(r.referenceTrace[0]).toMatchObject({ label: 'style', styleDescribed: true })
  })

  it('carries on undescribed when the describer fails, and says so on the trace', async () => {
    describeMock.mockResolvedValue({
      summary: '', palette: [], typography: '', composition: '', treatment: '',
      excludedSubjects: [], descriptionFailed: true,
    })
    const r = await generateGraphicImage({ ...withStyleRef, describeStyleReferences: true })
    expect(imageGenMock.mock.calls[0][0]).toBe('draw a slide')
    expect(r.referenceTrace[0]).toMatchObject({ styleDescribed: false, styleDescriptionFailed: true })
  })

  it('sends the SAME described prompt to a fallback rung as to the primary', async () => {
    imageGenMock.mockRejectedValueOnce(new Error('gpt down'))
    await generateGraphicImage({
      ...withStyleRef,
      model: 'gpt-image-2.5-flare',
      fallbackModels: ['nano-banana-pro'],
      describeStyleReferences: true,
    })
    expect(geminiImageGenMock.mock.calls[0][0]).toContain('STYLE, DESCRIBED')
  })
})

describe('ENG-825 — what the ladder throws keeps the raw error, and every rung carries the job tag', () => {
  it('a single named model that fails throws the same sentence, with the rung\'s own error as `cause`', async () => {
    const raw = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
    seedreamMock.mockRejectedValue(raw)
    const error = await generateGraphicImage({ prompt: 'a doodle', model: 'seedream' }).catch((e: unknown) => e)
    expect((error as Error).message).toBe('Selected image model seedream failed: The operation was aborted due to timeout')
    expect((error as Error).cause).toBe(raw)
  })

  it('an exhausted ladder carries the LAST rung\'s raw error as `cause`; the fellBackFrom record is unchanged', async () => {
    const last = new Error('Seedream API error 503: overloaded')
    imageGenMock.mockRejectedValue(new Error('gateway down'))
    seedreamMock.mockRejectedValue(last)
    const error = await generateGraphicImage({ prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: ['seedream'] })
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(GraphicLadderExhaustedError)
    expect((error as GraphicLadderExhaustedError).cause).toBe(last)
    expect((error as GraphicLadderExhaustedError).fellBackFrom).toEqual([
      { model: 'gpt-image-2.5-flare', error: 'gateway down' },
      { model: 'seedream', error: 'Seedream API error 503: overloaded' },
    ])
  })

  it('passes `usageTag` to the GPT rung (as `tag`) and to the Seedream rung (as its meter tag)', async () => {
    imageGenMock.mockRejectedValue(new Error('gateway down'))
    await generateGraphicImage({
      prompt: 'a doodle', model: 'gpt-image-2.5-flare', fallbackModels: ['seedream'], usageTag: 'carousel.content-picture',
    })
    expect(imageGenMock.mock.calls[0][1]).toMatchObject({ tag: 'carousel.content-picture' })
    expect(seedreamMock.mock.calls[0][6]).toEqual({ tag: 'carousel.content-picture' })
  })
})

/**
 * ENG-848 — the painted carousel's story pictures moved from Seedream to GPT Image 2.5 Flare. The
 * ladder must send it exactly as the 26 Sept bake-off did (medium, 1K, 4:5 asked, the masked
 * references, one attempt), keep its meter tag, and stop on a refusal without asking anyone else.
 */
describe('ENG-848 — a story picture on GPT Image 2.5 Flare', () => {
  const storyPicture = {
    prompt: 'a text-free picture of the harbour',
    model: 'gpt-image-2.5-flare' as const,
    aspectRatio: '4:5',
    resolution: '1K' as const,
    usageTag: 'carousel.content-picture',
  }

  it('is sent as the bake-off sent it, with the content-picture meter tag', async () => {
    const result = await generateGraphicImage(storyPicture)
    expect(result.model).toBe('gpt-image-2.5-flare')
    expect(imageGenMock).toHaveBeenCalledTimes(1)
    const [prompt, options] = imageGenMock.mock.calls[0]
    expect(prompt).toBe('a text-free picture of the harbour')
    expect(options).toMatchObject({
      model: GPT_IMAGE_25_FLARE_OPENROUTER_MODEL,
      aspectRatio: '4:5',
      quality: 'medium',
      resolution: '1K',
      maxRetries: 1,
      tag: 'carousel.content-picture',
    })
    expect(seedreamMock).not.toHaveBeenCalled()
    expect(geminiImageGenMock).not.toHaveBeenCalled()
  })

  it('a moderation refusal stops the picture: no second model is asked (ENG-616)', async () => {
    imageGenMock.mockRejectedValue(new Error(
      'Failed to generate image after 1 attempts. OpenRouter Image API error: 400 - {"error":{"message":"Your request was rejected by the safety system."}}',
    ))
    const failure = await generateGraphicImage(storyPicture).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(GraphicModerationError)
    expect((failure as GraphicModerationError).model).toBe('gpt-image-2.5-flare')
    expect(imageGenMock).toHaveBeenCalledTimes(1)
    expect(seedreamMock).not.toHaveBeenCalled()
    expect(geminiImageGenMock).not.toHaveBeenCalled()
  })
})

/**
 * ENG-808 — the references are prepared at the same time, not one after another.
 *
 * Measured on prod (26 Sep, 12 painted decks): a content picture's brand references were
 * face-scanned back to back (3–22 s), and a painted slide described its style reference and THEN
 * face-scanned it (7–13 s + 3–9 s). Nothing in either needed the other's answer. What must NOT
 * change: the same calls with the same bytes, the describer still sees the UNMASKED reference, the
 * model still gets the MASKED one, and everything keeps the references' own order.
 */
describe('ENG-808 — references are prepared at the same time, and keep their order', () => {
  function deferred<T>() {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
    return { promise, resolve, reject }
  }
  const bytesResponse = (text: string) => new Response(new Uint8Array(Buffer.from(text)) as unknown as BodyInit, {
    headers: { 'content-type': 'image/png' },
  })
  const refs = ['https://refs.example/a.png', 'https://refs.example/b.png', 'https://refs.example/c.png']
  const nameOf = (url: string) => url.slice('https://refs.example/'.length, -'.png'.length)

  beforeEach(() => {
    describeMock.mockImplementation(async (bytes: Buffer) => ({
      summary: `STYLE of ${bytes.toString()}`, palette: ['#000000'], typography: 'bold', composition: '', treatment: '',
      excludedSubjects: [],
    }))
  })

  it('starts every reference before any has been answered, and keeps their order whatever order they finish in', async () => {
    const fetches = new Map<string, ReturnType<typeof deferred<Response>>>()
    safeFetchMock.mockImplementation((url: unknown) => {
      const gate = deferred<Response>()
      fetches.set(String(url), gate)
      return gate.promise
    })
    const pending = generateGraphicImage({
      prompt: 'draw a slide', model: 'gpt-image-2.5-flare',
      referenceImageUrls: refs, referenceLabels: ['style', 'content', 'style'], describeStyleReferences: true,
    })
    // One after another, the second fetch would wait for the first reference to finish.
    await vi.waitFor(() => expect(fetches.size).toBe(3))
    // Finish in REVERSE order.
    for (const url of [...refs].reverse()) {
      fetches.get(url)!.resolve(bytesResponse(`ref-${nameOf(url)}`))
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    const result = await pending

    const sent = imageGenMock.mock.calls[0][1] as { referenceImageBase64s: Array<{ base64: string }> }
    expect(sent.referenceImageBase64s.map((image) => Buffer.from(image.base64, 'base64').toString()))
      .toEqual(['ref-a', 'ref-b', 'ref-c'])
    expect(result.referenceTrace.map((entry) => [entry.index, entry.label, entry.status])).toEqual([
      [0, 'style', 'loaded'], [1, 'content', 'loaded'], [2, 'style', 'loaded'],
    ])
    const prompt = imageGenMock.mock.calls[0][0] as string
    expect(prompt.indexOf('STYLE of ref-a')).toBeGreaterThan(-1)
    expect(prompt.indexOf('STYLE of ref-a')).toBeLessThan(prompt.indexOf('STYLE of ref-c'))
    // Content is still neither described nor masked.
    expect(describeMock).toHaveBeenCalledTimes(2)
    expect(maskMock).toHaveBeenCalledTimes(2)
  })

  it('face-scans a style reference while it is still being described — the describer sees it unmasked, the model masked', async () => {
    safeFetchMock.mockImplementation(async () => bytesResponse('original'))
    const describing = deferred<unknown>()
    describeMock.mockImplementation(() => describing.promise)
    maskMock.mockImplementation(async (_bytes: Buffer, mimeType: string) =>
      ({ bytes: Buffer.from('masked'), mimeType, facesDetected: 1, facesMasked: 1 }))
    const pending = generateGraphicImage({
      prompt: 'draw a slide', model: 'gpt-image-2.5-flare',
      referenceImageUrls: ['https://refs.example/a.png'], referenceLabels: ['style'], describeStyleReferences: true,
    })
    // One after another, the scan would wait for the description.
    await vi.waitFor(() => expect(maskMock).toHaveBeenCalledTimes(1))
    expect(describeMock).toHaveBeenCalledTimes(1)
    describing.resolve({
      summary: 'STYLE, DESCRIBED — flat', palette: ['#000000'], typography: '', composition: 'centred', treatment: '',
      excludedSubjects: ['a man'],
    })
    const result = await pending

    expect((describeMock.mock.calls[0][0] as Buffer).toString()).toBe('original')
    expect((maskMock.mock.calls[0][0] as Buffer).toString()).toBe('original')
    const sent = imageGenMock.mock.calls[0][1] as { referenceImageBase64s: Array<{ base64: string }> }
    expect(Buffer.from(sent.referenceImageBase64s[0].base64, 'base64').toString()).toBe('masked')
    expect(imageGenMock.mock.calls[0][0]).toContain('STYLE, DESCRIBED — flat')
    expect(result.referenceTrace[0]).toMatchObject({ status: 'loaded', styleDescribed: true, facesDetected: 1, facesMasked: 1 })
  })

  it('a reference that fails is dropped on its own; the others load, in order', async () => {
    safeFetchMock.mockImplementation(async (url: unknown) => {
      if (String(url).endsWith('/b.png')) throw new Error('socket hang up')
      return bytesResponse(`ref-${nameOf(String(url))}`)
    })
    const result = await generateGraphicImage({
      prompt: 'draw a slide', model: 'gpt-image-2.5-flare',
      referenceImageUrls: refs, referenceLabels: ['style', 'style', 'content'],
    })
    const sent = imageGenMock.mock.calls[0][1] as { referenceImageBase64s: Array<{ base64: string }> }
    expect(sent.referenceImageBase64s.map((image) => Buffer.from(image.base64, 'base64').toString())).toEqual(['ref-a', 'ref-c'])
    expect(result.referenceTrace).toEqual([
      expect.objectContaining({ index: 0, status: 'loaded' }),
      expect.objectContaining({ index: 1, status: 'dropped', reason: 'fetch_failed' }),
      expect.objectContaining({ index: 2, status: 'loaded' }),
    ])
  })

  it('never prepares more than four at once — a fifth is dropped at the limit, as before', async () => {
    // Seedream Pro accepts ten, so five reach the inliner — which still prepares four.
    const urls = ['a', 'b', 'c', 'd', 'e'].map((name) => `https://refs.example/${name}.png`)
    const result = await generateGraphicImage({
      prompt: 'draw a slide', model: 'seedream-pro',
      referenceImageUrls: urls, referenceLabels: urls.map(() => 'content'),
    })
    expect(safeFetchMock.mock.calls.filter((call) => String(call[0]).startsWith('https://refs.example/'))).toHaveLength(4)
    expect(result.referenceTrace.at(-1)).toMatchObject({ index: 4, status: 'dropped', reason: 'reference_limit' })
  })
})

/**
 * ENG-808 — a render's references are prepared while its photo search runs, and the image calls
 * take that work instead of repeating it. What must hold: the calls happen once, the output is the
 * output preparing it in place gives, and an early failure changes nothing about the consumer.
 */
describe('ENG-808 — references prepared ahead are taken, once, with identical output', () => {
  function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((res) => { resolve = res })
    return { promise, resolve }
  }
  const bytesResponse = (text: string) => new Response(new Uint8Array(Buffer.from(text)) as unknown as BodyInit, {
    headers: { 'content-type': 'image/png' },
  })
  const STYLE = 'https://refs.example/style.png'
  const CONTENT = 'https://refs.example/content.png'
  const fetchesOf = (url: string) => safeFetchMock.mock.calls.filter((call) => String(call[0]) === url).length
  const settled = async (prewarm: ReturnType<typeof createReferencePrewarm>) => {
    await vi.waitFor(() => expect(prewarm.snapshot().finishedAt).not.toBeNull())
  }

  beforeEach(() => {
    safeFetchMock.mockImplementation(async (url: unknown) => bytesResponse(`bytes of ${String(url)}`))
    describeMock.mockImplementation(async (bytes: Buffer) => ({
      summary: `STYLE of ${bytes.toString()}`, palette: ['#000000'], typography: 'bold', composition: '', treatment: '',
      excludedSubjects: [],
    }))
    maskMock.mockImplementation(async (_bytes: Buffer, mimeType: string) =>
      ({ bytes: Buffer.from('masked style'), mimeType, facesDetected: 1, facesMasked: 1 }))
  })

  const paint = (prewarm?: ReturnType<typeof createReferencePrewarm>, styleLabel = 'style') => generateGraphicImage({
    prompt: 'draw a slide', model: 'gpt-image-2.5-flare',
    referenceImageUrls: [STYLE, CONTENT], referenceLabels: [styleLabel, 'content'], describeStyleReferences: true,
    ...(prewarm ? { referencePrewarm: prewarm } : {}),
  })
  const sentOf = (call: unknown[]) => ({
    prompt: call[0] as string,
    refs: (call[1] as { referenceImageBase64s: Array<{ base64: string; mimeType: string }> }).referenceImageBase64s,
  })

  it('two slides take one warmed reference: one fetch, one describe, one face scan — and the output of preparing it in place', async () => {
    const inPlace = await paint()
    const inPlaceSent = sentOf(imageGenMock.mock.calls[0])
    vi.clearAllMocks()
    imageGenMock.mockResolvedValue(imageOk())

    const prewarm = createReferencePrewarm()
    prewarm.warm([STYLE], 'style', { describeStyle: true })
    await settled(prewarm)
    // The second slide anchors on it as its LAYOUT reference: same preparation, its own label.
    const [first, second] = await Promise.all([paint(prewarm), paint(prewarm, 'layout')])

    expect(fetchesOf(STYLE)).toBe(1)
    expect(describeMock).toHaveBeenCalledTimes(1)
    expect(maskMock).toHaveBeenCalledTimes(1)
    // The content reference was never warmed: each slide prepares it, but ENG-2244 — from the
    // render's one load (the prewarm's cache), not a fetch of its own.
    expect(fetchesOf(CONTENT)).toBe(1)
    expect(sentOf(imageGenMock.mock.calls[0])).toEqual(inPlaceSent)
    expect(sentOf(imageGenMock.mock.calls[1])).toEqual(inPlaceSent)
    expect(first.referenceTrace).toEqual(inPlace.referenceTrace)
    expect(second.referenceTrace).toEqual([{ ...inPlace.referenceTrace[0], label: 'layout' }, inPlace.referenceTrace[1]])
  })

  it('a slide that arrives while the reference is still preparing joins it rather than starting again', async () => {
    const gate = deferred<Response>()
    safeFetchMock.mockImplementation((url: unknown) =>
      String(url) === STYLE ? gate.promise : Promise.resolve(bytesResponse(`bytes of ${String(url)}`)))
    const prewarm = createReferencePrewarm()
    prewarm.warm([STYLE], 'style', { describeStyle: true })
    const pending = paint(prewarm)
    await vi.waitFor(() => expect(fetchesOf(CONTENT)).toBe(1))
    expect(fetchesOf(STYLE)).toBe(1)
    expect(prewarm.snapshot().finishedAt).toBeNull()
    gate.resolve(bytesResponse(`bytes of ${STYLE}`))
    const result = await pending

    expect(fetchesOf(STYLE)).toBe(1)
    expect(describeMock).toHaveBeenCalledTimes(1)
    expect(result.referenceTrace[0]).toMatchObject({ index: 0, label: 'style', status: 'loaded', styleDescribed: true })
    expect(sentOf(imageGenMock.mock.calls[0]).prompt).toContain(`STYLE of bytes of ${STYLE}`)
  })

  it('an early fetch that failed is invisible: the slide prepares the reference itself, as it did before', async () => {
    safeFetchMock.mockImplementationOnce(async () => { throw new Error('socket hang up') })
    const prewarm = createReferencePrewarm()
    prewarm.warm([STYLE], 'style', { describeStyle: true })
    await settled(prewarm)

    const result = await paint(prewarm)
    expect(fetchesOf(STYLE)).toBe(2)
    expect(result.referenceTrace[0]).toMatchObject({ index: 0, status: 'loaded', styleDescribed: true })
  })

  it('an early description that failed is retried by the slide — the same single attempt it always made', async () => {
    describeMock.mockImplementationOnce(async () => ({
      summary: '', palette: [], typography: '', composition: '', treatment: '', excludedSubjects: [], descriptionFailed: true,
    }))
    const prewarm = createReferencePrewarm()
    prewarm.warm([STYLE], 'style', { describeStyle: true })
    await settled(prewarm)

    const result = await paint(prewarm)
    expect(describeMock).toHaveBeenCalledTimes(2)
    expect(result.referenceTrace[0]).toMatchObject({ status: 'loaded', styleDescribed: true })
    expect(result.referenceTrace[0].styleDescriptionFailed).toBeUndefined()
  })

  // Staging, 29 Sep: the deck anchor's one prewarm fetch failed right after its upload, and the four
  // slides that had joined it all painted without the anchor (a fifth, arriving later, loaded it).
  it('a joined preparation that fails is not the slides\' own attempt: each slide that joined makes one', async () => {
    const gate = deferred<Response>()
    let styleFetches = 0
    safeFetchMock.mockImplementation((url: unknown) => {
      if (String(url) !== STYLE) return Promise.resolve(bytesResponse(`bytes of ${String(url)}`))
      styleFetches += 1
      return styleFetches === 1 ? gate.promise : Promise.resolve(bytesResponse(`bytes of ${STYLE}`))
    })
    const prewarm = createReferencePrewarm()
    prewarm.warm([STYLE], 'style', { describeStyle: true })
    const pending = Promise.all([paint(prewarm), paint(prewarm)])
    await vi.waitFor(() => expect(fetchesOf(CONTENT)).toBe(1))
    gate.resolve(new Response('nope', { status: 503 }))
    // Not at once: a failure right after an upload can be a short window.
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(fetchesOf(STYLE)).toBe(1)
    const [first, second] = await pending

    // The shared fetch, then one of each slide's own (ENG-2244: past the render's cache, so the
    // shared failure is never handed back to them).
    expect(fetchesOf(STYLE)).toBe(3)
    for (const result of [first, second]) {
      expect(result.referenceTrace[0]).toMatchObject({
        index: 0, label: 'style', status: 'loaded', styleDescribed: true, retriedAfterSharedDrop: true,
      })
    }
    expect(sentOf(imageGenMock.mock.calls[0]).refs).toHaveLength(2)
    expect(sentOf(imageGenMock.mock.calls[1]).refs).toHaveLength(2)
  })

  it('a joined preparation that fails, then the slide\'s own attempt fails: dropped, and the ladder carries on', async () => {
    const gate = deferred<Response>()
    safeFetchMock.mockImplementation((url: unknown) =>
      String(url) === STYLE
        ? fetchesOf(STYLE) === 1 ? gate.promise : Promise.resolve(new Response('still no', { status: 503 }))
        : Promise.resolve(bytesResponse(`bytes of ${String(url)}`)))
    const prewarm = createReferencePrewarm()
    prewarm.warm([STYLE], 'style', { describeStyle: true })
    const pending = paint(prewarm)
    await vi.waitFor(() => expect(fetchesOf(CONTENT)).toBe(1))
    gate.resolve(new Response('nope', { status: 503 }))
    const result = await pending

    // Exactly one attempt of its own after the shared one — never a loop.
    expect(fetchesOf(STYLE)).toBe(2)
    expect(result.referenceTrace[0]).toMatchObject({ index: 0, status: 'dropped', reason: 'fetch_failed', retriedAfterSharedDrop: true })
    // The ladder carried on with what it had, as it always has.
    expect(sentOf(imageGenMock.mock.calls[0]).refs).toHaveLength(1)
  })

  it('a reference warmed without a description is not handed to a slide that asks for one', async () => {
    const prewarm = createReferencePrewarm()
    prewarm.warm([STYLE], 'style', { describeStyle: false })
    await settled(prewarm)
    expect(describeMock).not.toHaveBeenCalled()

    const result = await paint(prewarm)
    // ENG-2244 — prepared again for its description, from the bytes the warm-up already loaded.
    expect(fetchesOf(STYLE)).toBe(1)
    expect(describeMock).toHaveBeenCalledTimes(1)
    expect(result.referenceTrace[0]).toMatchObject({ styleDescribed: true })
  })

  it('records how many it warmed and when the last one settled; a duplicate is warmed once', async () => {
    const prewarm = createReferencePrewarm()
    expect(prewarm.snapshot()).toEqual({ references: 0, startedAt: null, finishedAt: null })
    prewarm.warm([STYLE, STYLE, ''], 'style', { describeStyle: false })
    await settled(prewarm)
    const snapshot = prewarm.snapshot()
    expect(snapshot.references).toBe(1)
    expect(snapshot.finishedAt!).toBeGreaterThanOrEqual(snapshot.startedAt!)
    expect(fetchesOf(STYLE)).toBe(1)
  })
})

describe('ENG-2244 — a render loads each reference once, for all its slides', () => {
  const STYLE = 'https://refs.example/style.png'
  const STORY = 'https://refs.example/story.png'
  const LOGO = 'https://refs.example/logo.png'
  const fetchesOf = (url: string) => safeFetchMock.mock.calls.filter((call) => String(call[0]) === url).length
  const slide = (cache: ReturnType<typeof createReferenceLoadCache>, contentReferenceMaxEdgePx?: number) => generateGraphicImage({
    prompt: 'draw a slide', model: 'gpt-image-2.5-flare',
    referenceImageUrls: [STYLE, STORY, LOGO], referenceLabels: ['style', 'content', 'logo'],
    describeStyleReferences: true, referenceCache: cache,
    ...(contentReferenceMaxEdgePx ? { contentReferenceMaxEdgePx } : {}),
  })

  it('the second slide makes no new fetch, and is handed the same bytes', async () => {
    const cache = createReferenceLoadCache()
    const first = await slide(cache)
    expect(safeFetchMock).toHaveBeenCalledTimes(3)
    const second = await slide(cache)
    expect(safeFetchMock).toHaveBeenCalledTimes(3)
    expect(cache.stats()).toMatchObject({ entries: 3, loads: 3, hits: 3 })
    expect(second.referenceTrace).toEqual(first.referenceTrace)
    const sent = (call: unknown[]) => (call[1] as { referenceImageBase64s: unknown[] }).referenceImageBase64s
    expect(sent(imageGenMock.mock.calls[1])).toEqual(sent(imageGenMock.mock.calls[0]))
  })

  it('slides that ask at the same time share one load', async () => {
    const cache = createReferenceLoadCache()
    await Promise.all([slide(cache), slide(cache), slide(cache)])
    expect(fetchesOf(STYLE)).toBe(1)
    expect(fetchesOf(STORY)).toBe(1)
    expect(fetchesOf(LOGO)).toBe(1)
  })

  it('without a cache, each slide loads its own, as before', async () => {
    await generateGraphicImage({ prompt: 'a', model: 'gpt-image-2.5-flare', referenceImageUrls: [STYLE], referenceLabels: ['style'] })
    await generateGraphicImage({ prompt: 'a', model: 'gpt-image-2.5-flare', referenceImageUrls: [STYLE], referenceLabels: ['style'] })
    expect(fetchesOf(STYLE)).toBe(2)
  })

  it('a story picture fitted to another size is another entry', async () => {
    const cache = createReferenceLoadCache()
    await slide(cache)
    await slide(cache, 1024)
    expect(fetchesOf(STORY)).toBe(2)
    expect(fetchesOf(STYLE)).toBe(1)
  })

  it('a load that failed is not kept: the next slide tries again', async () => {
    safeFetchMock.mockImplementationOnce(async () => new Response('nope', { status: 503 }))
    const cache = createReferenceLoadCache()
    const first = await slide(cache)
    expect(first.referenceTrace[0]).toMatchObject({ status: 'dropped', reason: 'fetch_failed' })
    const second = await slide(cache)
    expect(second.referenceTrace[0]).toMatchObject({ status: 'loaded' })
    expect(fetchesOf(STYLE)).toBe(2)
  })

  it('review — a failed load several slides share is tried once more before they are handed the failure', async () => {
    vi.useFakeTimers()
    try {
      safeFetchMock.mockImplementationOnce(async () => new Response('nope', { status: 503 }))
      const cache = createReferenceLoadCache()
      const pending = Promise.all([slide(cache), slide(cache)])
      await vi.advanceTimersByTimeAsync(2_000)
      const [first, second] = await pending
      expect(first.referenceTrace[0]).toMatchObject({ status: 'loaded' })
      expect(second.referenceTrace[0]).toMatchObject({ status: 'loaded' })
      expect(fetchesOf(STYLE)).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('review 2 — a shared load of a type we cannot use is handed back at once, never tried again', async () => {
    const cache = createReferenceLoadCache()
    const loader = vi.fn(async () => ({ dropped: 'unsupported_type' as const }))
    const [a, b] = await Promise.all([cache.load('k', loader), cache.load('k', loader)])
    expect(a).toEqual({ dropped: 'unsupported_type' })
    expect(b).toEqual({ dropped: 'unsupported_type' })
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('review — a picture this render writes again at the same link (the deck anchor, a painted slide) is never cached', async () => {
    const ANCHOR = 'https://x.supabase.co/storage/v1/object/public/A47/CarouselVariants/run/var/references/deck-anchor.png'
    const SLIDE = 'https://x.supabase.co/storage/v1/object/public/A47/CarouselVariants/run/var/slide-2.png'
    const STORED_STORY = 'https://x.supabase.co/storage/v1/object/public/A47/CarouselVariants/run/var/references/slide-2-content.jpg'
    expect(referenceLoadCacheable(ANCHOR)).toBe(false)
    expect(referenceLoadCacheable(SLIDE)).toBe(false)
    expect(referenceLoadCacheable(STORED_STORY)).toBe(true)
    expect(referenceLoadCacheable(STYLE)).toBe(true)
  })

  it('is bounded: past its entries or bytes, the least recently used finished load goes first', async () => {
    const load = (n: number) => async () => ({ loaded: { buf: Buffer.alloc(n), mimeType: 'image/png' } })
    const byCount = createReferenceLoadCache({ maxEntries: 2 })
    await byCount.load('a', load(1))
    await byCount.load('b', load(1))
    await byCount.load('a', load(1)) // a is now the most recent
    await byCount.load('c', load(1))
    await Promise.resolve()
    expect(byCount.stats()).toMatchObject({ entries: 2, loads: 3, hits: 1 })
    const again = vi.fn(load(1))
    await byCount.load('a', again)
    expect(again).not.toHaveBeenCalled()
    await byCount.load('b', again)
    expect(again).toHaveBeenCalledTimes(1)

    const byBytes = createReferenceLoadCache({ maxBytes: 10 })
    await byBytes.load('big', load(8))
    await byBytes.load('next', load(8))
    await Promise.resolve()
    expect(byBytes.stats()).toMatchObject({ entries: 1, bytes: 8 })
  })

  it('a prewarm carries the render\'s cache, so its references and the slides\' share loads', async () => {
    const prewarm = createReferencePrewarm()
    prewarm.warm([STYLE], 'style', { describeStyle: false })
    await vi.waitFor(() => expect(prewarm.snapshot().finishedAt).not.toBeNull())
    // Handed only the prewarm: the slide asks for a described STYLE (not warmed that way) and its
    // other references; the STYLE bytes come from the warm-up's load.
    await generateGraphicImage({
      prompt: 'a', model: 'gpt-image-2.5-flare', referencePrewarm: prewarm,
      referenceImageUrls: [STYLE, LOGO], referenceLabels: ['style', 'logo'], describeStyleReferences: true,
    })
    expect(fetchesOf(STYLE)).toBe(1)
    expect(prewarm.cache?.stats()).toMatchObject({ loads: 2, hits: 1 })
  })
})

describe('ENG-863 — a story picture is handed to the model at the caller’s size', () => {
  const STORY = 'https://storage.example/references/slide-1-content.png'
  const STYLE = 'https://storage.example/style.png'

  /** A real image of the given size (patterned, so no encoder can treat it as a flat fill). */
  async function picture(width: number, height: number, options: { alpha?: boolean; format?: 'png' | 'jpeg'; orientation?: number } = {}) {
    const channels = options.alpha ? 4 : 3
    const raw = Buffer.alloc(width * height * channels)
    for (let i = 0; i < raw.length; i += 1) raw[i] = (i * 2654435761) >>> 24
    if (options.alpha) for (let i = 3; i < raw.length; i += 4) raw[i] = 128
    let image = sharp(raw, { raw: { width, height, channels } })
    if (options.orientation) image = image.withMetadata({ orientation: options.orientation })
    return options.format === 'jpeg' ? image.jpeg().toBuffer() : image.png().toBuffer()
  }

  function serve(byUrl: Record<string, { bytes: Buffer; type: string }>) {
    safeFetchMock.mockImplementation(async (url: string) => {
      const hit = byUrl[url]
      return new Response(new Uint8Array(hit.bytes) as unknown as BodyInit, { headers: { 'content-type': hit.type } })
    })
  }

  const sent = (index: number) => {
    const refs = (imageGenMock.mock.calls[0][1] as { referenceImageBase64s: Array<{ base64: string; mimeType: string }> }).referenceImageBase64s
    return { mimeType: refs[index].mimeType, bytes: Buffer.from(refs[index].base64, 'base64') }
  }

  it('a full-size PNG story picture goes as a JPEG no longer than the edge, and the trace says so', async () => {
    const story = await picture(1920, 1280)
    serve({ [STORY]: { bytes: story, type: 'image/png' } })
    const result = await generateGraphicImage({
      prompt: 'a slide',
      referenceImageUrls: [STORY],
      referenceLabels: ['content'],
      contentReferenceMaxEdgePx: 1536,
    })
    const { mimeType, bytes } = sent(0)
    expect(mimeType).toBe('image/jpeg')
    const meta = await sharp(bytes).metadata()
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 1536, 1024])
    expect(result.referenceTrace[0]).toMatchObject({
      label: 'content',
      status: 'loaded',
      contentFit: { fromBytes: story.length, toBytes: bytes.length, width: 1536, height: 1024 },
    })
  })

  it('a story picture already inside the edge is re-encoded, never enlarged', async () => {
    serve({ [STORY]: { bytes: await picture(1200, 900), type: 'image/png' } })
    await generateGraphicImage({ prompt: 'a slide', referenceImageUrls: [STORY], referenceLabels: ['content'], contentReferenceMaxEdgePx: 1536 })
    const meta = await sharp(sent(0).bytes).metadata()
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 1200, 900])
  })

  it('a JPEG already inside the edge travels as fetched — re-encoding it would only lose detail', async () => {
    const story = await picture(1200, 900, { format: 'jpeg' })
    serve({ [STORY]: { bytes: story, type: 'image/jpeg' } })
    const result = await generateGraphicImage({ prompt: 'a slide', referenceImageUrls: [STORY], referenceLabels: ['content'], contentReferenceMaxEdgePx: 1536 })
    expect(sent(0).bytes.equals(story)).toBe(true)
    expect(result.referenceTrace[0].contentFit).toBeUndefined()
  })

  it('a camera JPEG turned by its EXIF orientation is re-encoded upright, not sent sideways', async () => {
    serve({ [STORY]: { bytes: await picture(400, 200, { format: 'jpeg', orientation: 6 }), type: 'image/jpeg' } })
    await generateGraphicImage({ prompt: 'a slide', referenceImageUrls: [STORY], referenceLabels: ['content'], contentReferenceMaxEdgePx: 1536 })
    const meta = await sharp(sent(0).bytes).metadata()
    expect([meta.width, meta.height]).toEqual([200, 400])
  })

  it('a picture with real transparency stays PNG — a JPEG would flatten it onto black', async () => {
    serve({ [STORY]: { bytes: await picture(2000, 1000, { alpha: true }), type: 'image/png' } })
    await generateGraphicImage({ prompt: 'a slide', referenceImageUrls: [STORY], referenceLabels: ['content'], contentReferenceMaxEdgePx: 1536 })
    const { mimeType, bytes } = sent(0)
    expect(mimeType).toBe('image/png')
    const meta = await sharp(bytes).metadata()
    expect([meta.format, meta.width, meta.height, meta.hasAlpha]).toEqual(['png', 1536, 768, true])
  })

  it('touches only the content role: a style reference beside it goes exactly as fetched', async () => {
    const style = await picture(1920, 1280)
    serve({
      [STYLE]: { bytes: style, type: 'image/png' },
      [STORY]: { bytes: await picture(1920, 1280), type: 'image/png' },
    })
    const result = await generateGraphicImage({
      prompt: 'a slide',
      referenceImageUrls: [STYLE, STORY],
      referenceLabels: ['style', 'content'],
      contentReferenceMaxEdgePx: 1536,
    })
    expect(sent(0).mimeType).toBe('image/png')
    expect(sent(0).bytes.equals(style)).toBe(true)
    expect(sent(1).mimeType).toBe('image/jpeg')
    expect(result.referenceTrace[0].contentFit).toBeUndefined()
  })

  it('without the option, a story picture travels as fetched — every other caller is unchanged', async () => {
    const story = await picture(1920, 1280)
    serve({ [STORY]: { bytes: story, type: 'image/png' } })
    const result = await generateGraphicImage({ prompt: 'a slide', referenceImageUrls: [STORY], referenceLabels: ['content'] })
    expect(sent(0).mimeType).toBe('image/png')
    expect(sent(0).bytes.equals(story)).toBe(true)
    expect(result.referenceTrace[0].contentFit).toBeUndefined()
  })

  it('bytes sharp cannot read still reach the model as fetched — the fit never drops a story picture', async () => {
    const junk = Buffer.from('not an image at all')
    serve({ [STORY]: { bytes: junk, type: 'image/png' } })
    const result = await generateGraphicImage({ prompt: 'a slide', referenceImageUrls: [STORY], referenceLabels: ['content'], contentReferenceMaxEdgePx: 1536 })
    expect(sent(0).bytes.equals(junk)).toBe(true)
    expect(result.referenceTrace[0]).toMatchObject({ status: 'loaded' })
    expect(result.referenceTrace[0].contentFit).toBeUndefined()
  })
})

describe('ENG-588: a reference stored in A47 / hero-images is read with the service client', () => {
  const ANCHOR = 'https://proj.supabase.co/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/references/deck-anchor.png'

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
    storageMock.from.mockImplementation(() => ({ download: storageMock.download }))
    storageMock.download.mockResolvedValue({ data: new Blob([Buffer.from(PNG_B64, 'base64')], { type: 'image/png' }), error: null })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('the deck anchor reaches the painter without its public link ever being fetched', async () => {
    await generateGraphicImage({ prompt: 'a doodle', referenceImageUrls: [ANCHOR], referenceLabels: ['style'] })
    expect(storageMock.from).toHaveBeenCalledWith('A47')
    expect(storageMock.download).toHaveBeenCalledWith('CarouselVariants/run-1/v-1/references/deck-anchor.png', undefined, { signal: expect.any(AbortSignal) })
    expect(safeFetchMock).not.toHaveBeenCalled()
    const opts = imageGenMock.mock.calls[0][1] as { referenceImageBase64s?: unknown[] }
    expect(opts.referenceImageBase64s).toHaveLength(1)
  })

  it('an anchor that cannot be read is dropped like any unreachable reference, never fetched by link', async () => {
    storageMock.download.mockResolvedValue({ data: null, error: { message: 'Object not found' } })
    const result = await generateGraphicImage({ prompt: 'a doodle', referenceImageUrls: [ANCHOR], referenceLabels: ['style'] })
    expect(result.model).toBe('gpt-image-2.5-flare')
    expect(safeFetchMock).not.toHaveBeenCalled()
    const opts = imageGenMock.mock.calls[0][1] as { referenceImageBase64s?: unknown[] }
    expect(opts.referenceImageBase64s).toBeUndefined()
  })

  it('a web reference is fetched through safeFetch as before', async () => {
    await generateGraphicImage({ prompt: 'a doodle', referenceImageUrls: ['https://refs.example/web.png'] })
    expect(safeFetchMock).toHaveBeenCalledWith('https://refs.example/web.png', expect.anything())
    expect(storageMock.download).not.toHaveBeenCalled()
  })
})
