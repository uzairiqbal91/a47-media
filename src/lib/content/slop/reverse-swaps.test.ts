/**
 * ENG-447 U9 — recovering the writer's text from the swapped one.
 *
 * The strongest test in this file is the ROUND TRIP against the real filter: run `filterText` on a
 * piece, then reverse its own record and assert the result is byte-identical to the input. A
 * hand-built record can encode my understanding of the offset base; only the real one encodes the
 * filter's.
 */

import { describe, expect, it } from 'vitest'

import { LIVE_SLOP_CONFIG } from './config'
import { filterText } from './filter'
import { emptyRecord, type SlopChangeRecord } from './record'
import { reverseDeterministicSwaps } from './reverse-swaps'

const recordOf = (over: Partial<SlopChangeRecord>): Pick<SlopChangeRecord, 'edits' | 'rewrites'> => ({
  ...emptyRecord({ filteredAt: 'x', configName: 'live', surface: 'written' }),
  ...over,
})

const noRewrite = (async () => {
  throw new Error('the rewriter must not run: these are deterministic-stage cases')
}) as never

describe('reverseDeterministicSwaps — round trip against the real filter', () => {
  it.each([
    ['a lone appositive dash', 'The regulator moved first — a rare step.'],
    ['a banned word', 'The team utilized a robust framework to deliver on time.'],
    ['an emoji and its trailing space', '🚀 Big news: the fund closed its second round today.'],
    ['a numeric range', 'Revenue rose over 2019—2021 across the group.'],
    ['a settleable Title Case heading', '## Why This Transmission Channel Matters\n\nRates move, and this transmission channel matters because it works.'],
    [
      'several tells at once',
      [
        '## Why This Transmission Channel Matters',
        '',
        '🚀 The team utilized a tool. The regulator moved first — a rare step.',
        '',
        'Revenue rose over 2019—2021, and this transmission channel matters because it works.',
      ].join('\n'),
    ],
  ])('recovers the writer’s text exactly: %s', async (_name, text) => {
    const filtered = await filterText({
      text,
      surface: 'written',
      config: LIVE_SLOP_CONFIG,
      language: 'en',
      stages: 'deterministic',
      disclaimerTexts: [],
      outletNames: [],
      rewrite: noRewrite,
    })
    // Non-vacuity: if the filter changed nothing, the round trip proves nothing.
    expect(filtered.changed, 'fixture must actually be edited').toBe(true)

    const back = reverseDeterministicSwaps(filtered.text, filtered.record)
    expect(back.ok).toBe(true)
    if (!back.ok) return
    expect(back.text).toBe(text)
    expect(back.undone).toBe(filtered.record.edits.length)
  })

  it('a piece the filter did not touch round-trips as itself, with nothing undone', async () => {
    const text = 'The central bank raised its policy rate by 25 basis points on Tuesday.'
    const filtered = await filterText({
      text,
      surface: 'written',
      config: LIVE_SLOP_CONFIG,
      language: 'en',
      stages: 'deterministic',
      disclaimerTexts: [],
      outletNames: [],
      rewrite: noRewrite,
    })
    const back = reverseDeterministicSwaps(filtered.text, filtered.record)
    expect(back).toEqual({ ok: true, text, undone: 0 })
  })
})

describe('reverseDeterministicSwaps — what it refuses', () => {
  it('refuses a record carrying structural rewrites rather than guessing the offset base', () => {
    // A deterministic edit's offsets index the ORIGINAL; a structural edit's index the
    // post-deterministic string. Inverting a mixed list needs two drift calculations over one
    // array, and getting it wrong corrupts the PRE arm SILENTLY — the judge still answers, about a
    // body that never existed. At the article seam this case cannot arise (U6 runs the
    // deterministic stage only there), so a record that has it came from another path.
    const result = reverseDeterministicSwaps('anything', recordOf({
      edits: [{ patternId: 'em-dash', start: 0, end: 3, before: ' — ', after: ', ' }],
      rewrites: { attempted: 1, applied: 1, refused: 0, failed: 0, cappedOut: 0 },
    }))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toContain('structural rewrite')
  })

  it('refuses when the text does not carry the replacement the record claims', () => {
    // The record and the body have to be from the same pass. A stale record against a re-generated
    // body would otherwise produce a plausible-looking string nobody ever wrote.
    const result = reverseDeterministicSwaps('The budget passed, a signal.', recordOf({
      edits: [{ patternId: 'em-dash', start: 17, end: 20, before: ' — ', after: ' ~~ ' }],
    }))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toContain('disagree')
  })

  it('refuses overlapping edits rather than producing a half-undone body', () => {
    const result = reverseDeterministicSwaps('abcdef', recordOf({
      edits: [
        { patternId: 'em-dash', start: 0, end: 3, before: 'XYZ', after: 'abc' },
        { patternId: 'curly-quotes', start: 2, end: 5, before: 'PQR', after: 'cde' },
      ],
    }))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toContain('overlapping')
  })

  it('a partial failure returns the ORIGINAL swapped text untouched, never a half-undone one', () => {
    // Two edits, the second of which does not match. The first must not be left applied: a body
    // that is half the writer's and half the filter's is the one string it would be worst to judge.
    const swapped = 'one, two, three'
    const result = reverseDeterministicSwaps(swapped, recordOf({
      edits: [
        { patternId: 'em-dash', start: 3, end: 6, before: ' — ', after: ', ' },
        { patternId: 'em-dash', start: 20, end: 23, before: ' — ', after: 'NOPE' },
      ],
    }))
    expect(result.ok).toBe(false)
    // The caller gets no text at all, so there is nothing to accidentally use.
    expect('text' in result).toBe(false)
  })
})

describe('the arithmetic itself', () => {
  it('accounts for drift: a later edit’s position moves by every earlier length change', () => {
    // Two edits that both SHRINK the text. The second one's position in the swapped string is 2
    // characters earlier than its original offset, and an undo that ignored drift would slice the
    // wrong span while still finding plausible characters there.
    const original = 'aa — bb — cc'
    const swapped = 'aa, bb, cc'
    const result = reverseDeterministicSwaps(swapped, recordOf({
      edits: [
        { patternId: 'em-dash', start: 2, end: 5, before: ' — ', after: ', ' },
        { patternId: 'em-dash', start: 7, end: 10, before: ' — ', after: ', ' },
      ],
    }))
    expect(result).toEqual({ ok: true, text: original, undone: 2 })
  })

  it('handles an edit that LENGTHENS the text', () => {
    const result = reverseDeterministicSwaps('the many options here', recordOf({
      edits: [{ patternId: 'banned-vocabulary', start: 4, end: 15, before: 'a myriad of', after: 'many' }],
    }))
    expect(result).toEqual({ ok: true, text: 'the a myriad of options here', undone: 1 })
  })
})
