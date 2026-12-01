// @vitest-environment node
/**
 * ENG-1545 — a new version of a painted set from pinned notes: opened as a redo, planned once, kept
 * slides reused (not repainted, not charged), edited slides painted from the earlier slide, an
 * after-paint look for changes nobody asked for, the current version, restore, and a failed refine
 * never failing a round that was charged.
 */
import sharp from 'sharp'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const {
  readStyleGeneration,
  listStyleVariations,
  savePaintState,
  saveStyleGeneration,
  findRunningStyleGeneration,
  insertPlannedVariation,
  runChargedPaint,
  generateGraphicImage,
  checkGraphicWords,
  checkLogoArea,
  fitPaintedToCarousel,
  styleActorStillAuthorised,
  callOpenRouter,
  callOpenRouterVisionWithFinishReason,
  touchStyleRound,
} = vi.hoisted(() => ({
  readStyleGeneration: vi.fn(),
  listStyleVariations: vi.fn(),
  savePaintState: vi.fn(),
  saveStyleGeneration: vi.fn(),
  findRunningStyleGeneration: vi.fn(),
  insertPlannedVariation: vi.fn(),
  runChargedPaint: vi.fn(),
  generateGraphicImage: vi.fn(),
  checkGraphicWords: vi.fn(),
  checkLogoArea: vi.fn(),
  fitPaintedToCarousel: vi.fn(),
  styleActorStillAuthorised: vi.fn(),
  callOpenRouter: vi.fn(),
  callOpenRouterVisionWithFinishReason: vi.fn(),
  touchStyleRound: vi.fn(async () => undefined),
}))

vi.mock('@/lib/brand/style-generation-store', async (orig) => {
  const actual = await orig<typeof import('@/lib/brand/style-generation-store')>()
  return { ...actual, readStyleGeneration, listStyleVariations, savePaintState, saveStyleGeneration, findRunningStyleGeneration, insertPlannedVariation, touchStyleRound }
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
vi.mock('@/lib/ai/openrouter', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/openrouter')>()
  return { ...actual, callOpenRouter, callOpenRouterVisionWithFinishReason }
})
vi.mock('@/lib/brand/style-generation-logo', async (orig) => {
  const actual = await orig<typeof import('@/lib/brand/style-generation-logo')>()
  return { ...actual, checkLogoArea, fitPaintedToCarousel }
})
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn() }))

import type { ChargedPaintResult } from '@/lib/brand/style-generation-charge'
import {
  currentVariation,
  styleGenerationView,
  UNSAVED_LETTER_REMOVED,
  type StyleGenerationInputs,
  type VariationRowForView,
} from '@/lib/brand/style-generation-contract'
import { finishStyleRound, openRefine, openRetry, paintOneVariation, restoreVariationVersion } from '@/lib/brand/style-generation-run'
import { readableRepaintHint } from '@/lib/brand/style-generation-plan'
import { slideReadabilityWarning } from '@/lib/brand/style-set-generator'

const WS = '11111111-1111-4111-8111-111111111111'
const KIT = '22222222-2222-4222-8222-222222222222'
const ROUND = '33333333-3333-4333-8333-333333333333'
const V1 = '44444444-4444-4444-8444-444444444444'
const V2 = '55555555-5555-4555-8555-555555555555'
const ACTOR = '88888888-8888-4888-8888-888888888888'
const LINES = ['Kenya sells a stake', 'The deal closes in May']
const job = { workspaceId: WS, generationId: ROUND, actorUserId: ACTOR }
const NOTES = [{ slide: 2, zone: 'photo' as const, text: 'Swap the skyline for a rainy highway' }]

let png: Buffer
let editedPng: Buffer

