/**
 * `resolveAiAsset` — the content picture a slide gets when no real photo survived.
 *
 * ENG-720: a named-person slide's generated picture is checked for a figure before it becomes
 * CONTENT, and a picture with one goes text-only with the reason on the record. Measured
 * 2026-09-18: 7 of the 9 "copied subject" slides ENG-707 found had the figure already in the
 * content picture — a silhouetted man in a suit, drawn for a court story under a prompt that only
 * forbade faces. The slide render is told CONTENT always wins, so the only place to stop it is here.
 *
 * ENG-722: the picture spends its share of the render's time, never past the stage's deadline, and
 * a share below one real attempt is skipped honestly rather than started. Measured 2026-09-18: two
 * 8-slide THR decks reached the whole-slide painter with 41 s and 47 s of their lease (then 330 s;
 * 600 s since ENG-729) because this stage took the ladder's full 150 s per picture regardless of
 * the deadline.
 */
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ generateGraphicImage: vi.fn(), checkGeneratedFigure: vi.fn(), isSeedreamConfigured: vi.fn(), probe: vi.fn() }))
// ENG-1358 — the photo-style picture's check (the ENG-985 probe), mocked: no model call in this file.
vi.mock('@/lib/content/extract-carousel-media-layer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/extract-carousel-media-layer')>()),
  probeCarouselSlideMedia: (...args: unknown[]) => mocks.probe(...args),
}))
vi.mock('@/lib/ai/generate-graphic-image', () => ({ generateGraphicImage: mocks.generateGraphicImage }))
// The check is mocked; its floor is NOT — the boundaries below are literal so a moved floor fails here.
vi.mock('@/lib/content/generated-figure-check', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/generated-figure-check')>()),
  checkGeneratedFigure: mocks.checkGeneratedFigure,
}))
// The provider gate reads a BytePlus key at module load; mocked so the shell's keys do not decide a test.
vi.mock('@/lib/ai/seedream', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/seedream')>()),
  isSeedreamConfigured: mocks.isSeedreamConfigured,
}))

import { resolveAiAsset } from '../render-html-carousel'

const BASE = {
  position: 1,
  total: 7,
  articleTitle: 'Court defers extra testimony in the corruption appeal',
  headline: 'Court defers extra testimony',
  body: 'The appeal hearing was moved to a new date.',
  brandContext: 'Orange and black editorial look.',
  referenceImageUrls: ['https://cdn.example/brand-1.jpg'],
  fallbackReason: 'exact_person_photo_unavailable' as const,
  candidateCount: 3,
  model: 'seedream' as const,
}

/** ENG-1358 — the probe's clean read of a photo-style picture: no people, signs or buildings. */
const CLEAN_READ = { status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.9, photoreal: true, people: false, signage: false, buildings: false, writing: false }

async function painted(): Promise<Buffer> {
  return sharp({ create: { width: 400, height: 500, channels: 3, background: '#e88220' } }).png().toBuffer()
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

beforeEach(async () => {
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  mocks.isSeedreamConfigured.mockReset().mockReturnValue(false)
  mocks.generateGraphicImage.mockReset()
  mocks.checkGeneratedFigure.mockReset()
  mocks.probe.mockReset().mockResolvedValue(CLEAN_READ)
  mocks.generateGraphicImage.mockResolvedValue({
    bytes: await painted(), contentType: 'image/png', model: 'seedream', referenceTrace: [], fellBackFrom: [],
  })
})

describe('resolveAiAsset — the figure check on a named-person slide (ENG-720)', () => {
  it('refuses a picture with a figure (and its one redraw): text-only, reason on the record, provenance kept', async () => {
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'figure', what: 'silhouette of a man at a podium', confidence: 0.9 })

    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: ['Rosmah Mansor'] })

    expect(result.resolvedImageUrl).toBeUndefined()
    expect(result.asset).toMatchObject({
      assetType: 'typographic_fallback',
      reasonCode: 'exact_person_photo_unavailable',
      // ENG-889 — the refusal stands after the one objects-and-setting redraw; `generated_figure_
      // redrawn` is not set, because no redraw passed (the rationale says the redraw was refused too).
      reasonCodes: ['generated_figure_refused'],
      figureCheck: { status: 'figure', what: 'silhouette of a man at a podium' },
      subjectKind: 'named_person',
      generationModel: 'seedream',
    })
    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(2)
    // The check spends what is left of the slide's ladder budget, never more.
    const [, options] = mocks.checkGeneratedFigure.mock.calls[0] as [Buffer, { timeoutMs: number }]
    expect(options.timeoutMs).toBeGreaterThan(100_000)
    expect(options.timeoutMs).toBeLessThanOrEqual(150_000)
    expect(result.asset.rationale).toContain('silhouette of a man at a podium')
    expect(result.asset.rationale).toContain('the redraw with objects and setting only did too')
    // The check saw the picture the slide would have received (the normalised 1080×1440 PNG), not
    // the raw provider bytes.
    const [picture] = mocks.checkGeneratedFigure.mock.calls[0] as [Buffer]
    const meta = await sharp(picture).metadata()
    expect([meta.width, meta.height]).toEqual([1080, 1350])
  })

  it('hands a clear picture on, with the verdict recorded', async () => {
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'clear', confidence: 0.8 })

    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: ['Rosmah Mansor'] })

    expect(result.resolvedImageUrl).toMatch(/^data:image\/png;base64,/)
    expect(result.asset).toMatchObject({ assetType: 'ai_fallback', figureCheck: { status: 'clear' } })
  })

  it('a check that could not run lets the picture through and says so — "unknown" is not "figure"', async () => {
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'unavailable', reason: 'timeout' })

    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: ['Rosmah Mansor'] })

    expect(result.resolvedImageUrl).toMatch(/^data:image\/png;base64,/)
    expect(result.asset).toMatchObject({ assetType: 'ai_fallback', figureCheck: { status: 'unavailable', reason: 'timeout' } })
    // …as a REASON CODE the QA snapshot reads, not only a nested field nobody queries.
    expect(result.asset.reasonCodes).toEqual(['generated_figure_check_unavailable'])
  })

  it('runs on a named-person slide even when no name survived — "Tan Sri" classifies as named_person and yields none', async () => {
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'clear', confidence: 0.8 })

    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: [], subjectKind: 'named_person' })

    expect(mocks.checkGeneratedFigure).toHaveBeenCalledTimes(1)
    expect(result.asset).toMatchObject({ subjectKind: 'named_person', figureCheck: { status: 'clear' } })
    expect(mocks.generateGraphicImage.mock.calls[0][0].prompt).toContain('Do NOT depict any human figure at all')
  })

  it('does not run on a slide that names nobody — an incidental, unidentifiable figure is allowed there', async () => {
    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: [], subjectKind: 'generic' })

    expect(mocks.checkGeneratedFigure).not.toHaveBeenCalled()
    expect(result.asset).toMatchObject({ assetType: 'ai_fallback', subjectKind: 'generic' })
    expect(result.asset.figureCheck).toBeUndefined()
  })
})

