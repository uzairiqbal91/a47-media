import sharp from 'sharp'
/**
 * ENG-2231 PR C (Andre, 22 Nov) — a single Graphic whose brief asks the picture to show a real, named person follows
 * the carousel's rules: their likeness with the "AI-generated image" label and the `ai_person_likeness` hold; a
 * refusal tries one other model; both refusing paints no person and says why; a name nobody could place keeps the
 * figure ban and holds the graphic; a stored real photo comes first.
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
  buildPrompt: vi.fn(),
  classify: vi.fn(),
  stampLabel: vi.fn(),
  figure: vi.fn(),
  manifest: vi.fn(),
}))

vi.mock('@/lib/content/render-html-carousel', () => ({
  loadHtmlCarouselContext: (...args: unknown[]) => mocks.loadContext(...args),
}))
vi.mock('@/lib/content/carousel-reference-manifest', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-reference-manifest')>()),
  buildCarouselReferenceManifests: async (params: unknown) => {
    mocks.manifest(params)
    return [{ entries: [{ url: 'https://refs.example/style.png', role: 'style' }], logoStamped: false }]
  },
  carouselBrandIsolationReasonCodes: () => [],
  sanitizeCarouselReferenceManifest: (manifest: unknown) => manifest,
}))
vi.mock('@/lib/ai/generate-graphic-image', async (original) => ({
  ...(await original<typeof import('@/lib/ai/generate-graphic-image')>()),
  generateGraphicImage: (...args: unknown[]) => mocks.generate(...args),
}))
vi.mock('@/lib/ai/graphic-paint-prompt', () => ({
  GRAPHIC_PAINT_PROMPT_VERSION: 'test-v1',
  buildGraphicPaintPrompt: (params: unknown) => mocks.buildPrompt(params),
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
vi.mock('@/lib/content/carousel-entity-classifier', () => ({
  classifyCarouselEntities: (...args: unknown[]) => mocks.classify(...args),
}))
vi.mock('@/lib/content/ai-image-label', () => ({
  stampAiImageLabel: (...args: unknown[]) => mocks.stampLabel(...args),
}))
vi.mock('@/lib/content/generated-figure-check', () => ({
  checkGeneratedFigure: (...args: unknown[]) => mocks.figure(...args),
  FIGURE_CHECK_TIMEOUT_MS: 30_000,
}))

import { GraphicModerationError } from '@/lib/ai/generate-graphic-image'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { personCheckOptions, renderGraphicForRun } from '@/lib/content/render-graphic'

const match = { status: 'match', cutAtEdge: [] }
const portrait = 'A photo-real portrait of Mattar Al Tayer at the road works'

function painted(tag: string, model = 'gpt-image-2.5-flare') {
  return { bytes: Buffer.from(tag), contentType: 'image/png', model, fellBackFrom: [], referenceTrace: [] }
}

function serviceClient() {
  const single = async () => ({ data: { client_workspace_id: 'ws-1', metadata: {} } })
  return {
    from: () => ({ select: () => ({ eq: () => ({ single }) }) }),
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://storage.example/${path}` } }),
      }),
    },
  } as unknown as SupabaseClient
}

function context(visualDirection: string, asset: Record<string, unknown> = { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' }, resolvedImageUrl?: string) {
  return {
    carouselCopy: { picture_brief: { headline: 'The RTA chief', elements: [], visual_direction: visualDirection, wordless: false } },
    articleTitle: 'Al Ittihad Road upgrade',
    articleSummary: 'Eight new bridges.',
    input: {
      contentOutputId: 'output-1',
      theme: { brandName: 'Example' },
      styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slides: [{ position: 1, kind: 'cover', headline: 'The RTA chief', body: '', asset, ...(resolvedImageUrl ? { resolvedImageUrl } : {}) }],
    },
    styleReferenceAssetIds: [],
    adHocStyleReferenceUrls: [],
  }
}

const completedSlide = () => {
  const completed = mocks.completeVariant.mock.calls.at(-1)![0] as {
    status: string
    qaSnapshot: { reasonCodes: string[]; safeSummary: string }
    renderMetadata: { slides: Array<Record<string, unknown>> }
  }
  return { completed, slide: completed.renderMetadata.slides?.[0] }
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset()
  mocks.buildPrompt.mockImplementation(() => 'prompt')
  mocks.loadContext.mockResolvedValue(context(portrait))
  mocks.createVariant.mockResolvedValue({ id: 'variant-1', status: 'rendering' })
  mocks.completeVariant.mockImplementation(async (params: Record<string, unknown>) => ({ id: 'variant-1', ...params }))
  mocks.normalize.mockImplementation(async (params: { bytes: Buffer }) => ({ png: params.bytes, geometry: null, verdict: undefined, wordBoxes: [] }))
  mocks.check.mockResolvedValue(match)
  mocks.classify.mockResolvedValue({ status: 'classified', kinds: { 'Mattar Al Tayer': 'person' } })
  mocks.stampLabel.mockImplementation(async (png: Buffer) => ({ png, stamped: true, box: { x: 32, y: 1278, width: 297, height: 40 } }))
  mocks.figure.mockResolvedValue({ status: 'clear', confidence: 0.9 })
})

/** The real generator builds its prompt for the rung's model first; the mock does the same, then paints. */
function paintWith(impl: (opts: { model: string }) => Promise<unknown>) {
  mocks.generate.mockImplementation(async (opts: { model: string; prompt: (model: string) => string }) => {
    opts.prompt(opts.model)
    return impl(opts)
  })
}

