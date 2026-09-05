import { describe, it, expect } from 'vitest'
import { linkifyCitations, parseCitationFootnote } from './citation-links'
import { formatSourceFootnote } from './sources'

/**
 * The writer emits `⁽¹⁾` as plain text and the server appends a plain-text `Sources:` list, so a
 * published piece carried no link between a claim and the outlet backing it. `linkifyCitations` is
 * the render-time transform that connects the two — WITHOUT touching the canonical markdown, which
 * the publish route dedupes by exact string and the claim check hashes.
 */

const FOOTNOTE = formatSourceFootnote([
  { url: 'https://reuters.com/a', source_name: 'Reuters' },
  { url: 'https://ft.com/b', source_name: 'Financial Times' },
])

describe('parseCitationFootnote', () => {
  it('splits the body from the appended footnote and reads every numbered line', () => {
    const parsed = parseCitationFootnote(`Revenue rose.⁽¹⁾${FOOTNOTE}`)
    expect(parsed?.body).toBe('Revenue rose.⁽¹⁾\n\n')
    expect(parsed?.entries).toEqual([
      { number: 1, label: 'Reuters', url: 'https://reuters.com/a' },
      { number: 2, label: 'Financial Times', url: 'https://ft.com/b' },
    ])
  })

  it('returns null when there is no sources block to link to', () => {
    expect(parseCitationFootnote('Revenue rose.⁽¹⁾')).toBeNull()
  })
})

describe('linkifyCitations', () => {
  it('links each in-text marker to the source it cites', () => {
    const out = linkifyCitations(`Revenue rose.⁽¹⁾ Costs fell.⁽²⁾${FOOTNOTE}`)
    expect(out).toContain('[⁽¹⁾](https://reuters.com/a)')
    expect(out).toContain('[⁽²⁾](https://ft.com/b)')
  })

  it('makes each footnote line one link while keeping its visible text', () => {
    const out = linkifyCitations(`Revenue rose.⁽¹⁾${FOOTNOTE}`)
    expect(out).toContain('1. [Reuters — https://reuters.com/a](https://reuters.com/a)')
    // The structural marker the publish gates match on must survive the rewrite.
    expect(out).toContain('---\nSources:')
  })

  it('supports the bracketed marker form', () => {
    expect(linkifyCitations(`Revenue rose.[2]${FOOTNOTE}`)).toContain('[[2]](https://ft.com/b)')
  })

  it('leaves a marker with no matching source alone rather than guessing one', () => {
    const out = linkifyCitations(`Revenue rose.⁽⁹⁾${FOOTNOTE}`)
    expect(out).toContain('Revenue rose.⁽⁹⁾')
    expect(out).not.toContain('⁽⁹⁾](')
  })

  it('does not mistake a unit exponent for a citation', () => {
    const out = linkifyCitations(`The site covers 400m² of land.${FOOTNOTE}`)
    expect(out).toContain('400m² of land')
  })

  it('is idempotent — a second pass does not nest the link', () => {
    const once = linkifyCitations(`Revenue rose.⁽¹⁾${FOOTNOTE}`)
    expect(linkifyCitations(once)).toBe(once)
  })

  it('returns markdown with no sources block untouched', () => {
    const plain = 'Just a chat reply with a (1) numbered aside.'
    expect(linkifyCitations(plain)).toBe(plain)
  })
})
