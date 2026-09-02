import { describe, expect, it } from 'vitest'

import {
  changedLines,
  describeChangeScope,
  scopeFindingsToChange,
} from '../lens-review-scope'

/**
 * ENG-477 — a review of an edit reports on the edit.
 *
 * From the fourth Torchlight AI run: a single added full stop produced findings about untouched
 * sections. The assertions that matter are the two directions of the filter — a stale finding is
 * dropped, and a cross-section conflict the edit CREATED is kept — plus the fail-open cases, which
 * are the ones where getting it wrong would hide a real problem instead of showing a stale one.
 */

function finding(quotes: Array<{ source: string; quote: string }>) {
  return {
    evidence: quotes.map((q) => ({ source: q.source, quote: q.quote })),
  } as never as Parameters<typeof scopeFindingsToChange>[0][number]
}

describe('changedLines', () => {
  it('returns the lines that are new in the current version', () => {
    const previous = 'Torchlight writes plainly.\nIt avoids hype.'
    const current = 'Torchlight writes plainly.\nIt avoids hype!'

    expect(changedLines(previous, current)).toEqual(['It avoids hype!'])
  })

  it('is empty when nothing was added', () => {
    const doc = 'Torchlight writes plainly.\nIt avoids hype.'

    expect(changedLines(doc, doc)).toEqual([])
  })

  it('ignores a re-wrap — same words, different whitespace', () => {
    const previous = 'Torchlight   writes plainly.'
    const current = 'Torchlight writes plainly.'

    expect(changedLines(previous, current)).toEqual([])
  })

  it('does not treat a moved line as changed', () => {
    // A positional diff would report both lines as changed and pull back the whole document's worth
    // of stale findings — which is the failure this module exists to prevent.
    const previous = 'A.\nB.'
    const current = 'B.\nA.'

    expect(changedLines(previous, current)).toEqual([])
  })

  it('ignores headings — a heading is a label, not a claim', () => {
    const previous = '# Tone\nPlain.'
    const current = '# Tone & Style\nPlain.'

    expect(changedLines(previous, current)).toEqual([])
  })
})

describe('scopeFindingsToChange', () => {
  const changed = ['It avoids hype!']

  it('drops a finding about text the operator did not touch', () => {
    const stale = finding([{ source: 'master_lens', quote: 'Torchlight writes plainly.' }])

    expect(scopeFindingsToChange([stale], changed)).toEqual([])
  })

  it('keeps a finding about the changed line', () => {
    const relevant = finding([{ source: 'master_lens', quote: 'It avoids hype!' }])

    expect(scopeFindingsToChange([relevant], changed)).toEqual([relevant])
  })

  it('keeps a cross-section conflict the edit CREATED', () => {
    // The whole reason the filter looks at every quote rather than the first: an edit to one
    // section contradicting another produces a finding that quotes both, and the untouched half is
    // often quoted first.
    const conflict = finding([
      { source: 'master_lens', quote: 'Torchlight writes plainly.' },
      { source: 'master_lens', quote: 'It avoids hype!' },
    ])

    expect(scopeFindingsToChange([conflict], changed)).toEqual([conflict])
  })

  it('drops a finding evidenced only from the client’s own sources', () => {
    // The operator did not edit their samples or their interview, so a finding resting only on
    // those is by construction about something this edit did not touch.
    const elsewhere = finding([{ source: 'sample_lens', quote: 'It avoids hype!' }])

    expect(scopeFindingsToChange([elsewhere], changed)).toEqual([])
  })

  it('keeps EVERYTHING when there is nothing to scope to', () => {
    // Fail open. No previous version, or an edit that only deleted text, must not silently suppress
    // every finding — reporting a stale one costs a moment; hiding a real one reaches the writer.
    const stale = finding([{ source: 'master_lens', quote: 'Torchlight writes plainly.' }])

    expect(scopeFindingsToChange([stale], [])).toEqual([stale])
  })
})

describe('describeChangeScope', () => {
  it('is null when there is nothing to say', () => {
    expect(describeChangeScope([])).toBeNull()
  })

  it('names the changed lines and asks for findings about them only', () => {
    const scope = describeChangeScope(['It avoids hype!'])

    expect(scope).toContain('It avoids hype!')
    expect(scope).toMatch(/only findings that bear on those lines/i)
  })
})