const promptPeople = () => mocks.buildPrompt.mock.calls.map((call) => {
  const params = call[0] as { namedPerson: boolean; likeness?: { names: string[]; depiction: string } }
  return { namedPerson: params.namedPerson, likeness: params.likeness }
})
const promptDirections = () => mocks.buildPrompt.mock.calls.map((call) => (call[0] as { brief: { visual_direction: string } }).brief.visual_direction)

describe('renderGraphicForRun — a real, named person (ENG-2231 PR C)', () => {
  it('no real photo: paints their photo-real likeness, labels it, and holds the graphic', async () => {
    paintWith(async () => painted('likeness'))
    const result = await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    expect(result.ok).toBe(true)
    expect(mocks.classify).toHaveBeenCalledWith(expect.objectContaining({ phrases: ['Mattar Al Tayer'] }))
    // A likeness is never hedged: one paint, not the graphic's two candidates.
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(promptPeople()[0]).toEqual({ namedPerson: false, likeness: { names: ['Mattar Al Tayer'], depiction: 'photo_real' } })
    expect(mocks.stampLabel).toHaveBeenCalledTimes(1)
    const { completed, slide } = completedSlide()
    expect(completed.qaSnapshot.reasonCodes).toContain('ai_person_likeness')
    expect(slide).toMatchObject({ person_likeness: { names: ['Mattar Al Tayer'], depiction: 'photo_real' }, ai_image_label: { box: { width: 297 } } })
    expect(completed.qaSnapshot.safeSummary).toContain('AI made an image of them')
  })

  it('ENG-2294 — the label is told where the painted words are, in pixels (their boxes are normalized)', async () => {
    paintWith(async () => painted('likeness'))
    mocks.normalize.mockImplementation(async (params: { bytes: Buffer }) => ({ png: params.bytes, geometry: null, verdict: undefined, wordBoxes: [{ x: 0.1, y: 0.8, width: 0.5, height: 0.1 }] }))
    await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    const options = mocks.stampLabel.mock.calls[0][1] as { avoid: Array<{ x: number; y: number; width: number; height: number }> }
    const [words] = options.avoid
    // Pixels on the graphic's canvas, not the 0–1 fractions the painter measured.
    expect(words.width).toBeGreaterThan(100)
    expect(words.x / words.width).toBeCloseTo(0.2)
    expect(words.y / words.height).toBeCloseTo(8)
  })

  it('a label that cannot be drawn ships the picture with a review code', async () => {
    paintWith(async () => painted('likeness'))
    mocks.stampLabel.mockImplementation(async (png: Buffer) => ({ png, stamped: false }))
    await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    const { completed, slide } = completedSlide()
    expect(completed.qaSnapshot.reasonCodes).toEqual(expect.arrayContaining(['ai_person_likeness', 'ai_image_label_failed']))
    expect(slide).not.toHaveProperty('ai_image_label')
  })

  it('a refused likeness is tried once on the second model, and stays a held, labelled likeness', async () => {
    paintWith(async (opts: { model: string }) => {
      if (opts.model === 'nano-banana-pro') return painted('second', 'nano-banana-pro')
      throw new GraphicModerationError('gpt-image-2.5-flare', 'Your request was rejected by the safety system')
    })
    const result = await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    expect(result.ok).toBe(true)
    const models = mocks.generate.mock.calls.map((call) => (call[0] as { model: string; fallbackModels: unknown[]; usageTag: string }))
    // Tried ONCE: one paint, no hedge and no redraw on the second model.
    expect(models.filter((opts) => opts.model === 'nano-banana-pro')).toHaveLength(1)
    expect(models.find((opts) => opts.model === 'nano-banana-pro')).toMatchObject({ fallbackModels: [], usageTag: 'carousel_likeness_second_model' })
    const { completed, slide } = completedSlide()
    expect(completed.qaSnapshot.reasonCodes).toContain('ai_person_likeness')
    expect(slide).toMatchObject({ likeness_model_fallback: { refused_by: 'gpt-image-2.5-flare', made_by: 'nano-banana-pro' } })
    const metadata = (mocks.completeVariant.mock.calls.at(-1)![0] as { renderMetadata: Record<string, unknown> }).renderMetadata
    expect(metadata.provider_ladder).toContain('nano-banana-pro')
    expect(metadata.likeness_refusal).toMatchObject({ refused_by: 'gpt-image-2.5-flare' })
  })

  it('the second model never redraws a mismatch: the likeness ships flagged', async () => {
    paintWith(async (opts: { model: string }) => {
      if (opts.model === 'nano-banana-pro') return painted('second', 'nano-banana-pro')
      throw new GraphicModerationError('gpt-image-2.5-flare', 'Your request was rejected by the safety system')
    })
    mocks.check.mockResolvedValue({ status: 'mismatch', misspelled: ['RTA'], missing: [], unexpectedText: [], cutAtEdge: [] })
    await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    expect(mocks.generate.mock.calls.filter((call) => (call[0] as { model: string }).model === 'nano-banana-pro')).toHaveLength(1)
    expect(completedSlide().completed.qaSnapshot.reasonCodes).toEqual(expect.arrayContaining(['ai_person_likeness', 'painted_text_mismatch']))
  })

  it('a refused REDRAW keeps the likeness already painted (its mismatch flagged)', async () => {
    let calls = 0
    paintWith(async () => {
      calls += 1
      if (calls === 1) return painted('first')
      throw new GraphicModerationError('gpt-image-2.5-flare', 'Your request was rejected by the safety system')
    })
    mocks.check.mockResolvedValue({ status: 'mismatch', misspelled: ['RTA'], missing: [], unexpectedText: [], cutAtEdge: [] })
    const result = await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    expect(result.ok).toBe(true)
    expect(calls).toBe(2)
    const { completed } = completedSlide()
    expect(completed.qaSnapshot.reasonCodes).toEqual(expect.arrayContaining(['ai_person_likeness', 'painted_text_mismatch']))
    expect(completed.qaSnapshot.reasonCodes).not.toContain('ai_person_likeness_refused')
  })

  it('both refuse: the picture shows no person, under the ban, with a note and no hold', async () => {
    paintWith(async (opts: { model: string }) => {
      const people = promptPeople().at(-1)
      if (people?.likeness) throw new GraphicModerationError(opts.model as never, 'Your request was rejected by the safety system')
      return painted('no-person')
    })
    const result = await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    expect(result.ok).toBe(true)
    expect(promptPeople().at(-1)).toEqual({ namedPerson: true, likeness: undefined })
    // The no-person paint never reads the person's name: "a portrait of X" under a ban is refused again.
    expect(promptDirections().at(-1)).not.toContain('Mattar')
    expect(promptDirections().at(-1)).not.toContain('Al Tayer')
    expect(mocks.stampLabel).not.toHaveBeenCalled()
    const { completed, slide } = completedSlide()
    expect(completed.qaSnapshot.reasonCodes).toContain('ai_person_likeness_refused')
    expect(completed.qaSnapshot.reasonCodes).not.toContain('ai_person_likeness')
    expect(slide).not.toHaveProperty('person_likeness')
    expect(String(slide?.person_likeness_refused)).toContain('nano-banana-pro refused too')
  })

  it('a name the classifier could not place keeps the figure ban and holds the graphic', async () => {
    mocks.classify.mockResolvedValue({ status: 'unavailable', reason: 'timeout' })
    paintWith(async () => painted('banned'))
    await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    expect(promptPeople()[0]).toEqual({ namedPerson: true, likeness: undefined })
    const { completed } = completedSlide()
    expect(completed.qaSnapshot.reasonCodes).toContain('picture_note_person_unconfirmed')
    expect(completed.qaSnapshot.reasonCodes).not.toContain('ai_person_likeness')
    expect(promptDirections()[0]).not.toContain('Mattar')
  })

  it('a place or firm the classifier could not place is no possible person: no ban, no hold', async () => {
    mocks.loadContext.mockResolvedValue(context('An aerial view of the Dubai Metro at dusk'))
    mocks.classify.mockResolvedValue({ status: 'unavailable', reason: 'timeout' })
    paintWith(async () => painted('metro'))
    await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    expect(promptPeople()[0]).toEqual({ namedPerson: false, likeness: undefined })
    expect(completedSlide().completed.qaSnapshot.reasonCodes).not.toContain('picture_note_person_unconfirmed')
  })

  it('under the ENG-2233 sketch policy no likeness is made: as on a carousel', async () => {
    mocks.loadContext.mockResolvedValue({ ...context(portrait), photoPolicy: 'illustrations_with_people' })
    paintWith(async () => painted('sketch'))
    await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    expect(mocks.classify).not.toHaveBeenCalled()
    expect(promptPeople()[0].likeness).toBeUndefined()
    expect(completedSlide().completed.qaSnapshot.reasonCodes).not.toContain('ai_person_likeness')
  })

  it('a stored real photo comes first: no classification, no likeness', async () => {
    mocks.loadContext.mockResolvedValue(context(portrait, { assetType: 'real_photo', reasonCode: 'web_search_relevant_image' }, 'https://photos.example/real.jpg'))
    paintWith(async () => painted('real'))
    await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    expect(mocks.classify).not.toHaveBeenCalled()
    expect(promptPeople()[0].likeness).toBeUndefined()
    expect(completedSlide().completed.qaSnapshot.reasonCodes).not.toContain('ai_person_likeness')
    // A stored real photo is a decision (real photo first): no post-paint check, no hold.
    expect(mocks.figure).not.toHaveBeenCalled()
    expect(completedSlide().completed.qaSnapshot.reasonCodes).not.toContain('picture_person_undecided')
  })

  it('staging 22 Nov (Graphic 32673d06): a replay\'s positional-guess photo never switches the person rules off', async () => {
    const tindle = 'Portrait 4:5 editorial cover: a portrait of Frank Tindle, the person named in the story, centred.'
    mocks.loadContext.mockResolvedValue(context(
      tindle,
      { assetType: 'real_photo', reasonCode: 'verified_source_relevant_image', reasonCodes: ['legacy_source_order_assignment'] },
      'https://simulationdaily.com/gundam-key-art.png',
    ))
    // The classifier answers in lower case, as it does on staging.
    mocks.classify.mockResolvedValue({ status: 'classified', kinds: { 'frank tindle': 'person' } })
    paintWith(async () => painted('tindle'))
    await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    expect(promptPeople()[0].likeness).toEqual({ names: ['Frank Tindle'], depiction: 'photo_real' })
    const { completed, slide } = completedSlide()
    expect(completed.qaSnapshot.reasonCodes).toContain('ai_person_likeness')
    expect(slide).toMatchObject({
      ai_image_label: expect.anything(),
      person_decision: { real_photo: 'positional_guess_ignored', rules_applied: true, likeness: ['Frank Tindle'], content_photo: 'guess_dropped' },
    })
    // The guessed photo never reaches the manifest builder, which would otherwise fall back to the slide's own photo.
    const manifestParams = mocks.manifest.mock.calls[0][0] as { contentReferenceUrls: unknown[]; input: { slides: Array<{ resolvedImageUrl?: string }> } }
    expect(manifestParams.contentReferenceUrls).toEqual([undefined])
    expect(manifestParams.input.slides[0].resolvedImageUrl).toBeUndefined()
  })

  it('defence: the brief names a person nothing decided about, and the picture shows one: held with its own code', async () => {
    // The person is named, but not as the picture's subject: no likeness, no ban, no hold was decided.
    mocks.loadContext.mockResolvedValue(context('A wide shot of Elon Musk\'s Texas factory floor at night'))
    mocks.classify.mockResolvedValue({ status: 'classified', kinds: { 'elon musk': 'person' } })
    mocks.figure.mockResolvedValue({ status: 'figure', what: 'a man in a suit', confidence: 0.9 })
    paintWith(async () => painted('factory-with-person'))
    await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    expect(mocks.figure).toHaveBeenCalledTimes(1)
    const { completed, slide } = completedSlide()
    expect(completed.qaSnapshot.reasonCodes).toContain('picture_person_undecided')
    expect(completed.qaSnapshot.reasonCodes).not.toContain('picture_note_person_unconfirmed')
    expect(slide).toMatchObject({ person_decision: { figure_check: { status: 'figure', what: 'a man in a suit' } } })
    expect(completed.qaSnapshot.safeSummary).toContain('shows a person')
  })

  it('defence: a person check that cannot run holds the graphic too; a clear one does not', async () => {
    mocks.loadContext.mockResolvedValue(context('A wide shot of Elon Musk\'s Texas factory floor at night'))
    mocks.classify.mockResolvedValue({ status: 'classified', kinds: { 'elon musk': 'person' } })
    mocks.figure.mockResolvedValue({ status: 'unavailable', reason: 'timeout' })
    paintWith(async () => painted('unchecked'))
    await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    expect(completedSlide().completed.qaSnapshot.reasonCodes).toContain('picture_person_undecided')

    mocks.figure.mockResolvedValue({ status: 'clear', confidence: 0.9 })
    await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    expect(completedSlide().completed.qaSnapshot.reasonCodes).not.toContain('picture_person_undecided')
  })

  it('a positional-guess photo is never CONTENT, even when the brief names no one the picture shows', async () => {
    mocks.loadContext.mockResolvedValue(context(
      'A wide shot of Elon Musk\'s Texas factory floor at night',
      { assetType: 'real_photo', reasonCode: 'verified_source_relevant_image', reasonCodes: ['legacy_source_order_assignment'] },
      'https://example.com/unrelated-first-photo.png',
    ))
    mocks.classify.mockResolvedValue({ status: 'classified', kinds: { 'elon musk': 'person' } })
    paintWith(async () => painted('factory'))
    await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    const manifestParams = mocks.manifest.mock.calls[0][0] as { contentReferenceUrls: unknown[]; input: { slides: Array<{ resolvedImageUrl?: string }> } }
    expect(manifestParams.contentReferenceUrls).toEqual([undefined])
    expect(manifestParams.input.slides[0].resolvedImageUrl).toBeUndefined()
    expect(completedSlide().slide).toMatchObject({ person_decision: { content_photo: 'guess_dropped' } })
  })

  it('the person check fits inside the lease headroom: one attempt when only one fits, none when it cannot run', () => {
    const now = 1_000_000
    // 60 s headroom is left for the upload and completion.
    expect(personCheckOptions(now + 60_000 + 120_000, now)).toEqual({ timeoutMs: 30_000, maxRetries: 1 })
    expect(personCheckOptions(now + 60_000 + 45_000, now)).toEqual({ timeoutMs: 30_000, maxRetries: 0 })
    expect(personCheckOptions(now + 60_000 + 20_000, now)).toEqual({ timeoutMs: 20_000, maxRetries: 0 })
    expect(personCheckOptions(now + 30_000, now)).toEqual({ timeoutMs: 0, maxRetries: 0 })
    expect(personCheckOptions(undefined, now)).toEqual({ timeoutMs: 30_000, maxRetries: 0 })
  })

  it('defence: a name the classifier placed as a firm is no person: no check, no hold', async () => {
    mocks.loadContext.mockResolvedValue(context('Goldman Sachs trading floor with a trader at the screens'))
    mocks.classify.mockResolvedValue({ status: 'classified', kinds: { 'goldman sachs': 'organization' } })
    paintWith(async () => painted('trading-floor'))
    await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    expect(mocks.figure).not.toHaveBeenCalled()
    expect(completedSlide().completed.qaSnapshot.reasonCodes).not.toContain('picture_person_undecided')
  })

  it('a brief that names no one asks nothing and changes nothing', async () => {
    mocks.loadContext.mockResolvedValue(context('A three-step flow diagram, left to right'))
    paintWith(async () => painted('diagram'))
    await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    expect(mocks.classify).not.toHaveBeenCalled()
    expect(promptPeople()[0]).toEqual({ namedPerson: false, likeness: undefined })
  })

  it('an ordinary graphic refusal still fails the graphic: no second model', async () => {
    mocks.loadContext.mockResolvedValue(context('A three-step flow diagram, left to right'))
    paintWith(async () => { throw new GraphicModerationError('gpt-image-2.5-flare', 'Your request was rejected by the safety system') })
    const result = await renderGraphicForRun({ runId: 'run-1', serviceClient: serviceClient(), deadlineAt: Date.now() + 600_000 })
    expect(result.ok).toBe(false)
    expect(mocks.generate.mock.calls.every((call) => (call[0] as { model: string }).model === 'gpt-image-2.5-flare')).toBe(true)
  })
})
