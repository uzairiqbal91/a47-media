// @vitest-environment node
/**
 * ENG-1638 — `paintOneVariation` itself: the one repaint of a misspelt slide, the cost each stored
 * slide keeps for a re-run, and the step's own time budget.
 */
import sharp from 'sharp'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const {
  readStyleGeneration,
  listStyleVariations,
  savePaintState,
  runChargedPaint,
  generateGraphicImage,
  checkGraphicWords,
  checkLogoArea,
  fitPaintedToCarousel,
  styleActorStillAuthorised,
  finishStyleSetCharge,
  reportOpsAlert,
} = vi.hoisted(() => ({
  readStyleGeneration: vi.fn(),
  listStyleVariations: vi.fn(),
  savePaintState: vi.fn(),
  runChargedPaint: vi.fn(),
  generateGraphicImage: vi.fn(),
  checkGraphicWords: vi.fn(),
  checkLogoArea: vi.fn(),
  fitPaintedToCarousel: vi.fn(),
  styleActorStillAuthorised: vi.fn(),
  finishStyleSetCharge: vi.fn(),
  reportOpsAlert: vi.fn(),
}))

vi.mock('@/lib/brand/style-generation-store', async (orig) => {
  const actual = await orig<typeof import('@/lib/brand/style-generation-store')>()
  return { ...actual, readStyleGeneration, listStyleVariations, savePaintState, saveStyleGeneration: vi.fn(async () => true), touchStyleRound: vi.fn(async () => undefined) }
})
vi.mock('@/lib/brand/style-generation-role', async (orig) => {
  const actual = await orig<typeof import('@/lib/brand/style-generation-role')>()
  return { ...actual, styleActorStillAuthorised }
})
vi.mock('@/lib/brand/style-generation-charge', async (orig) => {
  const actual = await orig<typeof import('@/lib/brand/style-generation-charge')>()
  return { ...actual, runChargedPaint }
})
vi.mock('@/lib/ai/generate-graphic-image', () => ({ generateGraphicImage }))
vi.mock('@/lib/content/graphic-word-check', () => ({ checkGraphicWords }))
vi.mock('@/lib/brand/style-generation-logo', async (orig) => {
  const actual = await orig<typeof import('@/lib/brand/style-generation-logo')>()
  return { ...actual, checkLogoArea, fitPaintedToCarousel }
})
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert }))
vi.mock('@/lib/usage/style-set-billing', async (orig) => {
  const actual = await orig<typeof import('@/lib/usage/style-set-billing')>()
  return { ...actual, finishStyleSetCharge }
})

import { StylePaintNeedsAnotherAttempt, type ChargedPaintResult } from '@/lib/brand/style-generation-charge'
import type { StyleGenerationInputs } from '@/lib/brand/style-generation-contract'
import { paintOneVariation } from '@/lib/brand/style-generation-run'

const WS = '11111111-1111-4111-8111-111111111111'
const KIT = '22222222-2222-4222-8222-222222222222'
const ROUND = '33333333-3333-4333-8333-333333333333'
const VARIATION = '44444444-4444-4444-8444-444444444444'
const ACTOR = '88888888-8888-4888-8888-888888888888'
const LINES = ['Kenya sells a stake', 'The deal closes in May']
const job = { workspaceId: WS, generationId: ROUND, actorUserId: ACTOR }

let png: Buffer

function inputs(): StyleGenerationInputs {
  return {
    version: 1,
    mode: 'make_it_mine',
    kind: 'image_carousel',
    stage: 'painting',
    approved: true,
    source: { referenceSetId: KIT },
    reference: { name: 'Example', origin: 'upload', slides: [] },
    brand: {
      colours: ['#111111'],
      headingFont: 'Newsreader',
      bodyFont: 'Inter',
      headingCatalogId: KIT,
      bodyCatalogId: KIT,
      lookInWords: 'quiet navy',
      palette: { background: '#111111', foreground: '#ffffff', accent: '#00b889' },
      logoPath: null,
      logoPlacement: null,
    },
    story: { contentOutputId: 'piece', title: LINES[0]!, lines: LINES, photos: [] },
    layout: [],
    reading: { keep: [], leaveOut: [] },
    quote: { usageCents: 265, minutes: 3, roundsLeftThisWeek: 2 },
    error: null,
  } as StyleGenerationInputs
}

function slide(index: number, stored?: { costUsd?: number; costComplete?: boolean }) {
  return {
    role: index === 0 ? 'cover' as const : 'end' as const,
    label: index === 0 ? 'Cover' : 'End',
    path: `set/${index}.png`,
    ready: Boolean(stored),
    assetId: stored ? `asset-${index}` : null,
    checks: null,
    ...stored,
  }
}

