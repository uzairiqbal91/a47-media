import { describe, expect, it } from 'vitest'

import { alignNamesToTitle, oneEditApart } from '@/lib/ingest/title-name-spelling'

const TITLE = 'Private Jets, Managing Wealth & Finding Purpose | Kenn Ricci, Flexjet'

describe('ENG-1937 — a name the poster typed in the title is the spelling', () => {
  it('a transcript name one letter away takes the title\'s spelling (staging e82aa0d1: "Ken Ricci")', () => {
    expect(alignNamesToTitle('**Ken Ricci:** Well, you were talking about it. Ken Ricci says so.', TITLE))
      .toBe('**Kenn Ricci:** Well, you were talking about it. Kenn Ricci says so.')
    expect(alignNamesToTitle('Kenn Rici founded Flight Options.', TITLE)).toBe('Kenn Ricci founded Flight Options.')
  })

  it('never changes a different name, a name already right, short names, or text with no title', () => {
    expect(alignNamesToTitle('David Senra asked Kenn Ricci.', TITLE)).toBe('David Senra asked Kenn Ricci.')
    expect(alignNamesToTitle('Karen Ricci and Ben Ricci.', TITLE)).toBe('Karen Ricci and Ben Ricci.')
    expect(alignNamesToTitle('Al Gore met Bo Gore.', 'Talk with Ed Gore')).toBe('Al Gore met Bo Gore.')
    expect(alignNamesToTitle('Ken Ricci', null)).toBe('Ken Ricci')
  })

  it('one edit apart', () => {
    expect(oneEditApart('Ken', 'Kenn')).toBe(true)
    expect(oneEditApart('Rici', 'Ricci')).toBe(true)
    expect(oneEditApart('Kevin', 'Kenn')).toBe(false)
    expect(oneEditApart('Kenn', 'Kenn')).toBe(false)
  })
})
