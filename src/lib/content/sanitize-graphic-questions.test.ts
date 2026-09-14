import { describe, expect, it } from 'vitest'
import {
  isInterrogativeCopy,
  rewriteInterrogativeCopy,
  sanitizeGraphicStoryboardQuestions,
  shouldSanitizeGraphicQuestions,
} from './sanitize-graphic-questions'

describe('sanitize-graphic-questions (ENG-636)', () => {
  it('rewrites an interrogative section title to a declarative one', () => {
    expect(rewriteInterrogativeCopy('What Gulf Banks Are Building')).toBe(
      'Gulf Banks Are Building',
    )
    expect(rewriteInterrogativeCopy('What Gulf Banks Are Actually Building With AI')).toBe(
      'Gulf Banks Are Actually Building With AI',
    )
    expect(rewriteInterrogativeCopy("Where It's Running")).toBe("It's Running")
    expect(rewriteInterrogativeCopy("Who's Leading")).toBe('Leading')
  })

  it('rewrites body questions with a trailing mark', () => {
    expect(
      rewriteInterrogativeCopy(
        'How autonomous will these systems become? What decisions will humans still make?',
      ),
    ).toBe('These systems will become autonomous. Humans will still make decisions.')
  })

  it('leaves declarative copy unchanged', () => {
    expect(rewriteInterrogativeCopy('Gulf Banks Are Building')).toBe('Gulf Banks Are Building')
    expect(rewriteInterrogativeCopy('Regional lenders closed the gap.')).toBe(
      'Regional lenders closed the gap.',
    )
  })

  it('sanitizes a storyboard only when the confirmed question forbid is on', () => {
    const structure = {
      slides_or_sections: [
        {
          headline: 'What Gulf Banks Are Building',
          body_text: 'How autonomous will these systems become?',
          section_name: 'Where It Runs',
        },
      ],
      caption: 'What should readers do next?',
    }

    const off = sanitizeGraphicStoryboardQuestions(structure, false)
    expect(off).toEqual(structure)
    expect((off as typeof structure).slides_or_sections[0].headline).toBe(
      'What Gulf Banks Are Building',
    )

    const on = sanitizeGraphicStoryboardQuestions(structure, true) as typeof structure
    expect(on.slides_or_sections[0].headline).toBe('Gulf Banks Are Building')
    expect(on.slides_or_sections[0].body_text).toBe('These systems will become autonomous.')
    expect(on.slides_or_sections[0].section_name).toBe('It Runs')
    expect(on.caption).toBe('What should readers do next?')
  })

  it('shouldSanitizeGraphicQuestions is confirmed + forbid only', () => {
    expect(
      shouldSanitizeGraphicQuestions({
        provenance: 'confirmed',
        constraints: { forbidBodyQuestions: true },
      }),
    ).toBe(true)
    expect(
      shouldSanitizeGraphicQuestions({
        provenance: 'house',
        constraints: { forbidBodyQuestions: true },
      }),
    ).toBe(false)
    expect(
      shouldSanitizeGraphicQuestions({
        provenance: 'confirmed',
        constraints: { forbidBodyQuestions: false },
      }),
    ).toBe(false)
  })

  it('detects interrogative openers without a question mark', () => {
    expect(isInterrogativeCopy('What Gulf Banks Are Building')).toBe(true)
    expect(isInterrogativeCopy('Gulf Banks Are Building')).toBe(false)
  })
})
