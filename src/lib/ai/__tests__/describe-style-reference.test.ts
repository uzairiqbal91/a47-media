/**
 * ENG-527 — a STYLE reference must contribute visual language, never subject matter.
 *
 * Reproduced 2026-09-04: a Merdeka collage attached as the style reference for a story about an
 * American UFC fighter put the Petronas Towers, the KL Tower, a lion dance and batik onto the slide
 * in 5 of 6 generations. The prompt already forbade it and was ignored, and an added instruction
 * did not help. So the partition is done here, in words, instead of being left to the model.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const visionMock = vi.fn()
vi.mock('@/lib/ai/openrouter', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/openrouter')>()
  return { ...actual, callOpenRouterVision: (...a: unknown[]) => visionMock(...a) }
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
  composition: 'full-height figure occupying the centre, landmarks massed along the lower third',
  treatment: 'cutout collage with halftone texture and light leaks',
  excluded_subjects: ['Petronas Towers', 'KL Tower', 'lion dance mask', 'man in red shirt'],
})

const bytes = (seed: string) => Buffer.from(seed.repeat(8))

beforeEach(() => {
  visionMock.mockReset()
  __resetStyleDescriptionCache()
})

describe('describeStyleReference', () => {
  it('returns the style axes and the subjects to exclude', async () => {
    visionMock.mockResolvedValue(MERDEKA)
    const d = await describeStyleReference(bytes('a'), 'image/png')
    expect(d.palette).toEqual(['#E8452C', '#F5A524', '#2B3FA0'])
    expect(d.typography).toContain('condensed')
    expect(d.treatment).toContain('collage')
    expect(d.excludedSubjects).toContain('Petronas Towers')
    expect(d.descriptionFailed).toBeUndefined()
  })

  it('pays for ONE vision call when every slide carries the same reference', async () => {
    visionMock.mockResolvedValue(MERDEKA)
    const ref = bytes('same')
    // Nine slides, started concurrently, exactly as a nine-slide carousel renders.
    await Promise.all(Array.from({ length: 9 }, () => describeStyleReference(ref, 'image/png')))
    expect(visionMock).toHaveBeenCalledTimes(1)
  })

  it('describes two different references separately', async () => {
    visionMock.mockResolvedValue(MERDEKA)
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
    visionMock.mockRejectedValueOnce(new Error('blip')).mockResolvedValue(MERDEKA)
    const ref = bytes('retry')
    const first = await describeStyleReference(ref, 'image/png')
    expect(first.descriptionFailed).toBe(true)
    const second = await describeStyleReference(ref, 'image/png')
    expect(second.descriptionFailed).toBeUndefined()
    expect(second.palette.length).toBeGreaterThan(0)
  })

  it('treats unparseable output as a failure rather than an empty style', async () => {
    visionMock.mockResolvedValue('not json at all')
    const d = await describeStyleReference(bytes('junk'), 'image/png')
    expect(d.descriptionFailed).toBe(true)
  })
})

describe('formatStyleReferenceDescription', () => {
  const full: StyleReferenceDescription = {
    summary: '',
    palette: ['#E8452C'],
    typography: 'heavy condensed sans',
    composition: 'figure centre, landmarks lower third',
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
    expect(text).toContain('landmarks lower third')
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