describe('resolveAiAsset — the figure ban is the slide\'s own, and a refusal is redrawn once (ENG-889)', () => {
  it('a slide that names nobody is not held to the ban, whatever the rest of the piece names', async () => {
    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: [], subjectKind: 'generic' })

    expect(mocks.checkGeneratedFigure).not.toHaveBeenCalled()
    expect(result.asset.figureBan).toBeUndefined()
    expect(mocks.generateGraphicImage.mock.calls[0][0].prompt).not.toContain('Do NOT depict any human figure at all')
  })

  it('the slide that names the person records the ban as its own', async () => {
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'clear', confidence: 0.8 })
    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: ['Rosmah Mansor'] })
    expect(result.asset.figureBan).toBe('slide')
  })

  it('a name that only MIGHT be a person is redacted but bans no figure — the ban needs a confirmed person', async () => {
    const unsure = await resolveAiAsset({ ...BASE, headline: 'Recep Tayyip Erdogan met the delegation', protectedPersonNames: ['Recep Tayyip Erdogan'], subjectKind: 'named_person', personConfirmed: false })
    expect(mocks.checkGeneratedFigure).not.toHaveBeenCalled()
    expect(unsure.asset.figureBan).toBeUndefined()
    const prompt = mocks.generateGraphicImage.mock.calls[0][0].prompt as string
    expect(prompt).not.toContain('Erdogan')
    expect(prompt).not.toContain('Do NOT depict any human figure at all')

    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'clear', confidence: 0.8 })
    const confirmed = await resolveAiAsset({ ...BASE, protectedPersonNames: ['Recep Tayyip Erdogan'], subjectKind: 'named_person', personConfirmed: true })
    expect(confirmed.asset.figureBan).toBe('slide')
    expect(mocks.checkGeneratedFigure).toHaveBeenCalledTimes(1)
  })

  it('ENG-2233 PR B — "draw the real people": the named person is drawn as a sketch, named to the model, with no ban or figure check', async () => {
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'generated_illustration', confidence: 0.9, area: 0.9, photoreal: false, people: true })
    const result = await resolveAiAsset({ ...BASE, headline: 'Recep Tayyip Erdogan met the delegation', protectedPersonNames: ['Recep Tayyip Erdogan'], subjectKind: 'named_person', personConfirmed: true, personSketch: true })
    expect(mocks.checkGeneratedFigure).not.toHaveBeenCalled()
    expect(result.asset.figureBan).toBeUndefined()
    const prompt = mocks.generateGraphicImage.mock.calls[0][0].prompt as string
    expect(prompt).toContain('Recep Tayyip Erdogan met the delegation')
    expect(prompt).toContain('THE REAL PERSON, AS A SKETCH')
    expect(prompt).toContain('never photoreal')
    expect(prompt).not.toContain('Do NOT depict any human figure at all')
    expect(prompt).toContain('an ILLUSTRATION, not a photograph')
    expect(result.asset.assetType).toBe('ai_fallback')
    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(1)
  })

  it('ENG-2233 PR B — a sketch that reads photo-like, or cannot be read, is redrawn once with no person', async () => {
    for (const read of [
      { status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.9, photoreal: true, people: true },
      { status: 'found', mediaType: 'generated_illustration', confidence: 0.9, area: 0.9, photoreal: true, people: true },
      { status: 'unavailable', reason: 'vision down' },
    ]) {
      mocks.generateGraphicImage.mockClear()
      mocks.probe.mockResolvedValueOnce(read)
      const result = await resolveAiAsset({ ...BASE, protectedPersonNames: ['Recep Tayyip Erdogan'], subjectKind: 'named_person', personConfirmed: true, personSketch: true })
      expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(2)
      expect(mocks.generateGraphicImage.mock.calls[1][0].prompt).toContain('OBJECTS AND SETTING ONLY')
      expect(result.asset.reasonCodes).toContain('generated_figure_redrawn')
    }
  })

  it('ENG-2233 PR B — on a sketch deck a slide naming no confirmed person keeps the figure check', async () => {
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'clear', confidence: 0.8 })
    await resolveAiAsset({ ...BASE, personConfirmed: false, deckNamesPeople: true, personSketch: true })
    expect(mocks.checkGeneratedFigure).toHaveBeenCalledTimes(1)
    expect(mocks.probe).not.toHaveBeenCalled()
  })

  it('ENG-2233 PR B — a sketch ask never reaches a photo-style picture: the ban, the redaction and the check stay', async () => {
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'clear', confidence: 0.8 })
    mocks.probe.mockResolvedValue(CLEAN_READ)
    const result = await resolveAiAsset({ ...BASE, headline: 'Recep Tayyip Erdogan met the delegation', protectedPersonNames: ['Recep Tayyip Erdogan'], subjectKind: 'named_person', personConfirmed: true, personSketch: true, pictureRegister: 'photographic' })
    const prompt = mocks.generateGraphicImage.mock.calls[0][0].prompt as string
    expect(prompt).not.toContain('Erdogan')
    expect(prompt).not.toContain('AS A SKETCH')
    expect(result.asset.figureBan).toBe('slide')
    expect(mocks.checkGeneratedFigure).toHaveBeenCalled()
  })

  it('the operator\'s "show the real people" stands the ban and the check down', async () => {
    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: ['Rosmah Mansor'], allowRealPeople: true })
    expect(mocks.checkGeneratedFigure).not.toHaveBeenCalled()
    expect(result.asset.figureBan).toBeUndefined()
  })

  it('round 3 — on the slide that names the person ANY figure is refused, an incidental one too, and redrawn objects-only', async () => {
    mocks.checkGeneratedFigure
      .mockResolvedValueOnce({ status: 'clear', confidence: 0.8, incidentalFigure: 'user profile icon silhouette' })
      .mockResolvedValueOnce({ status: 'clear', confidence: 0.85 })
    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: ['Rosmah Mansor'] })
    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(2)
    expect(mocks.generateGraphicImage.mock.calls[1][0].prompt).toContain('OBJECTS AND SETTING ONLY')
    expect(result.asset).toMatchObject({ assetType: 'ai_fallback', reasonCodes: ['generated_figure_redrawn'] })
    expect(result.asset.rationale).toContain('user profile icon silhouette')
  })

  it('a refused picture is redrawn with objects and setting only, and a clear redraw is the slide\'s picture', async () => {
    mocks.checkGeneratedFigure
      .mockResolvedValueOnce({ status: 'figure', what: 'pixelated person sitting at desk', confidence: 0.9 })
      .mockResolvedValueOnce({ status: 'clear', confidence: 0.85 })

    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: ['Rosmah Mansor'] })

    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(2)
    const retryPrompt = mocks.generateGraphicImage.mock.calls[1][0].prompt as string
    expect(retryPrompt).toContain('OBJECTS AND SETTING ONLY')
    expect(mocks.generateGraphicImage.mock.calls[0][0].prompt).not.toContain('OBJECTS AND SETTING ONLY')
    expect(result.resolvedImageUrl).toMatch(/^data:image\/png;base64,/)
    expect(result.asset).toMatchObject({
      assetType: 'ai_fallback',
      reasonCodes: ['generated_figure_redrawn'],
      figureCheck: { status: 'clear' },
      generationPrompt: retryPrompt,
    })
    expect(result.asset.rationale).toContain('pixelated person sitting at desk')
  })

  it('no redraw when the share cannot hold another attempt and its check: the refusal stands', async () => {
    vi.useFakeTimers({ now: new Date('2026-09-18T03:00:00Z') })
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'figure', what: 'a man at a lectern', confidence: 0.9 })
    mocks.generateGraphicImage.mockImplementation(async () => {
      vi.advanceTimersByTime(25_000)
      return { bytes: await painted(), contentType: 'image/png', model: 'seedream', referenceTrace: [], fellBackFrom: [] }
    })

    // 60 s share − 25 s spent = 35 s, under one attempt (45 s) plus the check's floor (10 s).
    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: ['Rosmah Mansor'], budgetMs: 60_000 })

    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(1)
    expect(result.asset).toMatchObject({ assetType: 'typographic_fallback', reasonCodes: ['generated_figure_refused'] })
  })

  it('a redraw that fails leaves the first refusal standing — recorded as a failed redraw, with its reason', async () => {
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'figure', what: 'a man at a lectern', confidence: 0.9 })
    mocks.generateGraphicImage
      .mockResolvedValueOnce({ bytes: await painted(), contentType: 'image/png', model: 'seedream', referenceTrace: [], fellBackFrom: [] })
      .mockRejectedValueOnce(new Error('Selected image model seedream failed: overloaded'))

    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: ['Rosmah Mansor'] })

    expect(result.asset).toMatchObject({
      assetType: 'typographic_fallback',
      reasonCode: 'exact_person_photo_unavailable',
      reasonCodes: ['generated_figure_refused', 'generated_figure_redraw_failed'],
      figureCheck: { status: 'figure', what: 'a man at a lectern' },
    })
    expect(result.asset.reasonCodes).not.toContain('generated_figure_redrawn')
    expect(result.asset.rationale).toContain('the redraw with objects and setting only failed (Selected image model seedream failed: overloaded)')
    expect(result.asset.pictureFailure).toBeUndefined()
  })

  it('a redraw whose own check could not run is not a passed redraw: the refusal stands, recorded as failed', async () => {
    mocks.checkGeneratedFigure
      .mockResolvedValueOnce({ status: 'figure', what: 'a man at a lectern', confidence: 0.9 })
      .mockResolvedValueOnce({ status: 'unavailable', reason: 'timeout' })

    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: ['Rosmah Mansor'] })

    expect(result.resolvedImageUrl).toBeUndefined()
    expect(result.asset.reasonCodes).toEqual(['generated_figure_refused', 'generated_figure_redraw_failed'])
    expect(result.asset.rationale).toContain('its figure check could not run (timeout)')
  })
})

