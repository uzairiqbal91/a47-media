/**
 * ENG-708 — the brief parser clips prose it will never paint instead of refusing the brief.
 *
 * Staging `3716ab71` (2026-09-19): the model wrote a headline, FOUR whole elements and an 828-character
 * `visual_direction`. The 600-character cap failed the parse, the reader fell back to the storyboard
 * section, and the picture carried one packed element cut at 160 characters — "… 3." with nothing
 * after it. The fixture is that storyboard, verbatim.
 */
import { describe, expect, it } from 'vitest'
import fixture from './fixtures/picture-brief-staging-3716ab71.json'
import {
  PICTURE_BRIEF_VISUAL_DIRECTION_MAX_CHARS,
  pictureBriefSchema,
  pictureBriefWords,
  readPictureBrief,
  splitSectionBodyIntoElements,
} from '@/lib/ai/picture-brief-prompts'

describe('pictureBriefSchema clips rather than refuses', () => {
  it('accepts the staging brief whose visual_direction is 828 characters, keeping all four elements', () => {
    const raw = fixture.graphic_structure.picture_brief
    expect(raw.visual_direction.length).toBeGreaterThan(PICTURE_BRIEF_VISUAL_DIRECTION_MAX_CHARS)
    const parsed = pictureBriefSchema.safeParse(raw)
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    expect(parsed.data.elements.map((element) => element.text)).toEqual([
      'Payment border + identity border',
      'Remittance fees: around 9% → under 3%',
      'eKYC onboarding costs: −90%',
      'Ghana-Rwanda link; implementation varies by country',
    ])
    expect(parsed.data.visual_direction.length).toBe(PICTURE_BRIEF_VISUAL_DIRECTION_MAX_CHARS)
  })

  it('readPictureBrief on that storyboard returns the model brief, not the packed section fallback', () => {
    const brief = readPictureBrief(fixture)
    expect(brief?.elements).toHaveLength(4)
    expect(brief?.elements.some((element) => element.text.endsWith('3.'))).toBe(false)
  })

  it('a painted string over 160 characters is still refused — the check needs the whole word', () => {
    const raw = { ...fixture.graphic_structure.picture_brief, elements: [{ text: 'x'.repeat(161) }] }
    expect(pictureBriefSchema.safeParse(raw).success).toBe(false)
  })

  it('more than eight elements keeps the first eight', () => {
    const raw = {
      ...fixture.graphic_structure.picture_brief,
      elements: Array.from({ length: 11 }, (_, index) => ({ text: `Step ${index + 1}` })),
    }
    const parsed = pictureBriefSchema.safeParse(raw)
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.elements).toHaveLength(8)
  })
})

describe('pictureBriefWords', () => {
  it('drops an element that is only the brand name — the mark carries it (staging 04a26a38)', () => {
    const brief = pictureBriefSchema.parse({
      headline: 'The payment border: what changed',
      elements: [{ text: 'eKYC costs down 90%' }, { text: 'TORCHLIGHT 10' }],
      visual_direction: 'x',
      wordless: false,
    })
    expect(pictureBriefWords(brief, { brandName: 'Torchlight 10' })).toEqual(['The payment border: what changed', 'eKYC costs down 90%'])
    expect(pictureBriefWords(brief)).toHaveLength(3)
  })
})

describe('the section fallback splits a numbered body into whole elements', () => {
  it('"1. … 2. … 3. …" becomes three elements, none cut mid-fact', () => {
    const body = fixture.graphic_structure.slides_or_sections[0].body_text
    const elements = splitSectionBodyIntoElements(body)
    expect(elements).toHaveLength(3)
    expect(elements[0]).toBe('Payment routing and identity verification were separate cross-border constraints.')
    expect(elements[2]).toMatch(/^Ghana-Rwanda arrangements/)
    expect(elements.every((element) => element.length <= 160)).toBe(true)
  })

  it('one item per line splits on lines; a plain paragraph is one element cut at a word boundary', () => {
    expect(splitSectionBodyIntoElements('- Kick-off\n- Half time\n- Full time')).toEqual(['Kick-off', 'Half time', 'Full time'])
    const long = Array.from({ length: 40 }, (_, index) => `word${index}`).join(' ')
    const [only, ...rest] = splitSectionBodyIntoElements(long)
    expect(rest).toHaveLength(0)
    expect(only.length).toBeLessThanOrEqual(160)
    expect(only.endsWith('word')).toBe(false)
    expect(long.startsWith(only)).toBe(true)
  })

  it('an empty body is no elements', () => {
    expect(splitSectionBodyIntoElements('   ')).toEqual([])
  })
})
