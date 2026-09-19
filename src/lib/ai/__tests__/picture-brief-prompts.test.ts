/**
 * ENG-708 — the picture brief: parsed the way the prompt's own example is written, derived when
 * the model skipped it, and wordless when the operator said so.
 */
import { describe, expect, it } from 'vitest'
import {
  asksForWordlessPicture,
  pictureBriefSchema,
  pictureBriefStoryboardRules,
  pictureBriefWords,
  readPictureBrief,
} from '@/lib/ai/picture-brief-prompts'

describe('pictureBriefSchema', () => {
  it("accepts the prompt's own example shapes — a worded brief and a wordless one", () => {
    // The trap ENG-708's plan named: a schema that refuses the nulls the prompt's example writes.
    expect(pictureBriefSchema.safeParse({
      headline: 'The 67°F rule',
      elements: [{ text: 'Core temperature drops 1–2°F before sleep', anchor: 'drop in core body temperature of 1–2°F' }],
      visual_direction: 'A calm bedroom infographic with a thermometer',
      wordless: false,
    }).success).toBe(true)
    expect(pictureBriefSchema.safeParse({
      headline: null,
      elements: [],
      visual_direction: 'A single symbolic cover: an empty courtroom chair under a spotlight',
      wordless: true,
    }).success).toBe(true)
  })

  it('refuses an element with no text and a brief with no visual direction', () => {
    expect(pictureBriefSchema.safeParse({ headline: 'x', elements: [{ text: '' }], visual_direction: 'y', wordless: false }).success).toBe(false)
    expect(pictureBriefSchema.safeParse({ headline: 'x', elements: [], visual_direction: '', wordless: false }).success).toBe(false)
  })
})

describe('readPictureBrief', () => {
  it('reads picture_brief off the storyboard and lists its painted words in order', () => {
    const brief = readPictureBrief({
      graphic_structure: {
        picture_brief: {
          headline: 'How rates hit the transfer budget',
          elements: [{ text: 'Rates up' }, { text: 'Borrowing costs up' }, { text: 'Budget down' }],
          visual_direction: 'A three-step flow diagram, left to right',
          wordless: false,
        },
      },
    })
    expect(brief?.wordless).toBe(false)
    expect(pictureBriefWords(brief!)).toEqual(['How rates hit the transfer budget', 'Rates up', 'Borrowing costs up', 'Budget down'])
  })

  it('derives a brief from the first section when the model wrote none', () => {
    const brief = readPictureBrief({
      graphic_structure: {
        slides_or_sections: [{
          slide_number: 1,
          headline: 'Cooler rooms, better sleep',
          body_text: 'Aim for 15–19°C',
          visual_description: 'A thermometer beside a bed',
          article_anchor: 'ideal bedroom temperature range (60-67°F/15-19°C)',
        }],
      },
    })
    expect(brief).toMatchObject({
      headline: 'Cooler rooms, better sleep',
      elements: [{ text: 'Aim for 15–19°C', anchor: 'ideal bedroom temperature range (60-67°F/15-19°C)' }],
      visual_direction: 'A thermometer beside a bed',
      wordless: false,
    })
  })

  it('a wordless ask overrides a brief that still carries words; a brief with no words is wordless', () => {
    const worded = { headline: 'Title', elements: [{ text: 'a fact' }], visual_direction: 'a scene', wordless: false }
    expect(readPictureBrief({ graphic_structure: { picture_brief: worded } }, { wordlessAsk: true }))
      .toEqual({ headline: null, elements: [], visual_direction: 'a scene', wordless: true })
    expect(readPictureBrief({ graphic_structure: { picture_brief: { ...worded, headline: null, elements: [] } } })?.wordless).toBe(true)
  })

  it('returns null when there is no graphic plan at all', () => {
    expect(readPictureBrief({ text_structure: {} })).toBeNull()
    expect(readPictureBrief(null)).toBeNull()
  })
})

describe('asksForWordlessPicture', () => {
  it.each([
    'a single cover image that describes the story: no words, nothing',
    'a wordless cover',
    'a text-free illustration',
    'a poster without any text',
  ])('recognises: %s', (ask) => {
    expect(asksForWordlessPicture(ask)).toBe(true)
  })
  it.each(['an infographic with the key numbers', 'a flow diagram of interest rates', undefined])('does not fire on: %s', (ask) => {
    expect(asksForWordlessPicture(ask)).toBe(false)
  })
})

describe('pictureBriefStoryboardRules', () => {
  it('names the ask, the shape, the word cap and the wordless rule', () => {
    const rules = pictureBriefStoryboardRules({ requestedFormat: 'a flow diagram', aspectRatio: '4:5' })
    expect(rules).toContain('a flow diagram')
    expect(rules).toContain('4:5')
    expect(rules).toMatch(/At most 45 painted words/)
    expect(rules).toMatch(/"wordless": true, "headline": null and "elements": \[\]/)
    expect(rules).toMatch(/Never plan a human figure/)
    // The first prod Graphic (Myco be9f580d) tripped the storyboard's unverified-Sources gate.
    expect(rules).toMatch(/no "Sources" section/)
    // The first painted Graphic (Myco f57ede67): one element carried five steps with arrows, and the
    // visual direction asked for a "rate-range badge" the elements never named — the word-check
    // then flagged the figure the painter added. Both rules exist because of that picture.
    expect(rules).toMatch(/ONE step, fact or label per element/)
    expect(rules).toMatch(/must not ask for any words, numbers, badges/)
  })
})