function variation(slides: ReturnType<typeof slide>[], extra: Record<string, unknown> = {}) {
  return {
    charge: { payer: {}, holdCents: 53, attempt: 'a1', result: { status: 'ok', transactionId: 'tx-1' } },
    id: VARIATION,
    letter: 'A' as const,
    version: 1,
    spec: { roles: [] },
    paint_state: {
      status: slides.some((item) => item.ready) ? 'painting' : 'queued',
      name: 'Closest to the example',
      description: 'The example, in brand colours.',
      done: slides.filter((item) => item.ready).length,
      total: slides.length,
      slides,
      ...extra,
    },
    charge_status: 'held',
  }
}

function service() {
  const storage = {
    upload: async () => ({ error: null }),
    createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://example.supabase.co/${path}` }, error: null }),
    download: async () => ({ data: null, error: { message: 'none' } }),
  }
  const query = {
    select: () => query,
    eq: () => query,
    insert: () => query,
    maybeSingle: async () => ({ data: { id: 'asset-new', name: 'Torchlight' }, error: null }),
  }
  return { storage: { from: () => storage }, from: () => query }
}

/** The last state written by the paint loop itself (the closing write after the charge comes later). */
function lastPaintingSave(): unknown {
  return savePaintState.mock.calls.map((call) => call[3] as { status: string }).filter((state) => state.status === 'painting').at(-1)
}

/** Runs the paint like the real charge does and keeps what it returned. */
function chargeRunsThePaint() {
  const result: { value?: ChargedPaintResult } = {}
  runChargedPaint.mockImplementation(async (_service: unknown, _input: unknown, paint: () => Promise<ChargedPaintResult>) => {
    result.value = await paint()
    return { outcome: 'settled', chargedCents: 40, refundedCents: 13 }
  })
  return result
}