describe('resolveAiAsset — a deck that names people checks every story picture (ENG-889)', () => {
  it('a slide that names nobody, in a deck that does, is checked — and a refused picture is redrawn objects-only, not dropped', async () => {
    mocks.checkGeneratedFigure
      .mockResolvedValueOnce({ status: 'figure', what: 'a man in a suit at a podium', confidence: 0.9 })
      .mockResolvedValueOnce({ status: 'clear', confidence: 0.85 })

    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: [], subjectKind: 'generic', personConfirmed: false, deckNamesPeople: true })

    expect(mocks.checkGeneratedFigure).toHaveBeenCalledTimes(2)
    expect(mocks.generateGraphicImage.mock.calls[1][0].prompt).toContain('OBJECTS AND SETTING ONLY')
    expect(result.resolvedImageUrl).toMatch(/^data:image\/png;base64,/)
    expect(result.asset).toMatchObject({ assetType: 'ai_fallback', reasonCodes: ['generated_figure_redrawn'] })
    expect(result.asset.rationale).toContain('a person this story names')
    // No hard ban on a slide that names nobody: the first prompt allowed incidental people.
    expect(result.asset.figureBan).toBeUndefined()
    expect(mocks.generateGraphicImage.mock.calls[0][0].prompt).not.toContain('Do NOT depict any human figure at all')
  })

  it('an incidental figure on such a slide is kept: only a foregrounded individual is refused', async () => {
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'clear', confidence: 0.8, incidentalFigure: 'a distant crowd' })
    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: [], subjectKind: 'generic', personConfirmed: false, deckNamesPeople: true })
    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(1)
    expect(result.asset).toMatchObject({ assetType: 'ai_fallback', figureCheck: { status: 'clear', incidentalFigure: 'a distant crowd' } })
    // Kept, and named for the reviewer.
    expect(result.asset.reasonCodes).toEqual(['generated_incidental_figure_kept'])
  })

  it('round 3 — the objects-only retry on a slide with no confirmed person says only "no people at all"', async () => {
    mocks.checkGeneratedFigure
      .mockResolvedValueOnce({ status: 'figure', what: 'a man at a podium', confidence: 0.9 })
      .mockResolvedValueOnce({ status: 'clear', confidence: 0.85 })
    await resolveAiAsset({ ...BASE, protectedPersonNames: [], subjectKind: 'generic', personConfirmed: false, deckNamesPeople: true, textBand: { top: 60, bottom: 90 } })
    const first = mocks.generateGraphicImage.mock.calls[0][0].prompt as string
    const retry = mocks.generateGraphicImage.mock.calls[1][0].prompt as string
    expect(first).toContain('Do not depict any identifiable real individual.')
    expect(first).toContain('faces and the main subject')
    expect(retry).toContain('Draw no people at all')
    expect(retry).not.toContain('identifiable real individual')
    expect(retry).not.toMatch(/faces?/i)
  })

  it('a deck that names nobody runs no check, and the operator\'s "show the real people" stands it down', async () => {
    await resolveAiAsset({ ...BASE, protectedPersonNames: [], subjectKind: 'generic', deckNamesPeople: false })
    await resolveAiAsset({ ...BASE, protectedPersonNames: [], subjectKind: 'generic', deckNamesPeople: true, allowRealPeople: true })
    expect(mocks.checkGeneratedFigure).not.toHaveBeenCalled()
  })
})

