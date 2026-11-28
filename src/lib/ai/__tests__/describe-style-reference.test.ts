/**
 * ENG-527 — a STYLE reference must contribute visual language, never subject matter.
 *
 * Reproduced 2026-09-04: a Merdeka collage attached as the style reference for a story about an
 * American UFC fighter put the Petronas Towers, the KL Tower, a lion dance and batik onto the slide
 * in 5 of 6 generations. The prompt already forbade it and was ignored, and an added instruction
 * did not help. So the partition is done here, in words, instead of being left to the model.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { OpenRouterCompletion } from '@/lib/ai/openrouter'

const visionMock = vi.fn()
vi.mock('@/lib/ai/openrouter', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/openrouter')>()
  return { ...actual, callOpenRouterVisionWithFinishReason: (...a: unknown[]) => visionMock(...a) }
})

import {
  describeStyleReference,
  formatStyleReferenceDescription,
  __resetStyleDescriptionCache,
  type StyleReferenceDescription,
} from '@/lib/ai/describe-style-reference'

const MERDEKA = JSON.stringify({
  palette: ['#E8452C', '#F5A524', '#2B3FA0'],
  typography: 'heavy condensed sans, all caps, headline across the upper third',
  composition: 'a full-height mass at centre, a dense band of forms across the lower third',
  treatment: 'cutout collage with halftone texture and light leaks',
  excluded_subjects: ['Petronas Towers', 'KL Tower', 'lion dance mask', 'man in red shirt'],
})

const bytes = (seed: string) => Buffer.from(seed.repeat(8))

function visionOk(content: string, finishReason: string | null = 'stop'): OpenRouterCompletion {
  return { content, finishReason, model: 'test', usage: null }
}

beforeEach(() => {
  visionMock.mockReset()
  __resetStyleDescriptionCache()
})

describe('describeStyleReference', () => {
  it('returns the style axes and the subjects to exclude', async () => {
    visionMock.mockResolvedValue(visionOk(MERDEKA))
    const d = await describeStyleReference(bytes('a'), 'image/png')
    expect(d.palette).toEqual(['#E8452C', '#F5A524', '#2B3FA0'])
    expect(d.typography).toContain('condensed')
    expect(d.treatment).toContain('collage')
    expect(d.excludedSubjects).toContain('Petronas Towers')
    expect(d.descriptionFailed).toBeUndefined()
  })

  it('asks for the vision default token budget, not a cap that truncates the JSON', async () => {
    visionMock.mockResolvedValue(visionOk(MERDEKA))
    await describeStyleReference(bytes('a'), 'image/png')
    expect(visionMock.mock.calls[0][3]).toMatchObject({ maxTokens: 4096 })
  })

  it('pays for ONE vision call when every slide carries the same reference', async () => {
    visionMock.mockResolvedValue(visionOk(MERDEKA))
    const ref = bytes('same')
    // Nine slides, started concurrently, exactly as a nine-slide carousel renders.
    await Promise.all(Array.from({ length: 9 }, () => describeStyleReference(ref, 'image/png')))
    expect(visionMock).toHaveBeenCalledTimes(1)
  })

  it('describes two different references separately', async () => {
    visionMock.mockResolvedValue(visionOk(MERDEKA))
    await describeStyleReference(bytes('one'), 'image/png')
    await describeStyleReference(bytes('two'), 'image/png')
    expect(visionMock).toHaveBeenCalledTimes(2)
  })

  it('fails OPEN and says so when vision throws', async () => {
    visionMock.mockRejectedValue(new Error('vision timeout'))
    const d = await describeStyleReference(bytes('x'), 'image/png')
    expect(d.descriptionFailed).toBe(true)
    expect(d.summary).toBe('')
    expect(d.palette).toEqual([])
  })

  it('does not cache a failure — a transient outage must not disable description', async () => {
    // ENG-2244 — the careful read and its one brief retry both fail; the next describe asks afresh.
    visionMock.mockRejectedValueOnce(new Error('blip')).mockRejectedValueOnce(new Error('blip')).mockResolvedValue(visionOk(MERDEKA))
    const ref = bytes('retry')
    const first = await describeStyleReference(ref, 'image/png')
    expect(first.descriptionFailed).toBe(true)
    const second = await describeStyleReference(ref, 'image/png')
    expect(second.descriptionFailed).toBeUndefined()
    expect(second.palette.length).toBeGreaterThan(0)
  })

  it('ENG-2244: gives the careful read 30 s, and asks a read that did not answer once more, thinking less', async () => {
    visionMock.mockRejectedValueOnce(new Error('Failed Vision API after 1 attempts. OpenRouter Vision API timed out')).mockResolvedValue(visionOk(MERDEKA))
    const d = await describeStyleReference(bytes('slow'), 'image/png')
    expect(d.descriptionFailed).toBeUndefined()
    expect(visionMock).toHaveBeenCalledTimes(2)
    expect(visionMock.mock.calls[0][3]).toMatchObject({ timeout: 30_000, maxRetries: 1 })
    expect(visionMock.mock.calls[0][3].reasoning).toBeUndefined()
    expect(visionMock.mock.calls[1][3]).toMatchObject({ timeout: 20_000, maxRetries: 1, reasoning: { effort: 'low', exclude: true } })
  })

  it('ENG-2244: two tries at most, so a slow reference never costs three 20 s waits', async () => {
    visionMock.mockRejectedValue(new Error('timed out'))
    const d = await describeStyleReference(bytes('down'), 'image/png')
    expect(d.descriptionFailed).toBe(true)
    expect(visionMock).toHaveBeenCalledTimes(2)
  })

  it('ENG-2244: a refused request (4xx) is not asked again; a rate limit is, after a moment', async () => {
    visionMock.mockRejectedValue(new Error('Failed Vision API after 1 attempts. OpenRouter Vision API error: 400'))
    expect((await describeStyleReference(bytes('bad-request'), 'image/png')).descriptionFailed).toBe(true)
    expect(visionMock).toHaveBeenCalledTimes(1)
    visionMock.mockReset()
    visionMock.mockRejectedValueOnce(new Error('Failed Vision API after 1 attempts. OpenRouter Vision API error: 429 (rate limited — try again in a moment)')).mockResolvedValue(visionOk(MERDEKA))
    const startedAt = Date.now()
    expect((await describeStyleReference(bytes('rate-limited'), 'image/png')).descriptionFailed).toBeUndefined()
    expect(visionMock).toHaveBeenCalledTimes(2)
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(900)
  })

  it('ENG-2244: a cut-short answer is asked once more; an answer that came back unusable is not', async () => {
    visionMock.mockResolvedValueOnce(visionOk(MERDEKA, 'length')).mockResolvedValue(visionOk(MERDEKA))
    expect((await describeStyleReference(bytes('cut-then-ok'), 'image/png')).descriptionFailed).toBeUndefined()
    expect(visionMock).toHaveBeenCalledTimes(2)
    visionMock.mockReset()
    visionMock.mockResolvedValue(visionOk('not json at all'))
    expect((await describeStyleReference(bytes('junk-once'), 'image/png')).descriptionFailed).toBe(true)
    expect(visionMock).toHaveBeenCalledTimes(1)
  })

  it('treats unparseable output as a failure rather than an empty style', async () => {
    visionMock.mockResolvedValue(visionOk('not json at all'))
    const d = await describeStyleReference(bytes('junk'), 'image/png')
    expect(d.descriptionFailed).toBe(true)
  })

  it('refuses a length stop before parsing, even when the fragment looks like JSON', async () => {
    visionMock.mockResolvedValue(visionOk(MERDEKA, 'length'))
    const d = await describeStyleReference(bytes('cut'), 'image/png')
    expect(d.descriptionFailed).toBe(true)
    expect(d.summary).toBe('')
  })

  it('treats palette-only with no excluded subjects as a truncated failure, not a style', async () => {
    visionMock.mockResolvedValue(visionOk(JSON.stringify({
      palette: ['#18233c', '#2d4263', '#9fb4c7'],
      typography: '',
      composition: '',
      treatment: '',
      excluded_subjects: [],
    })))
    const d = await describeStyleReference(bytes('palette'), 'image/png')
    expect(d.descriptionFailed).toBe(true)
    expect(d.summary).toBe('')
  })

  it('still accepts an abstract field that has composition but no subjects', async () => {
    visionMock.mockResolvedValue(visionOk(JSON.stringify({
      palette: ['#111111'],
      typography: '',
      composition: 'full-bleed field, no divisions',
      treatment: 'flat colour',
      excluded_subjects: [],
    })))
    const d = await describeStyleReference(bytes('field'), 'image/png')
    expect(d.descriptionFailed).toBeUndefined()
    expect(d.composition).toContain('full-bleed')
    expect(d.excludedSubjects).toEqual([])
  })
})

describe('formatStyleReferenceDescription', () => {
  const full: StyleReferenceDescription = {
    summary: '',
    palette: ['#E8452C'],
    typography: 'heavy condensed sans',
    composition: 'figure centre, a dense band of forms across the lower third',
    treatment: 'cutout collage',
    excludedSubjects: ['Petronas Towers', 'lion dance mask'],
  }

  it('names every excluded subject as something not to draw', () => {
    const text = formatStyleReferenceDescription(full)
    expect(text).toContain('Petronas Towers')
    expect(text).toContain('lion dance mask')
    expect(text).toMatch(/Do not draw any of them/i)
  })

  it('carries the four style axes', () => {
    const text = formatStyleReferenceDescription(full)
    expect(text).toContain('#E8452C')
    expect(text).toContain('heavy condensed sans')
    expect(text).toContain('dense band of forms')
    expect(text).toContain('cutout collage')
  })

  it('returns an empty string when there is no style to report, not a bare heading', () => {
    expect(formatStyleReferenceDescription({
      summary: '', palette: [], typography: '', composition: '', treatment: '', excludedSubjects: [],
    })).toBe('')
  })

  it('omits the exclusion clause when the reference carries no subjects', () => {
    const text = formatStyleReferenceDescription({ ...full, excludedSubjects: [] })
    expect(text).toContain('#E8452C')
    expect(text).not.toMatch(/Do not draw/i)
  })
})
