/**
 * ENG-120 (plan 2026-07-25-002, U10) — snippet segmentation.
 *
 * `ts_headline` does not escape the user-authored text it wraps, so the snippet must never reach the
 * browser as HTML. These pin the split that makes that safe.
 */
import { describe, it, expect } from 'vitest'
import { splitSnippet, stripSnippetMarks } from './chat-search'

describe('splitSnippet — safe highlight segmentation', () => {
  it('leaves an unmarked snippet as one non-matching segment', () => {
    expect(splitSnippet('plain text')).toEqual([{ text: 'plain text', match: false }])
  })

  it('handles multiple marks and a leading match', () => {
    expect(splitSnippet('<mark>a</mark> and <mark>b</mark>')).toEqual([
      { text: 'a', match: true },
      { text: ' and ', match: false },
      { text: 'b', match: true },
    ])
  })

  it('does not lose text when a sentinel is unbalanced', () => {
    // A user typing a literal "<mark>" is cosmetic, never a hole — but it must not swallow content.
    const out = splitSnippet('dangling <mark>open')
    expect(out.map((s) => s.text).join('')).toBe('dangling <mark>open')
  })

  it('never emits raw HTML — script tags stay inert text in a segment', () => {
    const out = splitSnippet('<script>alert(1)</script> <mark>hit</mark>')
    expect(out[0]).toEqual({ text: '<script>alert(1)</script> ', match: false })
    expect(out[1]).toEqual({ text: 'hit', match: true })
  })
})

describe('stripSnippetMarks', () => {
  it('removes the sentinels and keeps everything else verbatim', () => {
    expect(stripSnippetMarks('we ran the <mark>carousel</mark> <script>x</script>')).toBe(
      'we ran the carousel <script>x</script>',
    )
  })
})

describe('splitSnippet / stripSnippetMarks agree on the visible text', () => {
  // REGRESSION (ce-code-review, PR #446). `stripSnippetMarks` used to strip sentinels independently,
  // so on an OUT-OF-ORDER sentinel the two disagreed: strip removed every `</mark>` wherever it sat,
  // while the segmenter only consumes one that FOLLOWS a `<mark>`. The same row then showed different
  // text depending on which path the UI took. Strip is now derived from the segmentation.
  const cases = [
    ['plain text, no marks', 'nothing to highlight here'],
    ['a normal match', 'the <mark>quokka</mark> report'],
    ['an orphan close before any open', 'a</mark>b<mark>c</mark>'],
    ['a dangling open with no close', 'dangling <mark>open'],
    ['an empty match', '<mark></mark>'],
    ['nested opens', '<mark>a<mark>b</mark></mark>'],
    ['the empty string', ''],
  ] as const

  it.each(cases)('%s', (_label, raw) => {
    expect(stripSnippetMarks(raw)).toBe(splitSnippet(raw).map((s) => s.text).join(''))
  })

  it('preserves the surrounding text verbatim on a well-formed snippet', () => {
    // The property that matters for the UI: the highlight is the ONLY thing the segmentation removes.
    expect(stripSnippetMarks('the <mark>quokka</mark> report')).toBe('the quokka report')
    expect(splitSnippet('the <mark>quokka</mark> report')).toEqual([
      { text: 'the ', match: false },
      { text: 'quokka', match: true },
      { text: ' report', match: false },
    ])
  })

  it('an orphan close is kept as literal text, not silently swallowed', () => {
    // Dropping it would rewrite what the operator actually said. It is a spurious-looking string in
    // the snippet, which is the documented cosmetic trade-off — never a lost character.
    expect(splitSnippet('a</mark>b<mark>c</mark>')).toEqual([
      { text: 'a</mark>b', match: false },
      { text: 'c', match: true },
    ])
  })

  it('the empty snippet yields no segments, so the row falls back to the plain string', () => {
    expect(splitSnippet('')).toEqual([])
    expect(stripSnippetMarks('')).toBe('')
  })
})