describe('resolveAiAsset — the content picture\'s time budget (ENG-722)', () => {
  it('hands the ladder its share, not the nominal 150 s', async () => {
    await resolveAiAsset({ ...BASE, protectedPersonNames: [], subjectKind: 'generic', budgetMs: 60_000 })
    expect(mocks.generateGraphicImage.mock.calls[0][0]).toMatchObject({ budgetMs: 60_000 })
  })

  it('without a share, the nominal budget — a caller with no deadline is unchanged', async () => {
    await resolveAiAsset({ ...BASE, protectedPersonNames: [], subjectKind: 'generic' })
    expect(mocks.generateGraphicImage.mock.calls[0][0]).toMatchObject({ budgetMs: 150_000 })
  })

  it('never spends past the stage\'s deadline — a second wave that starts late gets what is left', async () => {
    vi.useFakeTimers({ now: new Date('2026-09-18T03:00:00Z') })
    await resolveAiAsset({ ...BASE, protectedPersonNames: [], subjectKind: 'generic', budgetMs: 60_000, stageDeadlineAt: Date.now() + 50_000 })
    expect(mocks.generateGraphicImage.mock.calls[0][0]).toMatchObject({ budgetMs: 50_000 })
  })

  it('a share below one real attempt is skipped: text-only, the seconds on the record, nothing started', async () => {
    // 45 s — the ladder's own 20 s floor would let a 25 s share START and abort inside the rung.
    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: [], subjectKind: 'generic', budgetMs: 44_999 })

    expect(mocks.generateGraphicImage).not.toHaveBeenCalled()
    expect(result.resolvedImageUrl).toBeUndefined()
    expect(result.asset).toMatchObject({
      assetType: 'typographic_fallback',
      reasonCode: 'exact_person_photo_unavailable',
      reasonCodes: ['content_picture_out_of_time'],
      subjectKind: 'generic',
    })
    expect(result.asset.rationale).toBe("This picture's share of the render's time was 44 s, below the 45 s a generation needs, so none was started.")
  })

  it('a named-person slide needs its figure check\'s floor on top, and the ladder is handed the share LESS that floor — an unchecked picture must not ship for want of ten seconds', async () => {
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'clear', confidence: 0.9 })
    // 45 s for one attempt + 10 s (`FIGURE_CHECK_MIN_TIMEOUT_MS`) for the check.
    const justUnder = await resolveAiAsset({ ...BASE, protectedPersonNames: ['Rosmah Mansor'], budgetMs: 54_999 })
    expect(mocks.generateGraphicImage).not.toHaveBeenCalled()
    expect(justUnder.asset.rationale).toBe("This picture's share of the render's time was 54 s, below the 55 s a generation and its figure check needs, so none was started.")

    const enough = await resolveAiAsset({ ...BASE, protectedPersonNames: ['Rosmah Mansor'], budgetMs: 55_000 })
    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(1)
    // The generation may not spend the check's ten seconds, whatever the provider's pace.
    expect(mocks.generateGraphicImage.mock.calls[0][0]).toMatchObject({ budgetMs: 45_000 })
    expect(enough.asset).toMatchObject({ assetType: 'ai_fallback', figureCheck: { status: 'clear' } })
  })

  it('an environment with no image provider never had a time problem, and does not report one', async () => {
    // No OpenRouter key and no BytePlus key: nothing can draw.
    vi.stubEnv('OPENROUTER_API_KEY', '')
    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: [], subjectKind: 'generic', budgetMs: 5_000 })
    expect(result.asset).toMatchObject({ assetType: 'typographic_fallback', reasonCode: 'exact_person_photo_unavailable' })
    expect(result.asset.reasonCodes).toBeUndefined()
  })

  it('the figure check spends what the picture\'s share leaves, not the nominal budget', async () => {
    vi.useFakeTimers({ now: new Date('2026-09-18T03:00:00Z') })
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'clear', confidence: 0.9 })
    mocks.generateGraphicImage.mockImplementation(async () => {
      vi.advanceTimersByTime(25_000)
      return { bytes: await painted(), contentType: 'image/png', model: 'seedream', referenceTrace: [], fellBackFrom: [] }
    })

    await resolveAiAsset({ ...BASE, protectedPersonNames: ['Rosmah Mansor'], budgetMs: 60_000 })

    // The ladder had 50 s (the share less the check's floor) and spent 25; the check has the 35 left.
    expect(mocks.generateGraphicImage.mock.calls[0][0]).toMatchObject({ budgetMs: 50_000 })
    const [, options] = mocks.checkGeneratedFigure.mock.calls[0] as [Buffer, { timeoutMs: number }]
    expect(options.timeoutMs).toBe(35_000)
  })

  it('the figure check never gets less than its floor — a generation that returns at its deadline, plus the resize, does not leave the check nine seconds', async () => {
    vi.useFakeTimers({ now: new Date('2026-09-18T03:00:00Z') })
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'clear', confidence: 0.9 })
    mocks.generateGraphicImage.mockImplementation(async () => {
      vi.advanceTimersByTime(45_500)
      return { bytes: await painted(), contentType: 'image/png', model: 'seedream', referenceTrace: [], fellBackFrom: [] }
    })

    await resolveAiAsset({ ...BASE, protectedPersonNames: ['Rosmah Mansor'], budgetMs: 55_000 })

    const [, options] = mocks.checkGeneratedFigure.mock.calls[0] as [Buffer, { timeoutMs: number }]
    expect(options.timeoutMs).toBe(10_000)
  })
})

