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

const mocks = vi.hoisted(() => ({ generateGraphicImage: vi.fn(), checkGeneratedFigure: vi.fn(), isSeedreamConfigured: vi.fn() }))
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
  mocks.generateGraphicImage.mockResolvedValue({
    bytes: await painted(), contentType: 'image/png', model: 'seedream', referenceTrace: [], fellBackFrom: [],
  })
})

describe('resolveAiAsset — the figure check on a named-person slide (ENG-720)', () => {
  it('refuses a picture with a figure: text-only, reason on the record, provenance kept', async () => {
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'figure', what: 'silhouette of a man at a podium', confidence: 0.9 })

    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: ['Rosmah Mansor'] })

    expect(result.resolvedImageUrl).toBeUndefined()
    expect(result.asset).toMatchObject({
      assetType: 'typographic_fallback',
      reasonCode: 'exact_person_photo_unavailable',
      reasonCodes: ['generated_figure_refused'],
      figureCheck: { status: 'figure', what: 'silhouette of a man at a podium' },
      subjectKind: 'named_person',
      generationModel: 'seedream',
    })
    // The check spends what is left of the slide's ladder budget, never more.
    const [, options] = mocks.checkGeneratedFigure.mock.calls[0] as [Buffer, { timeoutMs: number }]
    expect(options.timeoutMs).toBeGreaterThan(100_000)
    expect(options.timeoutMs).toBeLessThanOrEqual(150_000)
    expect(result.asset.rationale).toContain('silhouette of a man at a podium')
    // The check saw the picture the slide would have received (the normalised 1080×1350 PNG), not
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

describe('resolveAiAsset — the piece-level figure ban (ENG-723)', () => {
  it('a generic slide on a named-person piece is checked like a named-person slide, and the record says why', async () => {
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'clear', confidence: 0.8 })

    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: [], subjectKind: 'generic', figureBanFromPiece: true })

    expect(mocks.checkGeneratedFigure).toHaveBeenCalledTimes(1)
    expect(result.asset).toMatchObject({ assetType: 'ai_fallback', subjectKind: 'generic', figureBan: 'piece', figureCheck: { status: 'clear' } })
    // The prompt the painter got carries the ban even though the slide names nobody.
    expect(mocks.generateGraphicImage.mock.calls[0][0].prompt).toContain('Do NOT depict any human figure at all')
  })

  it('a figure on such a slide is refused, exactly as on the named slide', async () => {
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'figure', what: 'a man at a lectern', confidence: 0.9 })

    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: [], subjectKind: 'generic', figureBanFromPiece: true })

    expect(result.resolvedImageUrl).toBeUndefined()
    expect(result.asset).toMatchObject({ assetType: 'typographic_fallback', reasonCodes: ['generated_figure_refused'], figureBan: 'piece' })
  })

  it('the slide that names the person records the ban as its own, not the piece\'s', async () => {
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'clear', confidence: 0.8 })
    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: ['Rosmah Mansor'], figureBanFromPiece: true })
    expect(result.asset.figureBan).toBe('slide')
  })

  it('the operator\'s "show the real people" stands the piece ban down too', async () => {
    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: [], subjectKind: 'generic', figureBanFromPiece: true, allowRealPeople: true })
    expect(mocks.checkGeneratedFigure).not.toHaveBeenCalled()
    expect(result.asset.figureBan).toBeUndefined()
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
