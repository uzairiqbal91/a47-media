/**
 * ENG-720 — a named-person slide's generated picture is checked for a figure before it becomes
 * CONTENT, and a picture with one goes text-only with the reason on the record.
 *
 * Measured 2026-09-18: 7 of the 9 "copied subject" slides ENG-707 found had the figure already in
 * the content picture — a silhouetted man in a suit, drawn for a court story under a prompt that
 * only forbade faces. The slide render is told CONTENT always wins, so the only place to stop it
 * is here.
 */
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ generateGraphicImage: vi.fn(), checkGeneratedFigure: vi.fn() }))
vi.mock('@/lib/ai/generate-graphic-image', () => ({ generateGraphicImage: mocks.generateGraphicImage }))
vi.mock('@/lib/content/generated-figure-check', () => ({ checkGeneratedFigure: mocks.checkGeneratedFigure }))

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
})

beforeEach(async () => {
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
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