describe('resolveAiAsset — a failed picture records why (ENG-825)', () => {
  const GENERIC = { ...BASE, protectedPersonNames: [], subjectKind: 'generic' as const }

  it('tags every provider call the picture makes with the content-picture job', async () => {
    await resolveAiAsset(GENERIC)
    expect(mocks.generateGraphicImage.mock.calls[0][0]).toMatchObject({ usageTag: 'carousel.content-picture' })
  })

  it('a Seedream moderation refusal: the class on the record and in the reason codes; the slide still goes text-only as before', async () => {
    mocks.generateGraphicImage.mockRejectedValue(Object.assign(
      new Error('Seedream API error 400: {"error":{"code":"OutputImageSensitiveContentDetected"}}'),
      { name: 'GraphicModerationError', model: 'seedream', fellBackFrom: [] },
    ))
    const result = await resolveAiAsset(GENERIC)
    expect(result.resolvedImageUrl).toBeUndefined()
    expect(result.asset).toMatchObject({
      assetType: 'typographic_fallback',
      reasonCode: 'ai_generation_failed',
      reasonCodes: ['picture_failed_moderation'],
      pictureFailure: { errorClass: 'moderation', provider: 'byteplus', model: 'seedream', httpStatus: 400 },
    })
    expect(result.asset.pictureFailure?.errorDetail).toContain('OutputImageSensitiveContentDetected')
    // Recording only: exactly one call, no second model asked.
    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(1)
  })

  it('the ladder\'s clock running out on the single Seedream call is a timeout', async () => {
    mocks.generateGraphicImage.mockRejectedValue(new Error('Selected image model seedream failed: seedream exceeded the image budget'))
    const result = await resolveAiAsset(GENERIC)
    expect(result.asset).toMatchObject({
      reasonCode: 'ai_generation_failed',
      reasonCodes: ['picture_failed_timeout'],
      pictureFailure: { errorClass: 'timeout', model: 'seedream' },
    })
  })

  it('a picture the provider returned but that cannot be decoded is an invalid response from that model', async () => {
    mocks.generateGraphicImage.mockResolvedValue({
      bytes: Buffer.from('not a picture'), contentType: 'image/png', model: 'seedream', referenceTrace: [], fellBackFrom: [],
    })
    const result = await resolveAiAsset(GENERIC)
    expect(result.asset).toMatchObject({
      reasonCode: 'ai_generation_failed',
      reasonCodes: ['picture_failed_invalid_response'],
      pictureFailure: { errorClass: 'invalid_response', model: 'seedream', provider: 'byteplus' },
    })
  })

  it('a success carries no failure record', async () => {
    const result = await resolveAiAsset(GENERIC)
    expect(result.asset.assetType).toBe('ai_fallback')
    expect(result.asset.pictureFailure).toBeUndefined()
  })
})

