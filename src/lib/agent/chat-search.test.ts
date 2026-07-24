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