function inputs(stage: StyleGenerationInputs['stage'] = 'painting'): StyleGenerationInputs {
  return {
    version: 1,
    mode: 'make_it_mine',
    kind: 'image_carousel',
    stage,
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

function round(status: 'running' | 'ready' | 'failed' = 'running', stage: StyleGenerationInputs['stage'] = 'painting') {
  return { id: ROUND, workspaceId: WS, brandKitId: KIT, status, createdBy: ACTOR, workflowRunId: 'run-1', updatedAt: '2026-10-27T00:00:00.000Z', inputs: inputs(stage) }
}

const SPEC = {
  version: 1,
  safeZoneVersion: 1,
  roles: [
    { role: 'cover', zones: [{ name: 'headline', box: { x: 0.1, y: 0.2, width: 0.6, height: 0.2 } }] },
    { role: 'end', zones: [{ name: 'headline', box: { x: 0.1, y: 0.2, width: 0.6, height: 0.2 } }] },
  ],
  palette: { background: '#111111', foreground: '#ffffff', accent: '#00b889' },
  mood: 'quiet',
}

function painted(version: number, extra: Record<string, unknown> = {}) {
  return {
    status: 'ready',
    name: 'Closest to the example',
    description: 'The example, in brand colours.',
    done: 2,
    total: 2,
    slides: [0, 1].map((index) => ({
      role: index === 0 ? 'cover' : 'end',
      label: index === 0 ? 'Cover' : 'End',
      path: `set/A/v${version}/${index}.png`,
      ready: true,
      assetId: `asset-v${version}-${index}`,
      checks: { words: 'pass', unplanned: [], safeZone: 'pass', overlaps: 'pass', logo: 'laid' },
    })),
    ...extra,
  }
}

function row(version: number, paint: Record<string, unknown>, extra: Partial<VariationRowForView> = {}): VariationRowForView {
  return {
    id: version === 1 ? V1 : V2,
    letter: 'A',
    version,
    spec: SPEC,
    preview_paths: [],
    paint_state: paint,
    charge_status: 'settled',
    adopted_reference_set_id: null,
    created_at: `2026-10-27T0${version}:00:00.000Z`,
    ...extra,
  } as VariationRowForView
}

/** Version 2 from notes, queued, held. */
function refineRow(paintExtra: Record<string, unknown> = {}) {
  return row(2, {
    status: 'queued',
    name: 'Closest to the example',
    description: 'The example, in brand colours.',
    done: 0,
    total: 2,
    slides: [0, 1].map((index) => ({ role: index === 0 ? 'cover' : 'end', label: index === 0 ? 'Cover' : 'End', path: `set/A/v2/${index}.png`, ready: false, assetId: null, checks: null })),
    ...paintExtra,
  }, {
    spec: { ...SPEC, refine: { fromVersion: 1, notes: NOTES } } as VariationRowForView['spec'],
    charge_status: 'held',
    charge: { result: { status: 'ok', cents: 45, chargedTo: null, usageRef: null, paidBy: 'client', a47Reason: null, alreadyCharged: false } },
  })
}

function service() {
  const storage = {
    upload: vi.fn(async () => ({ error: null })),
    createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://example.supabase.co/${path}` }, error: null }),
    download: async () => ({ data: png, error: null }),
  }
  const query = {
    select: () => query,
    eq: () => query,
    insert: () => query,
    maybeSingle: async () => ({ data: { id: 'asset-new', name: 'Torchlight' }, error: null }),
  }
  return { storage: { from: () => storage }, from: () => query, uploads: storage.upload }
}

function chargeRunsThePaint() {
  const result: { value?: ChargedPaintResult } = {}
  runChargedPaint.mockImplementation(async (_service: unknown, _input: unknown, paint: () => Promise<ChargedPaintResult>) => {
    result.value = await paint()
    return { outcome: 'settled', chargedCents: 40, refundedCents: 5 }
  })
  return result
}

function plannerSays(reply: unknown, usd = 0.004) {
  callOpenRouter.mockImplementation(async (_system: string, _user: string, opts: { attribution?: { onCost?: (usd: number) => void } }) => {
    opts.attribution?.onCost?.(usd)
    return typeof reply === 'string' ? reply : JSON.stringify(reply)
  })
}

function lastSave(): { status: string; slides: Array<Record<string, unknown>>; refine?: Record<string, unknown>; error?: string | null } {
  return savePaintState.mock.calls.at(-1)?.[3]
}

beforeAll(async () => {
  png = await sharp({ create: { width: 64, height: 80, channels: 3, background: '#f4f4f4' } }).png().toBuffer()
  editedPng = await sharp({ create: { width: 64, height: 80, channels: 3, background: '#222222' } }).png().toBuffer()
})

beforeEach(() => {
  vi.clearAllMocks()
  readStyleGeneration.mockResolvedValue(round())
  savePaintState.mockResolvedValue(undefined)
  saveStyleGeneration.mockResolvedValue(true)
  findRunningStyleGeneration.mockResolvedValue(null)
  insertPlannedVariation.mockResolvedValue(V2)
  styleActorStillAuthorised.mockResolvedValue(true)
  fitPaintedToCarousel.mockImplementation(async (bytes: Buffer) => bytes)
  checkLogoArea.mockResolvedValue('pass')
  checkGraphicWords.mockImplementation(async (_png: Buffer, opts: { attribution?: { onCost?: (usd: number) => void } }) => {
    opts.attribution?.onCost?.(0.002)
    return { status: 'match', unexpectedText: [], misspelled: [], missing: [], repeated: [] }
  })
  generateGraphicImage.mockImplementation(async (opts: { attribution?: { onCost?: (usd: number) => void } }) => {
    opts.attribution?.onCost?.(0.04)
    return { bytes: editedPng, contentType: 'image/png', model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
  })
  looksSay({ unasked: () => [], hardToRead: () => [] })
})

/**
 * The after-paint looks, each costing 0.001: the unasked-change look, the readability look
 * (ENG-1732) and finding its flagged lines to measure them (ENG-1754; no boxes unless given).
 */
function looksSay(say: { unasked: () => unknown; hardToRead: () => unknown; boxes?: () => unknown }) {
  callOpenRouterVisionWithFinishReason.mockImplementation(async (system: string, _i: unknown, _u: string, opts: { attribution?: { onCost?: (usd: number) => void } }) => {
    opts.attribution?.onCost?.(0.001)
    if (system.includes('You find lines of words')) return { content: JSON.stringify({ boxes: say.boxes?.() ?? [] }), finishReason: 'stop' }
    const readable = system.includes('can still be read')
    const reply = readable ? say.hardToRead() : say.unasked()
    if (reply instanceof Error) throw reply
    return { content: JSON.stringify(readable ? { hardToRead: reply } : { unasked: reply }), finishReason: 'stop' }
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('paintOneVariation on a version from notes (ENG-1545)', () => {
  it('plans once, keeps the slide no note touches, and edits the other from the earlier slide', async () => {
    listStyleVariations.mockResolvedValue([row(1, painted(1)), refineRow()])
    plannerSays({ slides: [{ slide: 1, change: null }, { slide: 2, change: 'Swap the skyline for a rainy highway' }], whatChanged: 'Swapped the skyline for a rainy highway.' })
    const result = chargeRunsThePaint()
    const svc = service()
    await paintOneVariation(svc as never, job, 'A')

    expect(callOpenRouter).toHaveBeenCalledTimes(1)
    // One paint only: the cover was kept, not repainted.
    expect(generateGraphicImage).toHaveBeenCalledTimes(1)
    const paint = generateGraphicImage.mock.calls[0]![0] as { referenceImageUrls: string[]; referenceLabels: string[]; prompt: string }
    expect(paint.referenceImageUrls).toEqual(['https://example.supabase.co/set/A/v2/ref-1.png'])
    expect(paint.referenceLabels).toEqual(['content'])
    expect(paint.prompt).toContain('Change only this: Swap the skyline for a rainy highway')
    expect(paint.prompt).toContain('"The deal closes in May"')

    const saved = savePaintState.mock.calls.map((call) => call[3]).filter((state) => state.status === 'painting').at(-1)
    expect(saved.refine).toMatchObject({ instructions: [null, 'Swap the skyline for a rainy highway'], whatChanged: 'Swapped the skyline for a rainy highway.' })
    expect(saved.slides[0]).toMatchObject({ path: 'set/A/v1/0.png', assetId: 'asset-v1-0', ready: true, reused: true, costUsd: 0 })
    expect(saved.slides[1]).toMatchObject({ path: 'set/A/v2/1.png', assetId: 'asset-new', ready: true, reused: false })
    expect(saved.slides[1].checks).toMatchObject({ words: 'pass', unasked: [], hardToRead: [] })
    // Its own calls only (planner + paint + word check + readability look + unasked look): no share of the round's reading.
    expect(result.value?.outcome).toBe('painted')
    expect(result.value?.costUsd).toBeCloseTo(0.004 + 0.04 + 0.002 + 0.001 + 0.001, 6)
    expect(result.value?.costComplete).toBe(true)
    // A version from notes that finishes is the one on screen, even after a restore meanwhile.
    expect(lastSave()).toMatchObject({ status: 'ready', restoredAt: expect.any(String) })
  })

  it('repaints an edited slide once when its words still reach the logo, and keeps the clear one', async () => {
    listStyleVariations.mockResolvedValue([row(1, painted(1)), refineRow()])
    plannerSays({ slides: [{ slide: 1, change: null }, { slide: 2, change: 'Move the headline clear of the logo' }], whatChanged: 'Moved the headline.' })
    checkLogoArea.mockResolvedValueOnce('flagged').mockResolvedValueOnce('pass')
    const result = chargeRunsThePaint()
    await paintOneVariation(service() as never, job, 'A')
    expect(generateGraphicImage).toHaveBeenCalledTimes(2)
    expect((generateGraphicImage.mock.calls[1]![0] as { prompt: string }).prompt).toMatch(/put words inside .* where the logo goes/)
    const saved = savePaintState.mock.calls.map((call) => call[3]).filter((state) => state.status === 'painting').at(-1)
    expect(saved.slides[1].checks).toMatchObject({ logoArea: 'pass', words: 'pass' })
    // Both paints are counted.
    expect(result.value?.costUsd).toBeGreaterThan(0.08)
  })

  it('keeps the first paint and its warning when the logo repaint is no clearer', async () => {
    listStyleVariations.mockResolvedValue([row(1, painted(1)), refineRow()])
    plannerSays({ slides: [{ slide: 1, change: null }, { slide: 2, change: 'Move the headline clear of the logo' }], whatChanged: 'Moved the headline.' })
    checkLogoArea.mockResolvedValue('flagged')
    chargeRunsThePaint()
    await paintOneVariation(service() as never, job, 'A')
    expect(generateGraphicImage).toHaveBeenCalledTimes(2)
    const saved = savePaintState.mock.calls.map((call) => call[3]).filter((state) => state.status === 'painting').at(-1)
    expect(saved.slides[1].checks).toMatchObject({ logoArea: 'flagged' })
  })

  it('a re-run paints to the plan it kept and does not ask the planner again', async () => {
    const planned = { instructions: [null, 'Swap the skyline'], whatChanged: 'Swapped the skyline.', costUsd: 0.004, costComplete: true }
    listStyleVariations.mockResolvedValue([row(1, painted(1)), refineRow({ refine: planned })])
    chargeRunsThePaint()
    await paintOneVariation(service() as never, job, 'A')
    expect(callOpenRouter).not.toHaveBeenCalled()
    expect(generateGraphicImage).toHaveBeenCalledTimes(1)
  })

  it('returns the hold, painting nothing, when no note asks for a change the painter can make', async () => {
    listStyleVariations.mockResolvedValue([row(1, painted(1)), refineRow()])
    plannerSays({ slides: [{ slide: 1, change: null }, { slide: 2, change: null }], whatChanged: 'Words come from the story, so they were not changed.' })
    const result = chargeRunsThePaint()
    await paintOneVariation(service() as never, job, 'A')
    expect(generateGraphicImage).not.toHaveBeenCalled()
    expect(result.value?.outcome).toBe('failed')
    expect(savePaintState.mock.calls.some((call) => /Nothing to repaint\. Words come from the story/.test(call[3].error ?? ''))).toBe(true)
    // The empty plan is not kept: a retry of this version plans again instead of copying it unchanged.
    expect(savePaintState.mock.calls.every((call) => call[3].refine === undefined)).toBe(true)
  })

  it('returns the hold when the notes cannot be read into changes', async () => {
    listStyleVariations.mockResolvedValue([row(1, painted(1)), refineRow()])
    plannerSays('not json')
    const result = chargeRunsThePaint()
    await paintOneVariation(service() as never, job, 'A')
    expect(generateGraphicImage).not.toHaveBeenCalled()
    expect(result.value?.outcome).toBe('failed')
  })

  it('keeps what the look found, and paints anyway when the look cannot be taken', async () => {
    listStyleVariations.mockResolvedValue([row(1, painted(1)), refineRow()])
    plannerSays({ slides: [{ slide: 1, change: 'Make the headline red' }, { slide: 2, change: 'Swap the skyline' }], whatChanged: 'Red headline; new photo.' })
    const unasked = [['A palm tree was added'], new Error('vision down')]
    looksSay({ unasked: () => unasked.shift(), hardToRead: () => [] })
    const result = chargeRunsThePaint()
    await paintOneVariation(service() as never, job, 'A')
    const saved = savePaintState.mock.calls.map((call) => call[3]).filter((state) => state.status === 'painting').at(-1)
    expect(saved.slides[0].checks.unasked).toEqual(['A palm tree was added'])
    expect(saved.slides[1].checks.unasked).toBeNull()
    expect(result.value?.outcome).toBe('painted')
  })

  it.each([
    ['with', 'logo.png'],
    ['without', null],
  ])('asks the unasked look to pass words recoloured to read, %s a laid logo, with room to answer (ENG-1740)', async (_label, logoPath) => {
    const withLogo = round()
    withLogo.inputs.brand = { ...withLogo.inputs.brand!, logoPath }
    readStyleGeneration.mockResolvedValue(withLogo)
    listStyleVariations.mockResolvedValue([row(1, painted(1)), refineRow()])
    plannerSays({ slides: [{ slide: 1, change: null }, { slide: 2, change: 'Make the page background navy' }], whatChanged: 'Navy page.' })
    chargeRunsThePaint()
    await paintOneVariation(service() as never, job, 'A')
    const look = callOpenRouterVisionWithFinishReason.mock.calls.find((call) => !String(call[0]).includes('can still be read'))!
    expect(look[0]).toContain('Words given a new colour so they still read clearly on a colour the request changed are part of the request')
    // Only a logo we laid is ignored: without a logo file, a painted one is the painter's change.
    expect(String(look[0]).includes('ignore that logo and any plate or box behind it. A second logo anywhere else is a change.')).toBe(logoPath !== null)
    expect(look[3]).toMatchObject({ maxTokens: 1500, tag: 'style-set.refine-check' })
    const saved = savePaintState.mock.calls.map((call) => call[3]).filter((state) => state.status === 'painting').at(-1)
    expect(saved.slides[1].checks.logo).toBe(logoPath ? 'laid' : 'missing')
  })

  it('repaints an edited slide once when its words no longer read on the new ground, and keeps the readable one (ENG-1732)', async () => {
    listStyleVariations.mockResolvedValue([row(1, painted(1)), refineRow()])
    plannerSays({ slides: [{ slide: 1, change: null }, { slide: 2, change: 'Make the page background deep navy' }], whatChanged: 'Navy page on slide 2.' })
    const hard = [['The deal closes in May'], []]
    looksSay({ unasked: () => [], hardToRead: () => hard.shift() })
    const result = chargeRunsThePaint()
    await paintOneVariation(service() as never, job, 'A')
    expect(generateGraphicImage).toHaveBeenCalledTimes(2)
    const retryPrompt = (generateGraphicImage.mock.calls[1]![0] as { prompt: string }).prompt
    expect(retryPrompt).toContain('These words: "The deal closes in May" now blend into the colour behind them')
    expect(retryPrompt).toContain('Change only this: Make the page background deep navy')
    const saved = savePaintState.mock.calls.map((call) => call[3]).filter((state) => state.status === 'painting').at(-1)
    expect(saved.slides[1].checks).toMatchObject({ words: 'pass', hardToRead: [] })
    expect(result.value?.costUsd).toBeGreaterThan(0.08)
  })

  it('clears a flagged line whose words measure readable on their ground, with no repaint (ENG-1754)', async () => {
    const plain = editedPng
    // Light blue words on a navy page, about 4.6:1: the production line the look flagged on 28 Oct.
    const bars = Array.from({ length: 6 }, (_, n) => `<rect x="${20 + n * 60}" y="200" width="40" height="60" fill="#5b94ca"/>`).join('')
    editedPng = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><rect width="400" height="500" fill="#05255a"/>${bars}</svg>`)).png().toBuffer()
    try {
      listStyleVariations.mockResolvedValue([row(1, painted(1)), refineRow()])
      plannerSays({ slides: [{ slide: 1, change: null }, { slide: 2, change: 'Make the page background deep navy' }], whatChanged: 'Navy page.' })
      looksSay({ unasked: () => [], hardToRead: () => ['The deal closes in May'], boxes: () => [{ text: 'The deal closes in May', box_2d: [380, 30, 540, 970] }] })
      const result = chargeRunsThePaint()
      await paintOneVariation(service() as never, job, 'A')
      expect(generateGraphicImage).toHaveBeenCalledTimes(1)
      const saved = savePaintState.mock.calls.map((call) => call[3]).filter((state) => state.status === 'painting').at(-1)
      expect(saved.slides[1].checks.hardToRead).toEqual([])
      expect(result.value?.outcome).toBe('painted')
    } finally {
      editedPng = plain
    }
  })

  it('keeps the first paint and flags the words when the readability repaint reads no better (ENG-1732)', async () => {
    listStyleVariations.mockResolvedValue([row(1, painted(1)), refineRow()])
    plannerSays({ slides: [{ slide: 1, change: null }, { slide: 2, change: 'Make the headline bright red' }], whatChanged: 'Red headline.' })
    looksSay({ unasked: () => [], hardToRead: () => ['The deal closes in May'] })
    chargeRunsThePaint()
    await paintOneVariation(service() as never, job, 'A')
    expect(generateGraphicImage).toHaveBeenCalledTimes(2)
    const saved = savePaintState.mock.calls.map((call) => call[3]).filter((state) => state.status === 'painting').at(-1)
    expect(saved.slides[1].checks.hardToRead).toEqual(['The deal closes in May'])
  })

  it('a readability repaint that loses words or reaches the logo is not kept (ENG-1732)', async () => {
    listStyleVariations.mockResolvedValue([row(1, painted(1)), refineRow()])
    plannerSays({ slides: [{ slide: 1, change: null }, { slide: 2, change: 'Make the page background deep navy' }], whatChanged: 'Navy page.' })
    const hard = [['The deal closes in May'], []]
    looksSay({ unasked: () => [], hardToRead: () => hard.shift() })
    checkLogoArea.mockResolvedValueOnce('pass').mockResolvedValueOnce('flagged')
    chargeRunsThePaint()
    await paintOneVariation(service() as never, job, 'A')
    expect(generateGraphicImage).toHaveBeenCalledTimes(2)
    const saved = savePaintState.mock.calls.map((call) => call[3]).filter((state) => state.status === 'painting').at(-1)
    expect(saved.slides[1].checks).toMatchObject({ logoArea: 'pass', hardToRead: ['The deal closes in May'] })
  })

  it('a readability repaint whose words read worse, or whose logo look could not run, is not kept (ENG-1732)', async () => {
    for (const worse of ['words', 'logo look'] as const) {
      vi.clearAllMocks()
      readStyleGeneration.mockResolvedValue(round())
      savePaintState.mockResolvedValue(undefined)
      styleActorStillAuthorised.mockResolvedValue(true)
      fitPaintedToCarousel.mockImplementation(async (bytes: Buffer) => bytes)
      checkLogoArea.mockResolvedValue('pass')
      if (worse === 'logo look') checkLogoArea.mockResolvedValueOnce('pass').mockRejectedValueOnce(new Error('sharp down'))
      checkGraphicWords.mockResolvedValue({ status: 'match', unexpectedText: [], misspelled: [], missing: [], repeated: [] })
      if (worse === 'words') {
        checkGraphicWords.mockResolvedValueOnce({ status: 'match', unexpectedText: [], misspelled: [], missing: [], repeated: [] })
          .mockResolvedValueOnce({ status: 'mismatch', unexpectedText: ['EXTRA'], misspelled: [], missing: [], repeated: [] })
      }
      listStyleVariations.mockResolvedValue([row(1, painted(1)), refineRow()])
      plannerSays({ slides: [{ slide: 1, change: null }, { slide: 2, change: 'Make the page background deep navy' }], whatChanged: 'Navy page.' })
      const hard = [['The deal closes in May'], []]
      looksSay({ unasked: () => [], hardToRead: () => hard.shift() })
      chargeRunsThePaint()
      await paintOneVariation(service() as never, job, 'A')
      expect(generateGraphicImage, worse).toHaveBeenCalledTimes(2)
      const saved = savePaintState.mock.calls.map((call) => call[3]).filter((state) => state.status === 'painting').at(-1)
      expect(saved.slides[1].checks, worse).toMatchObject({ words: 'pass', logoArea: 'pass', hardToRead: ['The deal closes in May'] })
    }
  })

  it('skips the readability repaint when it would leave no room for the next edited slide, but not on the last one (ENG-1732)', async () => {
    const start = Date.now()
    let calls = 0
    // The step's clock reads its start once, then 200 s in: room for one repaint, not for a repaint and another slide.
    vi.spyOn(Date, 'now').mockImplementation(() => (calls++ === 0 ? start : start + 200_000))
    listStyleVariations.mockResolvedValue([row(1, painted(1)), refineRow()])
    plannerSays({ slides: [{ slide: 1, change: 'Make the page background deep navy' }, { slide: 2, change: 'Make the page background deep navy' }], whatChanged: 'Navy pages.' })
    looksSay({ unasked: () => [], hardToRead: () => ['Kenya sells a stake'] })
    chargeRunsThePaint()
    await paintOneVariation(service() as never, job, 'A')
    // Cover: painted once (the end slide still waits). End: painted, then repainted once.
    expect(generateGraphicImage).toHaveBeenCalledTimes(3)
  })

  it('paints once and records no verdict when the readability look cannot be taken (ENG-1732)', async () => {
    listStyleVariations.mockResolvedValue([row(1, painted(1)), refineRow()])
    plannerSays({ slides: [{ slide: 1, change: null }, { slide: 2, change: 'Make the page background deep navy' }], whatChanged: 'Navy page.' })
    looksSay({ unasked: () => [], hardToRead: () => new Error('vision down') })
    const result = chargeRunsThePaint()
    await paintOneVariation(service() as never, job, 'A')
    expect(generateGraphicImage).toHaveBeenCalledTimes(1)
    const saved = savePaintState.mock.calls.map((call) => call[3]).filter((state) => state.status === 'painting').at(-1)
    expect(saved.slides[1].checks.hardToRead).toBeNull()
    expect(result.value?.outcome).toBe('painted')
  })

  it('a kept slide is not earlier spend: a clean failure before any paint is still a definite one', async () => {
    const planned = { instructions: [null, 'Swap the skyline'], whatChanged: 'Swapped the skyline.', costUsd: 0.004, costComplete: true }
    const kept = { role: 'cover', label: 'Cover', path: 'set/A/v1/0.png', ready: true, assetId: 'asset-v1-0', checks: null, costUsd: 0, costComplete: true, reused: true }
    listStyleVariations.mockResolvedValue([row(1, painted(1)), refineRow({ refine: planned, status: 'painting', done: 1, slides: [kept, { role: 'end', label: 'End', path: 'set/A/v2/1.png', ready: false, assetId: null, checks: null }] })])
    const svc = service()
    svc.storage.from = () => ({ ...service().storage, download: async () => ({ data: null, error: { message: 'gone' } }) }) as never
    const result = chargeRunsThePaint()
    await paintOneVariation(svc as never, job, 'A')
    expect(result.value?.outcome).toBe('failed')
  })
})

describe('openRefine (ENG-1545)', () => {
  beforeEach(() => {
    readStyleGeneration.mockResolvedValue(round('ready', 'done'))
  })

  it('opens version 2 on the version the notes are on, with the notes frozen on its plan', async () => {
    listStyleVariations.mockResolvedValue([row(1, painted(1))])
    const opened = await openRefine(service() as never, job, 'A', { fromVersion: 1, notes: NOTES })
    expect(opened).toMatchObject({ version: 2, variationId: V2 })
    expect(opened.usageCents).toBeGreaterThan(0)
    const [, , , input, paint] = insertPlannedVariation.mock.calls[0]!
    expect(input).toMatchObject({ letter: 'A', version: 2, parentVariationId: V1, parent: { letter: 'A', version: 1 } })
    expect(input.spec.refine).toEqual({ fromVersion: 1, notes: NOTES })
    expect(paint).toMatchObject({ status: 'queued', done: 0, total: 2 })
    expect(paint.slides[1].path).toMatch(/\/A\/v2\/1\.png$/)
    // The round reopens, as for a retry.
    expect(saveStyleGeneration.mock.calls[0]![4]).toBe('running')
  })

  it('refuses while the round paints, a version that is not painted, a slide it does not have, and a fourth refine', async () => {
    readStyleGeneration.mockResolvedValueOnce(round('running'))
    listStyleVariations.mockResolvedValue([row(1, painted(1))])
    await expect(openRefine(service() as never, job, 'A', { fromVersion: 1, notes: NOTES })).rejects.toMatchObject({ status: 409 })

    listStyleVariations.mockResolvedValue([row(1, { ...painted(1), status: 'failed' })])
    await expect(openRefine(service() as never, job, 'A', { fromVersion: 1, notes: NOTES })).rejects.toMatchObject({ status: 409 })

    listStyleVariations.mockResolvedValue([row(1, painted(1))])
    await expect(openRefine(service() as never, job, 'A', { fromVersion: 1, notes: [{ slide: 5, zone: 'photo', text: 'x' }] })).rejects.toMatchObject({ status: 400 })

    const refined = (version: number, status = 'ready') => ({ ...row(version, painted(version, { status })), id: `66666666-6666-4666-8666-66666666666${version}`, spec: { ...SPEC, refine: { fromVersion: 1, notes: NOTES } } }) as VariationRowForView
    listStyleVariations.mockResolvedValue([row(1, painted(1)), refined(2), refined(3), refined(4)])
    await expect(openRefine(service() as never, job, 'A', { fromVersion: 1, notes: NOTES })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/already has 3 versions/) })
    // A failed refine does not use one up.
    listStyleVariations.mockResolvedValue([row(1, painted(1)), refined(2), refined(3), refined(4, 'failed')])
    await expect(openRefine(service() as never, job, 'A', { fromVersion: 1, notes: NOTES })).resolves.toMatchObject({ version: 5 })
    expect(insertPlannedVariation).toHaveBeenCalledTimes(1)
  })

  it('a second click loses with 409 and leaves the round open for the first click\'s job', async () => {
    listStyleVariations.mockResolvedValue([row(1, painted(1))])
    insertPlannedVariation.mockRejectedValueOnce(Object.assign(new Error('duplicate key'), { code: '23505' }))
    await expect(openRefine(service() as never, job, 'A', { fromVersion: 1, notes: NOTES })).rejects.toMatchObject({ status: 409, message: 'That set is already being changed.' })
    // Only the reopen was written: the round was not closed under the first click's job.
    expect(saveStyleGeneration).toHaveBeenCalledTimes(1)
    expect(saveStyleGeneration.mock.calls[0]![4]).toBe('running')
  })
})

describe('the current version (ENG-1545)', () => {
  it('is the newest painted version; a refine still painting or failed never replaces it', () => {
    expect(currentVariation([row(1, painted(1)), refineRow()], 'A')?.version).toBe(1)
    expect(currentVariation([row(1, painted(1)), row(2, painted(2, { status: 'failed' }))], 'A')?.version).toBe(1)
    expect(currentVariation([row(1, painted(1)), row(2, painted(2))], 'A')?.version).toBe(2)
    // Restored last wins.
    expect(currentVariation([row(1, painted(1, { restoredAt: '2026-10-27T09:00:00.000Z' })), row(2, painted(2))], 'A')?.version).toBe(1)
    // Nothing painted yet: the newest row, so a painting or failed first version still shows.
    expect(currentVariation([row(1, { ...painted(1), status: 'painting' })], 'A')?.version).toBe(1)
  })

  it('the round view shows the current version, every version, the quote, and another version on request', () => {
    const rows = [row(1, painted(1)), row(2, painted(2, { refine: { instructions: [null, 'x'], whatChanged: 'New photo.', costUsd: 0, costComplete: true } }), { spec: { ...SPEC, refine: { fromVersion: 1, notes: NOTES } } as VariationRowForView['spec'] })]
    const view = styleGenerationView({ id: ROUND, status: 'ready', inputs: inputs('done'), variations: rows, sign: (path) => `signed:${path}`, refineHoldCents: 45 })
    const a = view.variations[0]!
    expect(a).toMatchObject({ version: 2, currentVersion: 2, refineQuote: { usageCents: 45 } })
    expect(a.versions.map((v) => [v.version, v.isCurrent, v.isLatest])).toEqual([[1, false, false], [2, true, true]])
    expect(a.versions[1]).toMatchObject({ notes: NOTES, whatChanged: 'New photo.', unaskedChanges: [] })
    const older = styleGenerationView({ id: ROUND, status: 'ready', inputs: inputs('done'), variations: rows, sign: (path) => `signed:${path}`, show: { letter: 'A', version: 1 } })
    expect(older.variations[0]).toMatchObject({ version: 1, currentVersion: 2 })
    expect(older.variations[0]!.slides[0]!.url).toBe('signed:set/A/v1/0.png')
  })

  it('a refine that fails leaves a charged round ready, not failed', async () => {
    readStyleGeneration.mockResolvedValue(round('running'))
    listStyleVariations.mockResolvedValue([row(1, painted(1)), row(2, painted(2, { status: 'failed' }))])
    await finishStyleRound(service() as never, job)
    expect(saveStyleGeneration.mock.calls.at(-1)![4]).toBe('ready')
  })

  it('restores a painted version, and refuses while a newer one paints', async () => {
    readStyleGeneration.mockResolvedValue(round('ready', 'done'))
    listStyleVariations.mockResolvedValue([row(1, painted(1)), row(2, painted(2))])
    await expect(restoreVariationVersion(service() as never, job, 'A', 1)).resolves.toEqual({ letter: 'A', currentVersion: 1 })
    expect(lastSave()).toMatchObject({ status: 'ready', restoredAt: expect.any(String) })
    listStyleVariations.mockResolvedValue([row(1, painted(1)), refineRow({ status: 'painting' })])
    await expect(restoreVariationVersion(service() as never, job, 'A', 1)).rejects.toMatchObject({ status: 409 })
  })
})

describe('a letter removed after 30 days unsaved (ENG-2419)', () => {
  const removed = (version: number) => ({ ...painted(version), status: 'failed', error: UNSAVED_LETTER_REMOVED, removed: true })

  it('records activity on the round before reading it, so it waits out a removal running at that moment', async () => {
    readStyleGeneration.mockResolvedValue(round('ready', 'done'))
    listStyleVariations.mockResolvedValue([row(1, painted(1)), row(2, painted(2))])
    touchStyleRound.mockClear()
    await restoreVariationVersion(service() as never, job, 'A', 1)
    expect(touchStyleRound).toHaveBeenCalledWith(expect.anything(), WS, ROUND)
    expect(touchStyleRound.mock.invocationCallOrder[0]).toBeLessThan(readStyleGeneration.mock.invocationCallOrder.at(-1)!)
  })

  it('a round whose painted letters were removed stays ready when another letter fails again', async () => {
    readStyleGeneration.mockResolvedValue(round('running'))
    listStyleVariations.mockResolvedValue([
      row(1, { ...removed(1), removedFrom: 'ready' }),
      row(1, { ...painted(1), status: 'failed', error: 'Did not paint' }, { id: V2, letter: 'B' }),
    ])
    await finishStyleRound(service() as never, job)
    expect(saveStyleGeneration.mock.calls.at(-1)![4]).toBe('ready')
    // Review: v1 painted, then a refine v2 failed; both removed. The newest is the failed one.
    listStyleVariations.mockResolvedValue([
      row(1, { ...removed(1), removedFrom: 'ready' }),
      row(2, { ...removed(2), removedFrom: 'failed' }),
    ])
    await finishStyleRound(service() as never, job)
    expect(saveStyleGeneration.mock.calls.at(-1)![4]).toBe('ready')
    listStyleVariations.mockResolvedValue([
      row(1, { ...removed(1), removedFrom: 'failed' }),
      row(1, { ...painted(1), status: 'failed', error: 'Did not paint' }, { id: V2, letter: 'B' }),
    ])
    await finishStyleRound(service() as never, job)
    expect(saveStyleGeneration.mock.calls.at(-1)![4]).toBe('failed')
  })

  it('cannot be restored, refined or tried again, and its slides are not signed', async () => {
    readStyleGeneration.mockResolvedValue(round('ready', 'done'))
    listStyleVariations.mockResolvedValue([row(1, removed(1)), row(2, removed(2))])
    await expect(restoreVariationVersion(service() as never, job, 'A', 1)).rejects.toMatchObject({ status: 409 })
    await expect(openRefine(service() as never, job, 'A', { fromVersion: 2, notes: [{ slide: 1, text: 'Bigger title' }] } as never)).rejects.toMatchObject({ status: 409 })
    await expect(openRetry(service() as never, job, 'A')).rejects.toMatchObject({ status: 409, message: UNSAVED_LETTER_REMOVED })
    expect(insertPlannedVariation).not.toHaveBeenCalled()
    const view = styleGenerationView({ id: ROUND, status: 'ready', inputs: inputs('done'), variations: [row(1, removed(1)), row(2, removed(2))], sign: () => null } as never)
    expect(view.variations[0]).toMatchObject({ status: 'failed', error: UNSAVED_LETTER_REMOVED, removed: true })
  })
})

describe('readability (ENG-1732)', () => {
  it('the repaint note quotes only lines from the planned line, never a misread fragment', () => {
    const line = 'A hummingbird hovers beside orange blooms'
    expect(readableRepaintHint(['A HUMMINGBIRD', 'HO', 'ORANGE BLOSSOMS'], line)).toMatch(/^These words: "A hummingbird" now blend/)
    expect(readableRepaintHint(['HO'], line)).toMatch(/^Some words now blend/)
    // A run of letters inside words is a fragment, not a line.
    expect(readableRepaintHint(['nge blo', 'ummingbird hov'], line)).toMatch(/^Some words now blend/)
    expect(readableRepaintHint(['2028 PRODUCTION.'], 'Footage shows a demo ahead of planned 2028 production.')).toContain('"2028 production."')
  })

  it('the slide warning names the words, and a version lists them', () => {
    expect(slideReadabilityWarning({ checks: { words: 'pass', unplanned: [], hardToRead: ['2028 PRODUCTION.'] } })).toBe('Hard to read on the new colours: 2028 PRODUCTION.')
    expect(slideReadabilityWarning({ checks: { words: 'pass', unplanned: [], hardToRead: null } })).toBeNull()
    const v2 = row(2, { ...painted(2), slides: painted(2).slides.map((slide, index) => ({ ...slide, checks: { ...slide.checks, hardToRead: index === 0 ? ['2028 PRODUCTION.'] : [] } })) })
    const view = styleGenerationView({ id: ROUND, status: 'ready', inputs: inputs('done'), variations: [row(1, painted(1)), v2], sign: () => null } as never)
    expect(view.variations[0]!.versions.at(-1)!.hardToRead).toEqual(['2028 PRODUCTION.'])
  })
})