describe('resolveAiAsset — a story picture on GPT Image 2.5 Flare (ENG-848)', () => {
  const FLARE = { ...BASE, protectedPersonNames: [], subjectKind: 'generic' as const, model: 'gpt-image-2.5-flare' as const, resolution: '1K' as const }

  it('hands the ladder the model, its 1K tier and the meter tag — and no second model', async () => {
    mocks.generateGraphicImage.mockResolvedValue({
      bytes: await painted(), contentType: 'image/png', model: 'gpt-image-2.5-flare', referenceTrace: [], fellBackFrom: [],
    })
    const result = await resolveAiAsset(FLARE)
    const options = mocks.generateGraphicImage.mock.calls[0][0]
    expect(options).toMatchObject({ model: 'gpt-image-2.5-flare', resolution: '1K', aspectRatio: '4:5', usageTag: 'carousel.content-picture' })
    expect(options).not.toHaveProperty('fallbackModels')
    expect(result.asset).toMatchObject({ assetType: 'ai_fallback', generationModel: 'gpt-image-2.5-flare' })
  })

  it('no resolution given: the ladder keeps its own default (the layered path is unchanged)', async () => {
    await resolveAiAsset({ ...FLARE, resolution: undefined })
    expect(mocks.generateGraphicImage.mock.calls[0][0]).not.toHaveProperty('resolution')
  })

  it('a moderation refusal is recorded against Flare on OpenRouter; the slide goes text-only, one call', async () => {
    mocks.generateGraphicImage.mockRejectedValue(Object.assign(
      new Error('Failed to generate image after 1 attempts. OpenRouter Image API error: 400 - {"error":{"message":"rejected by the safety system"}}'),
      { name: 'GraphicModerationError', model: 'gpt-image-2.5-flare', fellBackFrom: [] },
    ))
    const result = await resolveAiAsset(FLARE)
    expect(result.resolvedImageUrl).toBeUndefined()
    expect(result.asset).toMatchObject({
      assetType: 'typographic_fallback',
      reasonCodes: ['picture_failed_moderation'],
      pictureFailure: { errorClass: 'moderation', provider: 'openrouter', model: 'gpt-image-2.5-flare', httpStatus: 400 },
    })
    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(1)
  })

  it('its clock running out is a timeout on Flare', async () => {
    mocks.generateGraphicImage.mockRejectedValue(new Error(
      'Selected image model gpt-image-2.5-flare failed: Failed to generate image after 1 attempts. The operation was aborted due to timeout',
    ))
    const result = await resolveAiAsset(FLARE)
    expect(result.asset).toMatchObject({
      reasonCodes: ['picture_failed_timeout'],
      pictureFailure: { errorClass: 'timeout', provider: 'openrouter', model: 'gpt-image-2.5-flare' },
    })
  })
})

