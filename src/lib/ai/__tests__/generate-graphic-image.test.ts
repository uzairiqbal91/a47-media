/**
 * The generated-graphics model ladder (2026-07-26, operator-directed).
 *
 * GPT Image 2 → Nano Banana Pro → Seedream. Three properties carry this, and each of them fails
 * SILENTLY if it regresses, which is why they are asserted rather than assumed:
 *
 *  1. The recorded model is the one that ACTUALLY answered. Recording the primary would make a
 *     fallback invisible — an unexplainable image reaching a client with the wrong provenance.
 *  2. A moderation refusal STOPS the ladder. Falling through would shop the prompt to another vendor
 *     until one agreed, turning a policy verdict into a latency problem.
 *  3. The style reference reaches whichever rung runs. Before this work `callOpenRouterImageGen`
 *     attached references for GPT Image 2 only, so a fallback to Nano Banana Pro produced an
 *     unconditioned image that looked like a perfectly successful render.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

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

import {
  generateGraphicImage,
  GraphicModerationError,
} from '@/lib/ai/generate-graphic-image'
import {
  GPT_IMAGE_2_OPENROUTER_MODEL,
  GPT_IMAGE_25_FLARE_OPENROUTER_MODEL,
  GPT_IMAGE_25_SUNBURST_OPENROUTER_MODEL,
} from '@/lib/ai/openrouter'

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

describe('the ladder picks GPT Image 2 first', () => {
  it('uses GPT Image 2 and records it', async () => {
    const result = await generateGraphicImage({ prompt: 'a doodle' })
    expect(result.model).toBe('gpt-image-2')
    expect(result.fellBackFrom).toEqual([])
    expect(modelOf(imageGenMock.mock.calls[0])).toBe(GPT_IMAGE_2_OPENROUTER_MODEL)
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
    await expect(generateGraphicImage({ prompt: 'a doodle', model: 'gpt-image-2' }))
      .rejects.toThrow('Selected image model gpt-image-2 failed: selected provider timeout')
    expect(imageGenMock).toHaveBeenCalledTimes(1)
    expect(seedreamMock).not.toHaveBeenCalled()
  })

  it('gives an explicitly selected GPT model the full safe rung allocation', async () => {
    await generateGraphicImage({ prompt: 'a doodle', model: 'gpt-image-2', budgetMs: 65_000 })
    const opts = imageGenMock.mock.calls[0][1] as { timeoutMs?: number }
    expect(opts.timeoutMs).toBeGreaterThanOrEqual(64_000)
    expect(opts.timeoutMs).toBeLessThanOrEqual(65_000)
  })

  it('allows selected GPT Image 2 the adaptive 180s foreground window', async () => {
    await generateGraphicImage({ prompt: 'a doodle', model: 'gpt-image-2', budgetMs: 180_000 })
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

describe('an explicit primary may declare a bounded fallback', () => {
  it('uses GPT Image 2 first and does not call Seedream when GPT succeeds', async () => {
    const result = await generateGraphicImage({
      prompt: 'a text-free carousel background',
      model: 'gpt-image-2',
      fallbackModels: ['seedream'],
    })

    expect(result.model).toBe('gpt-image-2')
    expect(imageGenMock).toHaveBeenCalledTimes(1)
    expect(modelOf(imageGenMock.mock.calls[0])).toBe(GPT_IMAGE_2_OPENROUTER_MODEL)
    expect(seedreamMock).not.toHaveBeenCalled()
  })

  it('falls directly from GPT Image 2 to Seedream and records the provider failure', async () => {
    imageGenMock.mockRejectedValue(new Error('OpenRouter unavailable'))

    const result = await generateGraphicImage({
      prompt: 'a text-free carousel background',
      model: 'gpt-image-2',
      fallbackModels: ['seedream'],
    })

    expect(imageGenMock).toHaveBeenCalledTimes(1)
    expect(seedreamMock).toHaveBeenCalledTimes(1)
    expect(result.model).toBe('seedream')
    expect(result.fellBackFrom).toEqual([
      { model: 'gpt-image-2', error: 'OpenRouter unavailable' },
    ])
  })

  it('does not fall back after a moderation refusal', async () => {
    imageGenMock.mockRejectedValue(new Error('Request blocked by content policy'))

    await expect(generateGraphicImage({
      prompt: 'a text-free carousel background',
      model: 'gpt-image-2',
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
    expect(result.fellBackFrom).toEqual([{ model: 'gpt-image-2', error: '502 upstream' }])
  })

  it('GPT and Gemini failing falls to Seedream', async () => {
    imageGenMock.mockRejectedValue(new Error('gateway down'))
    geminiImageGenMock.mockRejectedValue(new Error('Gemini unavailable'))
    const result = await generateGraphicImage({ prompt: 'a doodle', seedreamSize: '1024x1024' })
    expect(result.model).toBe('seedream')
    expect(seedreamMock).toHaveBeenCalledTimes(1)
    expect(seedreamMock.mock.calls[0][1]).toBe('1024x1024') // its exact-pixel contract is preserved
    expect(result.fellBackFrom.map((f) => f.model)).toEqual(['gpt-image-2', 'nano-banana-pro'])
  })

  it('all three failing raises ONE error naming all three, not a stack of unrelated messages', async () => {
    imageGenMock.mockRejectedValue(new Error('gateway down'))
    geminiImageGenMock.mockRejectedValue(new Error('Gemini unavailable'))
    seedreamMock.mockRejectedValue(new Error('ark timeout'))
    await expect(generateGraphicImage({ prompt: 'a doodle' })).rejects.toThrow(
      /gpt-image-2[\s\S]*nano-banana-pro[\s\S]*seedream/,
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

describe('the style reference reaches whichever rung runs', () => {
  const refs = ['https://storage.example/ref-a.png']

  it('is attached to GPT Image 2', async () => {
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
    expect(result.model).toBe('gpt-image-2')
    const opts = imageGenMock.mock.calls[0][1] as { referenceImageBase64s?: unknown[] }
    expect(opts.referenceImageBase64s).toBeUndefined()
  })

  /**
   * ENG-422. Seedream used to receive `refUrls` verbatim and let BytePlus fetch them, which meant
   * this rung never ran `inlineReferences` and therefore never ran face masking. The carousel's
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

  it('defaults to medium quality — high is GPT Image 2\'s slow mode and it is what timed out', async () => {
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
      model: 'gpt-image-2',
      fallbackModels: ['nano-banana-pro'],
      describeStyleReferences: true,
    })
    expect(geminiImageGenMock.mock.calls[0][0]).toContain('STYLE, DESCRIBED')
  })
})
