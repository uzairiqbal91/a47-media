/**
 * ENG-439 U8 (R15) — where the phone excerpt cuts.
 *
 * The cut point is the part worth testing on its own: an off-by-one that drops the paragraph
 * carrying a piece's actual claim looks fine in a rendered snapshot and is obvious here.
 */
import { describe, it, expect } from 'vitest'
import { markdownBlocks, phoneExcerpt, PHONE_EXCERPT_PARAGRAPHS } from '../phone-excerpt'

const SIX = ['One.', 'Two.', 'Three.', 'Four.', 'Five.', 'Six.'].join('\n\n')

describe('splitting into blocks', () => {
  it('splits on blank lines, markdown’s own block boundary', () => {
    expect(markdownBlocks(SIX)).toHaveLength(6)
  })

  it('keeps a multi-line block — a list, a heading and its lines — whole', () => {
    // Splitting on single newlines would cut a list into its items and an excerpt could end on a
    // dangling bullet.
    const md = '## A heading\n\n- one\n- two\n- three\n\nAfter.'
    expect(markdownBlocks(md)).toEqual(['## A heading', '- one\n- two\n- three', 'After.'])
  })

  it('ignores runs of blank lines and trailing whitespace', () => {
    expect(markdownBlocks('A.\n\n\n\n   \n\nB.\n\n')).toEqual(['A.', 'B.'])
  })
})

describe('what gets shown', () => {
  it('cuts a long body to the first N blocks, in order', () => {
    const { excerpt, shown, total, truncated } = phoneExcerpt(SIX, 3)
    expect(excerpt).toBe('One.\n\nTwo.\n\nThree.')
    expect({ shown, total, truncated }).toEqual({ shown: 3, total: 6, truncated: true })
  })

  it('never ends mid-sentence — the cut lands on a block boundary', () => {
    const { excerpt } = phoneExcerpt(SIX, 3)
    expect(excerpt.endsWith('Three.')).toBe(true)
    expect(excerpt).not.toContain('Four')
  })

  it('leaves a body already at the limit completely alone', () => {
    const three = 'One.\n\nTwo.\n\nThree.'
    expect(phoneExcerpt(three, 3)).toEqual({ excerpt: three, total: 3, shown: 3, truncated: false })
  })

  it('leaves a shorter body alone, so nothing offers to expand what is whole', () => {
    expect(phoneExcerpt('Just this.', 3).truncated).toBe(false)
  })

  it('survives an empty or missing body', () => {
    for (const input of ['', null, undefined]) {
      expect(phoneExcerpt(input, 3)).toEqual({ excerpt: '', total: 0, shown: 0, truncated: false })
    }
  })

  it('carries link definitions past the cut, so the excerpt’s links still resolve', () => {
    // A definition lives at the foot of the article, so a three-paragraph cut always leaves it
    // behind — and a reference link without its definition renders as the literal `[a][f1]`, which
    // reads as a broken article rather than a shortened one.
    const md = ['Cites [the filing][f1].', 'Two.', 'Three.', 'Four.', '[f1]: https://example.com/x'].join('\n\n')
    const { excerpt, total, shown, truncated } = phoneExcerpt(md, 3)

    expect(excerpt).toContain('[f1]: https://example.com/x')
    expect(excerpt).toContain('Cites [the filing][f1].')
    expect(excerpt, 'the cut still holds for real paragraphs').not.toContain('Four.')
    // A definition is not a paragraph, so it is not counted as one.
    expect({ total, shown, truncated }).toEqual({ total: 4, shown: 3, truncated: true })
  })

  it('does not treat an ordinary bracketed line as a definition', () => {
    const md = ['[Reuters] said so.', 'Two.', 'Three.', 'Four.'].join('\n\n')
    expect(phoneExcerpt(md, 3).total).toBe(4)
    expect(phoneExcerpt(md, 3).excerpt).toContain('[Reuters] said so.')
  })

  it('ships a default that is a real number, not zero', () => {
    // A default of 0 would render an empty excerpt for every piece — the kind of failure that looks
    // like "the article did not load".
    expect(PHONE_EXCERPT_PARAGRAPHS).toBeGreaterThan(0)
    expect(phoneExcerpt(SIX).shown).toBe(PHONE_EXCERPT_PARAGRAPHS)
  })
})