/** A paint reports its cost through the attribution it was given; the face scan through its own. */
function paintCosting(usd: number) {
  return async (opts: { attribution?: { onCost?: (usd: number) => void }; referenceAttribution?: { onCost?: (usd: number) => void } }) => {
    opts.referenceAttribution?.onCost?.(0.001)
    opts.attribution?.onCost?.(usd)
    return { bytes: png, contentType: 'image/png', model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
  }
}

const match = { status: 'match', unexpectedText: [], misspelled: [], missing: [], repeated: [] }
const misspelt = { status: 'mismatch', unexpectedText: [], misspelled: ['Kenya sells a stake'], missing: [], repeated: [] }

beforeAll(async () => {
  png = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#f4f4f4' } }).png().toBuffer()
})

beforeEach(() => {
  vi.clearAllMocks()
  readStyleGeneration.mockResolvedValue({
    id: ROUND,
    workspaceId: WS,
    brandKitId: KIT,
    status: 'running',
    createdBy: ACTOR,
    workflowRunId: 'run-1',
    updatedAt: '2026-10-26T00:00:00.000Z',
    inputs: inputs(),
  })
  savePaintState.mockResolvedValue(undefined)
  styleActorStillAuthorised.mockResolvedValue(true)
  finishStyleSetCharge.mockResolvedValue({ outcome: 'indeterminate' })
  reportOpsAlert.mockResolvedValue({ outcome: 'inserted' })
  fitPaintedToCarousel.mockImplementation(async (bytes: Buffer) => bytes)
  checkLogoArea.mockResolvedValue('pass')
  checkGraphicWords.mockImplementation(async (_png: Buffer, opts: { attribution?: { onCost?: (usd: number) => void } }) => {
    opts.attribution?.onCost?.(0.002)
    return match
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('paintOneVariation (ENG-1638)', () => {
  it('repaints a misspelt slide once, keeps the better paint, and counts both paints', async () => {
    listStyleVariations.mockResolvedValue([variation([slide(0), slide(1)])])
    generateGraphicImage.mockImplementation(paintCosting(0.1))
    checkGraphicWords
      .mockImplementationOnce(async (_png: Buffer, opts: { attribution?: { onCost?: (usd: number) => void } }) => {
        opts.attribution?.onCost?.(0.002)
        return misspelt
      })
    const result = chargeRunsThePaint()

    await paintOneVariation(service() as never, job, 'A')

    // Slide 0 painted twice (the repaint), slide 1 once.
    expect(generateGraphicImage).toHaveBeenCalledTimes(3)
    const repaintPrompt = (generateGraphicImage.mock.calls[1]![0] as { prompt: string }).prompt
    expect(repaintPrompt).toContain('misspelled a word')
    expect(result.value).toMatchObject({ outcome: 'painted', costComplete: true })
    const stored = lastPaintingSave() as { slides: Array<{ costUsd: number; costComplete: boolean; checks: { words: string } }>; pendingSlide: null }
    expect(stored.pendingSlide).toBeNull()
    expect(stored.slides[0]!.checks.words).toBe('pass')
    expect(stored.slides[0]!.costUsd).toBeCloseTo(0.1 * 2 + 0.001 * 2 + 0.002 * 2)
    expect(stored.slides.every((item) => item.costComplete)).toBe(true)
  })

  it('keeps the flagged original and its warning when the repaint cannot be read', async () => {
    listStyleVariations.mockResolvedValue([variation([slide(0)])])
    generateGraphicImage.mockImplementation(paintCosting(0.1))
    checkGraphicWords
      .mockResolvedValueOnce(misspelt)
      .mockResolvedValueOnce({ status: 'unavailable' })
    chargeRunsThePaint()

    await paintOneVariation(service() as never, job, 'A')

    const stored = lastPaintingSave() as { slides: Array<{ checks: { words: string } }> }
    expect(stored.slides[0]!.checks.words).toBe('flagged')
  })

  it('does not settle at cost when a paint reported no figure, even if the face scan did', async () => {
    listStyleVariations.mockResolvedValue([variation([slide(0)])])
    generateGraphicImage.mockImplementation(async (opts: { referenceAttribution?: { onCost?: (usd: number) => void } }) => {
      opts.referenceAttribution?.onCost?.(0.001)
      return { bytes: png, contentType: 'image/png', model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })
    const result = chargeRunsThePaint()

    await paintOneVariation(service() as never, job, 'A')

    expect(result.value).toMatchObject({ outcome: 'painted', costComplete: false })
  })

  it('a re-run skips stored slides and still counts what they cost', async () => {
    listStyleVariations.mockResolvedValue([variation([slide(0, { costUsd: 0.12, costComplete: true }), slide(1)])])
    generateGraphicImage.mockImplementation(paintCosting(0.1))
    const result = chargeRunsThePaint()

    await paintOneVariation(service() as never, job, 'A')

    expect(generateGraphicImage).toHaveBeenCalledTimes(1)
    const settled = result.value!
    expect(settled.costComplete).toBe(true)
    // Own cost = stored slide 0.12 + slide 1 (paint 0.1 + scan 0.001 + check 0.002), plus no shared reading.
    expect(settled.costUsd).toBeCloseTo(0.12 + 0.103)
  })

  it('keeps the hold when an earlier attempt was killed during a paint', async () => {
    listStyleVariations.mockResolvedValue([variation([slide(0, { costUsd: 0.12, costComplete: true }), slide(1)], { pendingSlide: 1 })])
    generateGraphicImage.mockImplementation(paintCosting(0.1))
    const result = chargeRunsThePaint()

    await paintOneVariation(service() as never, job, 'A')

    expect(result.value).toMatchObject({ outcome: 'painted', costComplete: false })
  })

  it('stops before a paint it has no time left for, and leaves the charge to the next attempt', async () => {
    listStyleVariations.mockResolvedValue([variation([slide(0), slide(1)])])
    const start = Date.now()
    let clock = start
    vi.spyOn(Date, 'now').mockImplementation(() => clock)
    generateGraphicImage.mockImplementation(async (opts: Parameters<ReturnType<typeof paintCosting>>[0]) => {
      clock += 600_000
      return paintCosting(0.1)(opts)
    })
    runChargedPaint.mockImplementation(async (_service: unknown, _input: unknown, paint: () => Promise<unknown>) => paint())

    await expect(paintOneVariation(service() as never, job, 'A')).rejects.toBeInstanceOf(StylePaintNeedsAnotherAttempt)
    // Slide 0 painted and stored; no repaint and no second slide in this attempt.
    expect(generateGraphicImage).toHaveBeenCalledTimes(1)
    const stored = lastPaintingSave() as { slides: Array<{ ready: boolean }>; pendingSlide: number | null }
    expect(stored.slides.map((item) => item.ready)).toEqual([true, false])
    expect(stored.pendingSlide).toBeNull()
  })

  it('gives no logo warning, and still paints, when the logo-area check throws', async () => {
    listStyleVariations.mockResolvedValue([variation([slide(0)])])
    generateGraphicImage.mockImplementation(paintCosting(0.1))
    checkLogoArea.mockRejectedValue(new Error('Input buffer contains unsupported image format'))
    const result = chargeRunsThePaint()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await paintOneVariation(service() as never, job, 'A')

    expect(result.value).toMatchObject({ outcome: 'painted' })
    const stored = lastPaintingSave() as { slides: Array<{ checks: Record<string, unknown> }> }
    expect(stored.slides[0]!.checks).not.toHaveProperty('logoArea')
  })

  it('never refunds a re-run after a killed paint, even when the next ladder fails with clean 400s', async () => {
    listStyleVariations.mockResolvedValue([variation([slide(0), slide(1)], { pendingSlide: 0 })])
    generateGraphicImage.mockRejectedValue(Object.assign(new Error('Image generation failed on every configured provider'), {
      name: 'GraphicLadderExhaustedError',
      fellBackFrom: [
        { model: 'gpt-image-2.5-flare', error: 'OpenRouter Image API error: 400 invalid' },
        { model: 'seedream-pro', error: 'Seedream API error 400: bad request' },
      ],
    }))
    const result = chargeRunsThePaint()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await paintOneVariation(service() as never, job, 'A')

    expect(result.value).toEqual({ outcome: 'unknown' })
  })

  it('never refunds a re-run with stored slides when the database drops before the next paint', async () => {
    listStyleVariations.mockResolvedValue([variation([slide(0, { costUsd: 0.1, costComplete: true }), slide(1)])])
    savePaintState.mockRejectedValueOnce(new TypeError('fetch failed'))
    const result = chargeRunsThePaint()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await paintOneVariation(service() as never, job, 'A')

    expect(generateGraphicImage).not.toHaveBeenCalled()
    expect(result.value).toEqual({ outcome: 'unknown' })
  })

  it('finishes a held set as unknown, never "nothing was charged", when a re-run finds the round stopped', async () => {
    const held = variation([slide(0, { costUsd: 0.1, costComplete: true }), slide(1)])

    // Staff removed mid-round.
    listStyleVariations.mockResolvedValue([held])
    styleActorStillAuthorised.mockResolvedValue(false)
    await paintOneVariation(service() as never, job, 'A')
    expect(runChargedPaint).not.toHaveBeenCalled()
    expect(finishStyleSetCharge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ variationId: VARIATION, result: 'unknown' }))
    expect(savePaintState).toHaveBeenLastCalledWith(expect.anything(), WS, VARIATION, expect.objectContaining({
      status: 'failed',
      error: expect.stringMatching(/hold was kept/),
    }))

    // The round was closed meanwhile.
    vi.clearAllMocks()
    styleActorStillAuthorised.mockResolvedValue(true)
    listStyleVariations.mockResolvedValue([held])
    readStyleGeneration.mockResolvedValue({
      id: ROUND, workspaceId: WS, brandKitId: KIT, status: 'failed', createdBy: ACTOR,
      workflowRunId: 'run-1', updatedAt: '2026-10-26T00:00:00.000Z', inputs: inputs(),
    })
    await paintOneVariation(service() as never, job, 'A')
    expect(finishStyleSetCharge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ result: 'unknown' }))
    const saved = savePaintState.mock.calls.at(-1)![3] as { status: string; error: string }
    expect(saved.status).toBe('failed')
    expect(saved.error).not.toMatch(/Nothing was charged/)

    // A set that never held a charge still says so plainly.
    vi.clearAllMocks()
    listStyleVariations.mockResolvedValue([{ ...variation([slide(0), slide(1)]), charge_status: null, charge: null }])
    await paintOneVariation(service() as never, job, 'A')
    expect(finishStyleSetCharge).not.toHaveBeenCalled()
    expect(savePaintState).toHaveBeenLastCalledWith(expect.anything(), WS, VARIATION, expect.objectContaining({
      error: expect.stringMatching(/Nothing was charged/),
    }))
  })

  it('the slide a killed attempt was painting never counts as costed, so a later attempt cannot settle low', async () => {
    listStyleVariations.mockResolvedValue([variation([slide(0, { costUsd: 0.1, costComplete: true }), slide(1)], { pendingSlide: 1 })])
    generateGraphicImage.mockImplementation(paintCosting(0.1))
    chargeRunsThePaint()

    await paintOneVariation(service() as never, job, 'A')

    const stored = lastPaintingSave() as { slides: Array<{ costComplete: boolean }>; pendingSlide: number | null }
    expect(stored.pendingSlide).toBeNull()
    expect(stored.slides[1]!.costComplete).toBe(false)
  })

  it('a paint that answered after an earlier rung timed out is not costed in full', async () => {
    listStyleVariations.mockResolvedValue([variation([slide(0)])])
    generateGraphicImage.mockImplementation(async (opts: Parameters<ReturnType<typeof paintCosting>>[0]) => ({
      ...(await paintCosting(0.08)(opts)),
      model: 'seedream-pro',
      fellBackFrom: [{ model: 'gpt-image-2.5-flare', error: 'The operation was aborted due to timeout' }],
    }))
    const result = chargeRunsThePaint()

    await paintOneVariation(service() as never, job, 'A')

    expect(result.value).toMatchObject({ outcome: 'painted', costComplete: false })
    const stored = lastPaintingSave() as { slides: Array<{ costComplete: boolean }> }
    expect(stored.slides[0]!.costComplete).toBe(false)
  })
})
