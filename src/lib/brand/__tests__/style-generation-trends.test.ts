// @vitest-environment node
/**
 * ENG-1550 — a trends round paints each set from its own format's wireframe, in the brand's whole
 * look, with the story photo only where the format has a photo.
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
}))

vi.mock('@/lib/brand/style-generation-store', async (orig) => {
  const actual = await orig<typeof import('@/lib/brand/style-generation-store')>()
  return { ...actual, readStyleGeneration, listStyleVariations, savePaintState, saveStyleGeneration, findRunningStyleGeneration, insertPlannedVariation, touchStyleRound: vi.fn(async () => undefined) }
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
import { styleGenerationView, type StyleGenerationInputs, type VariationRowForView } from '@/lib/brand/style-generation-contract'
import { NO_PHOTO_NOTE } from '@/lib/brand/style-generation-plan'
import { paintOneVariation } from '@/lib/brand/style-generation-run'


const WS = '11111111-1111-4111-8111-111111111111'
const KIT = '22222222-2222-4222-8222-222222222222'
const ROUND = '33333333-3333-4333-8333-333333333333'
const VARIATION = '44444444-4444-4444-8444-444444444444'
const ACTOR = '88888888-8888-4888-8888-888888888888'
const LINES = ['Kenya sells a stake', 'The deal closes in May']
const job = { workspaceId: WS, generationId: ROUND, actorUserId: ACTOR }
const FORMATS = ['seventy-thirty', 'text-note', 'stat-card', 'quote-card', 'headline-on-photo']

let png: Buffer

function inputs(): StyleGenerationInputs {
  return {
    version: 1,
    mode: 'trends',
    trends: {
      formatIds: FORMATS,
      filled: ['stat-card', 'quote-card', 'headline-on-photo'],
      wireframes: Object.fromEntries(['A', 'B', 'C', 'D', 'E'].map((letter) => [letter, [0, 1, 2].map((i) => `trend/${letter}/${i}.png`)])),
    },
    kind: 'image_carousel',
    stage: 'painting',
    approved: true,
    source: {},
    reference: null,
    brand: {
      colours: ['#111111'], headingFont: 'Newsreader', bodyFont: 'Inter', headingCatalogId: KIT, bodyCatalogId: KIT,
      lookInWords: 'quiet navy', palette: { background: '#111111', foreground: '#ffffff', accent: '#00b889' },
      logoPath: null, logoPlacement: null,
    },
    story: { contentOutputId: 'piece', title: LINES[0]!, lines: LINES, photos: ['story/photo.jpg'] },
    layout: [],
    reading: { keep: [], leaveOut: [] },
    quote: { usageCents: 265, minutes: 3, roundsLeftThisWeek: 2 },
    error: null,
  } as StyleGenerationInputs
}

function variation(letter: 'A' | 'B') {
  return {
    id: VARIATION,
    letter,
    version: 1,
    spec: { roles: [] },
    paint_state: {
      status: 'queued', name: letter === 'A' ? '70/30 split' : 'Text-only note', description: '', done: 0, total: 2,
      slides: [0, 1].map((index) => ({ role: index === 0 ? 'cover' : 'end', label: index === 0 ? 'Cover' : 'End', path: `set/${letter}/v1/${index}.png`, ready: false, assetId: null, checks: null })),
    },
    charge_status: 'held',
    charge: { result: { status: 'ok' } },
  }
}

function service() {
  const storage = {
    upload: async () => ({ error: null }),
    createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://example.supabase.co/${path}` }, error: null }),
    download: async () => ({ data: null, error: { message: 'none' } }),
  }
  const query = { select: () => query, eq: () => query, insert: () => query, maybeSingle: async () => ({ data: { id: 'asset-new', name: 'Torchlight' }, error: null }) }
  return { storage: { from: () => storage }, from: () => query }
}

beforeAll(async () => {
  png = await sharp({ create: { width: 64, height: 80, channels: 3, background: '#f4f4f4' } }).png().toBuffer()
})

beforeEach(() => {
  vi.clearAllMocks()
  readStyleGeneration.mockResolvedValue({ id: ROUND, workspaceId: WS, brandKitId: KIT, status: 'running', createdBy: ACTOR, workflowRunId: 'run-1', updatedAt: '2026-10-27T00:00:00.000Z', inputs: inputs() })
  savePaintState.mockResolvedValue(undefined)
  styleActorStillAuthorised.mockResolvedValue(true)
  fitPaintedToCarousel.mockImplementation(async (bytes: Buffer) => bytes)
  checkLogoArea.mockResolvedValue('pass')
  checkGraphicWords.mockResolvedValue({ status: 'match', unexpectedText: [], misspelled: [], missing: [], repeated: [] })
  generateGraphicImage.mockImplementation(async () => ({ bytes: png, contentType: 'image/png', model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
  runChargedPaint.mockImplementation(async (_s: unknown, _i: unknown, paint: () => Promise<ChargedPaintResult>) => { await paint(); return { outcome: 'settled' } })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('paintOneVariation on a trends round (ENG-1550)', () => {
  it('shows each slide its own format wireframe and the story photo, in the brand\'s whole look', async () => {
    listStyleVariations.mockResolvedValue([variation('A')])
    await paintOneVariation(service() as never, job, 'A')
    const [cover, end] = generateGraphicImage.mock.calls.map((call) => call[0] as { referenceImageUrls: string[]; referenceLabels: string[]; prompt: string })
    expect(cover!.referenceImageUrls).toEqual(['https://example.supabase.co/trend/A/0.png', 'https://example.supabase.co/story/photo.jpg'])
    expect(cover!.referenceLabels).toEqual(['layout', 'content'])
    expect(cover!.prompt).toContain('The photo fills the top 70% edge to edge')
    expect(cover!.prompt).toContain("The brand's own look")
    // The end slide is the same series, on the format's end wireframe; it has no photo.
    expect(end!.referenceImageUrls).toEqual(['https://example.supabase.co/set/A/v1/0.png', 'https://example.supabase.co/trend/A/2.png'])
    expect(end!.referenceLabels).toEqual(['same series', 'layout'])
  })

  it('a four-slide set maps its middles to the middle wireframe and gives a collage only real photos', async () => {
    readStyleGeneration.mockResolvedValue({ id: ROUND, workspaceId: WS, brandKitId: KIT, status: 'running', createdBy: ACTOR, workflowRunId: 'run-1', updatedAt: '2026-10-27T00:00:00.000Z',
      inputs: { ...inputs(), trends: { ...inputs().trends!, formatIds: ['photo-dump', 'text-note', 'stat-card', 'quote-card', 'headline-on-photo'] }, story: { ...inputs().story!, photos: ['story/one.jpg', 'story/two.jpg'] } } })
    const four = variation('A')
    four.paint_state.slides = [0, 1, 2, 3].map((index) => ({ role: index === 0 ? 'cover' : index === 3 ? 'end' : 'middle', label: `S${index}`, path: `set/A/v1/${index}.png`, ready: false, assetId: null, checks: null })) as typeof four.paint_state.slides
    four.paint_state.total = 4
    listStyleVariations.mockResolvedValue([four])
    await paintOneVariation(service() as never, job, 'A')
    const calls = generateGraphicImage.mock.calls.map((call) => call[0] as { referenceImageUrls: string[]; prompt: string })
    // Cover: three photo boxes, two real photos — both given, none invented.
    expect(calls[0]!.referenceImageUrls).toEqual(['https://example.supabase.co/trend/A/0.png', 'https://example.supabase.co/story/one.jpg', 'https://example.supabase.co/story/two.jpg'])
    expect(calls[0]!.prompt).toContain('Never invent a news photo')
    expect(calls[1]!.referenceImageUrls[1]).toBe('https://example.supabase.co/trend/A/1.png')
    expect(calls[2]!.referenceImageUrls[1]).toBe('https://example.supabase.co/trend/A/1.png')
    expect(calls[3]!.referenceImageUrls).toEqual(['https://example.supabase.co/set/A/v1/0.png', 'https://example.supabase.co/trend/A/2.png'])
  })

  it('ENG-1777: a story with no photo gets colour blocks, never a made-up photo', async () => {
    readStyleGeneration.mockResolvedValue({ id: ROUND, workspaceId: WS, brandKitId: KIT, status: 'running', createdBy: ACTOR, workflowRunId: 'run-1', updatedAt: '2026-10-27T00:00:00.000Z',
      inputs: { ...inputs(), story: { ...inputs().story!, photos: [] } } })
    listStyleVariations.mockResolvedValue([variation('A')])
    await paintOneVariation(service() as never, job, 'A')
    const cover = generateGraphicImage.mock.calls[0]![0] as { referenceImageUrls: string[]; prompt: string }
    expect(cover.referenceImageUrls).toEqual(['https://example.supabase.co/trend/A/0.png'])
    expect(cover.prompt).toContain('You are given no photos: fill every photo box with a solid brand colour.')
    expect(cover.prompt).toContain(NO_PHOTO_NOTE)
  })

  it('fails before any paint (hold returned) when a wireframe cannot be read', async () => {
    readStyleGeneration.mockResolvedValue({ id: ROUND, workspaceId: WS, brandKitId: KIT, status: 'running', createdBy: ACTOR, workflowRunId: 'run-1', updatedAt: '2026-10-27T00:00:00.000Z',
      inputs: { ...inputs(), trends: { ...inputs().trends!, wireframes: { A: ['trend/A/0.png'] } } } })
    listStyleVariations.mockResolvedValue([variation('A')])
    const seen: { outcome?: string } = {}
    runChargedPaint.mockImplementation(async (_s: unknown, _i: unknown, paint: () => Promise<ChargedPaintResult>) => { seen.outcome = (await paint()).outcome; return { outcome: 'refunded' } })
    await paintOneVariation(service() as never, job, 'A')
    expect(generateGraphicImage).not.toHaveBeenCalled()
    expect(seen.outcome).toBe('failed')
  })

  it('a words-only format is never handed the story photo', async () => {
    listStyleVariations.mockResolvedValue([variation('B')])
    await paintOneVariation(service() as never, job, 'B')
    const cover = generateGraphicImage.mock.calls[0]![0] as { referenceImageUrls: string[] }
    expect(cover.referenceImageUrls).toEqual(['https://example.supabase.co/trend/B/0.png'])
  })

  it('the round view names each set\'s format and its tags', () => {
    const rows = [{ ...variation('A'), paint_state: { ...variation('A').paint_state, status: 'ready' }, charge_status: 'settled', adopted_reference_set_id: null, preview_paths: [], created_at: '2026-10-27T00:00:00.000Z' }] as unknown as VariationRowForView[]
    const view = styleGenerationView({ id: ROUND, status: 'ready', inputs: inputs(), variations: rows, sign: () => null, trendTags: (id) => (id === 'seventy-thirty' ? ['Breaking'] : []) })
    expect(view.variations[0]).toMatchObject({ trendFormatId: 'seventy-thirty', suggestedTags: ['Breaking'] })
  })
})