describe('resolveAiAsset — the picture reports how long its references took (ENG-808)', () => {
  const GENERIC = { ...BASE, protectedPersonNames: [], subjectKind: 'generic' as const }

  it('hands the ladder\'s referencesMs to the caller when it painted, and changes nothing about the picture', async () => {
    mocks.generateGraphicImage.mockResolvedValue({
      bytes: await painted(), contentType: 'image/png', model: 'seedream', referenceTrace: [], fellBackFrom: [],
      timings: { referencesMs: 4_321, rungs: [{ model: 'seedream', ms: 50_000, outcome: 'painted' }] },
    })
    const seen: Array<number | null> = []
    const result = await resolveAiAsset({ ...GENERIC, onReferencesMs: (ms) => seen.push(ms) })
    expect(seen).toEqual([4_321])
    expect(result.asset.assetType).toBe('ai_fallback')
  })

  it('reports nothing when the ladder threw', async () => {
    mocks.generateGraphicImage.mockRejectedValue(new Error('Selected image model seedream failed: overloaded'))
    const seen: Array<number | null> = []
    await resolveAiAsset({ ...GENERIC, onReferencesMs: (ms) => seen.push(ms) })
    expect(seen).toEqual([])
  })
})

describe('resolveAiAsset — ENG-1358 the photographic register, and its check', () => {
  const promptOfCall = (index: number) => (mocks.generateGraphicImage.mock.calls[index][0] as { prompt: string }).prompt
  const PHOTO = { ...BASE, fallbackReason: 'no_semantic_image_match' as const, pictureRegister: 'photographic' as const }

  it('a clean read ships the photo-style picture, its check on the record; an illustration is never probed', async () => {
    const photographic = await resolveAiAsset(PHOTO)
    expect(photographic.resolvedImageUrl).toMatch(/^data:image\/png;base64,/)
    expect(photographic.asset).toMatchObject({ assetType: 'ai_fallback', imageRegister: 'photographic', photoStyleCheck: { status: 'clear' } })
    expect(photographic.asset.reasonCodes ?? []).not.toContain('photo_style_picture_illustrated')
    expect(mocks.probe).toHaveBeenCalledTimes(1)
    // The probe read the slide-sized picture, inside its own floor and cap.
    const [picture, options] = mocks.probe.mock.calls[0] as [Buffer, { timeoutMs: number }]
    expect([(await sharp(picture).metadata()).width]).toEqual([1080])
    expect(options.timeoutMs).toBeGreaterThanOrEqual(5_000)
    expect(options.timeoutMs).toBeLessThanOrEqual(15_000)
    expect(promptOfCall(0)).toContain('PHOTOGRAPHIC-STYLE')
    expect(promptOfCall(0)).toContain('NO PEOPLE AT ALL')

    const illustrated = await resolveAiAsset({ ...BASE, fallbackReason: 'no_semantic_image_match' })
    expect(illustrated.asset).toMatchObject({ assetType: 'ai_fallback', imageRegister: 'illustration' })
    expect(illustrated.asset).not.toHaveProperty('photoStyleCheck')
    expect(mocks.probe).toHaveBeenCalledTimes(1)
    expect(promptOfCall(1)).toContain('an ILLUSTRATION, not a photograph')
  })

  for (const [what, read, check] of [
    ['people', { ...CLEAN_READ, people: true }, { status: 'flagged', flags: ['people'] }],
    ['invented writing', { ...CLEAN_READ, writing: true }, { status: 'flagged', flags: ['writing'] }],
    // Review — signage the probe did not call the thing's own mark is invented writing (a screen of headlines).
    ['signage that is not the thing\'s own mark', { ...CLEAN_READ, signage: true }, { status: 'flagged', flags: ['writing'] }],
    ['an unreadable check', { status: 'unavailable', reason: 'media detector reply could not be read' }, { status: 'unread', reason: 'media detector reply could not be read' }],
    ['a read that says nothing about people', { status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.9, photoreal: true }, { status: 'unread' }],
    // Review, 20 Oct — a whole generated picture the probe found no picture in was never read.
    ['a read that finds no picture at all', { status: 'none' }, { status: 'unread', reason: 'the check found no picture to read' }],
  ] as const) {
    it(`${what}: drawn again ONCE as an illustration, and the record says why`, async () => {
      mocks.probe.mockResolvedValue(read)
      const result = await resolveAiAsset(PHOTO)
      expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(2)
      expect(promptOfCall(0)).toContain('PHOTOGRAPHIC-STYLE')
      expect(promptOfCall(1)).toContain('an ILLUSTRATION, not a photograph')
      expect(mocks.probe).toHaveBeenCalledTimes(1)
      expect(result.resolvedImageUrl).toMatch(/^data:image\/png;base64,/)
      expect(result.asset).toMatchObject({
        assetType: 'ai_fallback',
        imageRegister: 'illustration',
        reasonCodes: expect.arrayContaining(['photo_style_picture_illustrated']),
        photoStyleCheck: check,
        generationPrompt: expect.stringContaining('an ILLUSTRATION, not a photograph'),
      })
      expect(result.asset.rationale).toContain('so it was drawn as an illustration instead')
    })
  }

  it('ENG-2233 — a building, place or a thing\'s own mark is the slide\'s named subject: kept, with the review note', async () => {
    mocks.probe.mockResolvedValue({ ...CLEAN_READ, signage: true, buildings: true, ownMark: true })
    const result = await resolveAiAsset(PHOTO)
    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(1)
    expect(result.asset).toMatchObject({ photoStyleCheck: { status: 'clear', named: true } })
    expect(result.asset.reasonCodes).toContain('ai_picture_named_subject')
  })

  it('the illustration in its place fails too: no picture on the slide, never the unchecked photo', async () => {
    mocks.probe.mockResolvedValue({ status: 'unavailable', reason: 'timeout' })
    mocks.generateGraphicImage
      .mockResolvedValueOnce({ bytes: await painted(), contentType: 'image/png', model: 'seedream', referenceTrace: [], fellBackFrom: [] })
      .mockRejectedValueOnce(new Error('provider down'))
    const result = await resolveAiAsset(PHOTO)
    expect(result.resolvedImageUrl).toBeUndefined()
    expect(result.asset).toMatchObject({ assetType: 'typographic_fallback', reasonCodes: ['photo_style_picture_refused'], photoStyleCheck: { status: 'unread' } })
    expect(result.asset.rationale).toContain('the illustration failed (provider down)')
  })

  it('no time left for the illustration: no picture, never the unchecked photo', async () => {
    mocks.probe.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 10 * 60_000)
      return { ...CLEAN_READ, people: true }
    })
    const result = await resolveAiAsset({ ...PHOTO, budgetMs: 80_000 })
    expect(mocks.generateGraphicImage).toHaveBeenCalledTimes(1)
    expect(result.resolvedImageUrl).toBeUndefined()
    expect(result.asset).toMatchObject({ assetType: 'typographic_fallback', reasonCodes: ['photo_style_picture_refused'], photoStyleCheck: { status: 'flagged', flags: ['people'] } })
  })

  it('review, 20 Oct — the illustration in its place refused for a figure: "refused", never "illustrated"', async () => {
    mocks.probe.mockResolvedValue({ ...CLEAN_READ, people: true })
    mocks.checkGeneratedFigure
      .mockResolvedValueOnce({ status: 'clear', confidence: 0.9 })
      .mockResolvedValueOnce({ status: 'figure', what: 'a man at a lectern', confidence: 0.9 })
    const result = await resolveAiAsset({ ...PHOTO, protectedPersonNames: ['Rosmah Mansor'] })
    expect(result.resolvedImageUrl).toBeUndefined()
    expect(result.asset.assetType).toBe('typographic_fallback')
    expect(result.asset.reasonCodes).toEqual(expect.arrayContaining(['generated_figure_refused', 'photo_style_picture_refused']))
    expect(result.asset.reasonCodes).not.toContain('photo_style_picture_illustrated')
  })

  it('review, 20 Oct — a photo-style redraw after a refused figure keeps the check\'s 5 s floor in reserve', async () => {
    mocks.checkGeneratedFigure
      .mockResolvedValueOnce({ status: 'figure', what: 'a man at a podium', confidence: 0.9 })
      .mockResolvedValue({ status: 'clear', confidence: 0.9 })
    await resolveAiAsset({ ...PHOTO, protectedPersonNames: ['Rosmah Mansor'] })
    const photoRedraw = (mocks.generateGraphicImage.mock.calls[1][0] as { budgetMs: number }).budgetMs
    mocks.generateGraphicImage.mockClear()
    mocks.checkGeneratedFigure.mockReset()
      .mockResolvedValueOnce({ status: 'figure', what: 'a man at a podium', confidence: 0.9 })
      .mockResolvedValue({ status: 'clear', confidence: 0.9 })
    await resolveAiAsset({ ...BASE, fallbackReason: 'no_semantic_image_match', protectedPersonNames: ['Rosmah Mansor'] })
    const illustrationRedraw = (mocks.generateGraphicImage.mock.calls[1][0] as { budgetMs: number }).budgetMs
    // The redraw's budget leaves the photo-style check its 5 s floor (none for an illustration).
    expect(illustrationRedraw - photoRedraw).toBeGreaterThanOrEqual(4_000)
    expect(illustrationRedraw - photoRedraw).toBeLessThanOrEqual(6_000)
  })

  it('the probe\'s usage row names the run and workspace the picture is charged to', async () => {
    const attribution = { runId: 'run-1', workspaceId: 'ws-1' }
    await resolveAiAsset({ ...PHOTO, attribution } as Parameters<typeof resolveAiAsset>[0])
    expect(mocks.probe.mock.calls[0][1]).toMatchObject({ attribution })
  })

  it('a refused figure on a photographic picture is named as one, and redrawn with nobody in it', async () => {
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'figure', what: 'a man at a podium', confidence: 0.9 })
    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: ['Rosmah Mansor'], pictureRegister: 'photographic' })
    expect(result.asset.rationale).toContain('The generated photo-style picture showed a figure')
    const retry = promptOfCall(1)
    expect(retry).toContain('RETRY — NOBODY IN IT')
    expect(retry).toContain('PHOTOGRAPHIC-STYLE')
  })
})
