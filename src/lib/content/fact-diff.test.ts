import { describe, expect, it, vi } from 'vitest'
import { factDiff, normalizeNumberToken } from './fact-diff'

/**
 * U1 (ENG-227, R1–R7, R15, R16): the fact-diff helper.
 *
 * The equality cases ARE the specification, so they were written before the normalizer. The module
 * is pure — nothing here stubs anything.
 *
 * Every normalization assertion compares against an INDEPENDENT numeric literal (KTD6).
 * `expect(norm('3bn')).toEqual(norm('3,000,000,000'))` compares two outputs of the same function
 * and stays green whether or not either is right; `toBe(3_000_000_000)` cannot.
 *
 * One behavior per test, so the mutation probe can predict which test reddens for each mutation
 * rather than watching several go red at once and learning only that they touch the code.
 */

/** The two things a caller may gate on, isolated from the non-gating signals. */
function figures(before: string, after: string) {
  const report = factDiff(before, after)
  return { invented: report.inventedNumbers, dropped: report.droppedNumbers }
}

const magnitudeOf = (token: string) => normalizeNumberToken(token)?.magnitude
const unitOf = (token: string) => normalizeNumberToken(token)?.unit

describe('normalizeNumberToken — magnitude (R2, R3 / KTD6)', () => {
  it('folds separators, scale abbreviations, scale words, and word forms onto one magnitude', () => {
    expect(magnitudeOf('3bn')).toBe(3_000_000_000)
    expect(magnitudeOf('3 billion')).toBe(3_000_000_000)
    expect(magnitudeOf('3,000,000,000')).toBe(3_000_000_000)
    expect(magnitudeOf('three billion')).toBe(3_000_000_000)
  })

  it('resolves word-form cardinals through ninety-nine (R3)', () => {
    expect(magnitudeOf('three')).toBe(3)
    expect(magnitudeOf('twenty-five')).toBe(25)
    expect(magnitudeOf('twenty five')).toBe(25)
    expect(magnitudeOf('ninety-nine')).toBe(99)
  })

  it('resolves ordinal forms — word, suffixed, and quarter shorthand — to the same magnitude', () => {
    expect(magnitudeOf('third')).toBe(3)
    expect(magnitudeOf('3rd')).toBe(3)
    expect(magnitudeOf('Q3')).toBe(3)
    expect(magnitudeOf('twenty-fifth')).toBe(25)
  })

  it('keeps a magnitude difference a difference — the case the gate exists for', () => {
    expect(magnitudeOf('RM3.06bn')).toBe(3_060_000_000)
    expect(magnitudeOf('RM3.1bn')).toBe(3_100_000_000)
  })

  it('reports no figure for a string that carries none', () => {
    expect(normalizeNumberToken('takaful capacity')).toBeNull()
    expect(normalizeNumberToken('')).toBeNull()
  })

  it('does not fold non-English scale words — the declared R16 gap, asserted so it cannot drift silently', () => {
    // `3 juta` is three million in Malay. It normalizes to 3, so a rewrite to `3 million` reads as
    // an invented figure. Declared as a product limit; this test pins the CURRENT behavior so a
    // later change to it is a decision rather than an accident.
    expect(magnitudeOf('3 juta')).toBe(3)
    expect(magnitudeOf('3 million')).toBe(3_000_000)
  })
})

describe('normalizeNumberToken — unit (R2)', () => {
  it('folds currency symbol, code, and word spellings onto one unit key', () => {
    expect(unitOf('RM3.06bn')).toBe('MYR')
    expect(unitOf('MYR 3.06bn')).toBe('MYR')
    expect(unitOf('3.06 billion ringgit')).toBe('MYR')
  })

  it('keeps two different currencies apart', () => {
    expect(unitOf('$50')).toBe('USD')
    expect(unitOf('€50')).toBe('EUR')
  })

  it('normalizes percent away rather than into a unit — R2 names 50 / 50% / 50 per cent as one group', () => {
    expect(unitOf('50%')).toBe('')
    expect(unitOf('50 per cent')).toBe('')
    expect(unitOf('50')).toBe('')
  })
})

describe('factDiff — figures that must NOT be reported (R2, R3, R4)', () => {
  it('AE1: a percent respelling reports nothing in either direction', () => {
    expect(figures('50 per cent of respondents', '50% of respondents')).toEqual({ invented: [], dropped: [] })
  })

  it('AE2: a scale-word abbreviation reports nothing', () => {
    expect(figures('Assets reached RM3.06 billion', 'Assets reached RM3.06bn')).toEqual({ invented: [], dropped: [] })
  })

  it('AE13: a currency respelled from symbol to trailing word reports nothing', () => {
    expect(figures('Assets reached RM3.06 billion', 'Assets reached 3.06 billion ringgit')).toEqual({
      invented: [],
      dropped: [],
    })
  })

  it('AE14: third quarter and Q3 report nothing', () => {
    expect(figures('Profit rose in the third quarter', 'Profit rose in Q3')).toEqual({ invented: [], dropped: [] })
  })

  it('AE3: a spelled-out cardinal rendered as a digit reports nothing', () => {
    expect(figures('The piece cites three sources', 'The piece cites 3 sources')).toEqual({ invented: [], dropped: [] })
  })

  it('AE15: a spelled-out cardinal with a percent spelling reports nothing', () => {
    expect(figures('twenty-five per cent of the market', '25% of the market')).toEqual({ invented: [], dropped: [] })
  })

  it('AE5: a figure at a sentence end matches the same figure mid-sentence (R4)', () => {
    expect(figures('Capacity tightened sharply in 2025.', 'In 2025 capacity tightened sharply.')).toEqual({
      invented: [],
      dropped: [],
    })
  })

  it('AE6: a token appearing once in each text is never reported, wherever it sits — numbers and entities', () => {
    // PRU15 is MID-SENTENCE in the before text and SENTENCE-INITIAL in the after — the exact
    // position pair the prior art's lookbehind matcher reported as both invented and dropped.
    const report = factDiff(
      'Turnout held up at PRU15 despite the weather.',
      'PRU15 saw the weather hold. Turnout held up.',
    )
    expect(report.inventedNumbers).toEqual([])
    expect(report.droppedNumbers).toEqual([])
    expect(report.addedEntities).toEqual([])
    expect(report.droppedEntities).toEqual([])
  })
})

describe('factDiff — markdown structure is not a figure (R15 / KTD4)', () => {
  const PROSE = 'Takaful demand held up.\n\nRetakaful capacity tightened.\n\nRegulators moved on disclosure.'
  const LIST = '1. Takaful demand held up.\n2. Retakaful capacity tightened.\n3. Regulators moved on disclosure.'

  it('AE11: reformatting prose into a numbered list reports nothing', () => {
    expect(figures(PROSE, LIST)).toEqual({ invented: [], dropped: [] })
  })

  it('AE12: renumbering a list that began mid-sequence reports nothing', () => {
    const from3 = '3. Takaful demand held up.\n4. Retakaful capacity tightened.\n5. Regulators moved on disclosure.'
    expect(figures(from3, LIST)).toEqual({ invented: [], dropped: [] })
  })

  it('AE16: a paren-delimited list reports nothing', () => {
    const paren = '1) Takaful demand held up.\n2) Retakaful capacity tightened.\n3) Regulators moved on disclosure.'
    expect(figures(PROSE, paren)).toEqual({ invented: [], dropped: [] })
  })

  it('AE16: a two-level nested list reports nothing', () => {
    const nested =
      '1. Takaful demand held up.\n   1. Retakaful capacity tightened.\n   2. Regulators moved on disclosure.\n2. Pricing followed.'
    const flat = 'Takaful demand held up. Retakaful capacity tightened. Regulators moved on disclosure. Pricing followed.'
    expect(figures(flat, nested)).toEqual({ invented: [], dropped: [] })
  })

  it('AE17: a figure that merely BEGINS a line is still a figure — the fail-open control', () => {
    // Standalone, this is a valid CommonMark ordered list starting at 2025 — the parser says so.
    // Exclusion is decided by list membership WITH corroboration, so the figure survives.
    const report = factDiff('Takaful had a strong run.', '2025. A record year for takaful.')
    expect(report.inventedNumbers).toEqual(['2025'])
  })

  it('AE17 extended: a MULTI-item list of year markers is still figures, not structure', () => {
    // The item count alone corroborated this as a list and stripped both years — a silent miss of
    // exactly what the gate exists to catch. `marked` reports the list's `start`, so a first marker
    // too large to be an ordinal falls to the same fail-open branch as an uncorroborated list.
    const report = factDiff('Takaful had a strong run.', '2025. A record year.\n2026. Growth continued.')
    expect(report.inventedNumbers).toEqual(['2025', '2026'])
  })

  it('and a genuine list numbered above the ordinal bound reports its markers — the declared cost', () => {
    // The other side of the same tie-break, stated so it cannot drift silently.
    const high = '100. Takaful demand held up.\n101. Retakaful capacity tightened.'
    const renumbered = '200. Takaful demand held up.\n201. Retakaful capacity tightened.'
    expect(figures(high, renumbered).invented).toEqual(['200', '201'])
  })

  it('a link URL is not prose, but the label a reader sees is', () => {
    // The URL run stops at the closing quote. Consuming to whitespace swallowed the anchor's own
    // visible text, so an invented year wearing a link passed clean.
    const report = factDiff('See the source.', 'See <a href="https://example.com/source">2025</a>.')
    expect(report.inventedNumbers).toEqual(['2025'])
  })

  it('a heading marker is not a figure, and a figure inside a heading still is', () => {
    const report = factDiff('## Review\n\nCapacity tightened.', '## 2025 review\n\nCapacity tightened.')
    expect(report.inventedNumbers).toEqual(['2025'])
  })

  it('a real figure adjacent to a period that is not a list marker still extracts whole', () => {
    expect(figures('Revenue was 1.5bn.', 'Revenue was 1.5bn.')).toEqual({ invented: [], dropped: [] })
    expect(factDiff('Revenue held.', 'Revenue was 1.5bn.').inventedNumbers).toEqual(['1.5bn'])
  })

  it('a URL is a locator, not a figure — its digits are never reported', () => {
    const report = factDiff('See the filing.', 'See the filing at https://example.com/2031/q4-results.')
    expect(report.inventedNumbers).toEqual([])
  })
})

describe('factDiff — figures that MUST be reported (R5, R8)', () => {
  it('AE4: a changed magnitude is reported in both directions, not silently equal', () => {
    const report = factDiff('Assets reached RM3.06bn', 'Assets reached RM3.1bn')
    expect(report.inventedNumbers).toEqual(['RM3.1bn'])
    expect(report.droppedNumbers).toEqual(['RM3.06bn'])
  })

  it('a figure the after text drops is reported as dropped and NOT as invented', () => {
    const report = factDiff('Assets reached RM3.06bn across 40 funds', 'Assets reached RM3.06bn')
    expect(report.droppedNumbers).toEqual(['40'])
    expect(report.inventedNumbers).toEqual([])
  })

  it('every invented figure is listed, so a refusal can name all of them (R9)', () => {
    const report = factDiff(
      'Takaful capacity tightened over the year.',
      'Takaful capacity tightened 12% over the year, across 40 funds, to RM3.06bn.',
    )
    expect(report.inventedNumbers).toEqual(['12%', '40', 'RM3.06bn'])
  })

  it('a currency swap at the same magnitude is a different unit, so it is reported', () => {
    const report = factDiff('Assets reached $50 million', 'Assets reached €50 million')
    expect(report.inventedNumbers).toEqual(['€50 million'])
    expect(report.droppedNumbers).toEqual(['$50 million'])
  })
})

describe('factDiff — entity drift (R6)', () => {
  it('reports an added and a dropped entity on their own lists', () => {
    const report = factDiff(
      'Bank Negara reviewed the filing with Reuters present.',
      'Bank Negara reviewed the filing with Bloomberg present.',
    )
    expect(report.addedEntities).toEqual(['Bloomberg'])
    expect(report.droppedEntities).toEqual(['Reuters'])
  })

  it('does not report a name merely for moving to the front of a sentence', () => {
    const report = factDiff('The filing named Reuters.', 'Reuters was named in the filing.')
    expect(report.addedEntities).toEqual([])
    expect(report.droppedEntities).toEqual([])
  })
})

describe('factDiff — length (R7)', () => {
  it('reports both word counts and a negative delta for a shortened rewrite', () => {
    const report = factDiff('one two three four five six seven eight nine ten', 'one two three four five')
    expect(report.wordsBefore).toBe(10)
    expect(report.wordsAfter).toBe(5)
    expect(report.wordDeltaPct).toBe(-50)
  })

  it('reports a positive delta for a lengthened rewrite', () => {
    const report = factDiff('alpha beta', 'alpha beta gamma')
    expect(report.wordDeltaPct).toBe(50)
  })

  it('an empty before text yields a DEFINED delta, never Infinity or NaN', () => {
    const report = factDiff('', 'alpha beta gamma')
    expect(report.wordsBefore).toBe(0)
    expect(report.wordsAfter).toBe(3)
    expect(Number.isFinite(report.wordDeltaPct)).toBe(true)
    expect(report.wordDeltaPct).toBe(0)
  })
})

describe('factDiff — degenerate inputs return a report rather than throwing (R1 / KTD1)', () => {
  it('an empty after text reports the before figures as dropped and nothing as invented', () => {
    const report = factDiff('Assets reached RM3.06bn', '')
    expect(report.inventedNumbers).toEqual([])
    expect(report.droppedNumbers).toEqual(['RM3.06bn'])
    expect(report.wordsAfter).toBe(0)
  })

  it('identical before and after report nothing at all', () => {
    const text = '## Q3\n\nAssets reached RM3.06bn across 40 funds, up 12%.\n\n1. One\n2. Two'
    expect(factDiff(text, text)).toEqual({
      inventedNumbers: [],
      droppedNumbers: [],
      addedEntities: [],
      droppedEntities: [],
      wordsBefore: factDiff(text, text).wordsBefore,
      wordsAfter: factDiff(text, text).wordsAfter,
      wordDeltaPct: 0,
    })
  })

  it('two empty texts return an empty report', () => {
    expect(factDiff('', '')).toEqual({
      inventedNumbers: [],
      droppedNumbers: [],
      addedEntities: [],
      droppedEntities: [],
      wordsBefore: 0,
      wordsAfter: 0,
      wordDeltaPct: 0,
    })
  })

  it('a digit run too long to be a finite number is skipped rather than reported as NaN', () => {
    const report = factDiff('Revenue held.', `Revenue was ${'9'.repeat(400)}.`)
    expect(report.inventedNumbers).toEqual([])
  })

  it('a lexer failure degrades to the RAW text, not to an empty report', async () => {
    // Reporting nothing is the fail-open answer, so the fallback must still extract. The caller's
    // own catch is what turns an outright throw into a visible "the check did not run" warning.
    vi.resetModules()
    vi.doMock('marked', () => ({
      marked: {
        lexer: () => {
          throw new Error('lexer blew up')
        },
      },
    }))
    try {
      const { factDiff: degraded } = await import('./fact-diff')
      expect(degraded('Revenue held.', 'Revenue was 1.5bn.').inventedNumbers).toEqual(['1.5bn'])
    } finally {
      vi.doUnmock('marked')
      vi.resetModules()
    }
  })

  it('a GFM table is read as prose — figures in cells are compared, not the pipes', () => {
    const before = '| Year | Revenue |\n| --- | --- |\n| 2024 | RM3.06bn |'
    const after = '| Year | Revenue |\n| --- | --- |\n| 2024 | RM3.1bn |'
    const report = factDiff(before, after)
    expect(report.inventedNumbers).toEqual(['RM3.1bn'])
    expect(report.droppedNumbers).toEqual(['RM3.06bn'])
  })
})

describe('the sign is part of the figure', () => {
  it('a loss rewritten as a gain is a changed figure, not an unchanged one', () => {
    // Without the sign both sides folded to 5 and the report came back completely empty — not
    // invented, not even dropped. About the largest single-word fact change a financial passage
    // can carry, and the gate said nothing had happened.
    expect(figures('The change was -5%.', 'The change was 5%.')).toEqual({
      invented: ['5%'],
      dropped: ['-5%'],
    })
  })

  it('the same for a signed currency amount', () => {
    expect(figures('A loss of -RM3.1bn.', 'A gain of RM3.1bn.')).toEqual({
      invented: ['RM3.1bn'],
      dropped: ['-RM3.1bn'],
    })
  })

  it('normalizes the sign into the magnitude', () => {
    expect(magnitudeOf('-5')).toBe(-5)
    expect(magnitudeOf('-3bn')).toBe(-3_000_000_000)
  })

  it('a hyphen that is not a sign stays not a sign', () => {
    // A year range, a compound, and a numeric range each keep parsing as unsigned figures — the
    // lookbehind already rules the hyphen out, and no space is allowed between sign and digits.
    expect(figures('Covering 2024-2025.', 'Covering 2024-2025.')).toEqual({ invented: [], dropped: [] })
    expect(figures('Since mid-2025.', 'Since mid-2025.')).toEqual({ invented: [], dropped: [] })
    expect(magnitudeOf('mid-2025')).toBe(2025)
  })

  it('a U+2212 minus is a sign too — a flip through it is caught (ENG-250/KTD16)', () => {
    // The sign group was `[-+]` only, so `−5%` parsed at magnitude +5: the flip below compared
    // EQUAL (a missed loss→gain), and the pure re-rendering after it reported a phantom pair.
    // Mutation that kills this test: revert `[-+−]` to `[-+]`.
    expect(figures('The change was −5%.', 'The change was 5%.')).toEqual({
      invented: ['5%'],
      dropped: ['−5%'],
    })
    expect(magnitudeOf('−5')).toBe(-5)
  })

  it('the two minus spellings fold to ONE magnitude, so a re-rendering is not a change', () => {
    expect(figures('The change was −5%.', 'The change was -5%.')).toEqual({ invented: [], dropped: [] })
  })

  it('a U+2212 that is a range separator stays not a sign', () => {
    // Same rule as the hyphen: alphanumeric before the minus means range, and the lookbehind
    // refuses it, so both ends parse unsigned.
    expect(figures('Covering 2024−2026.', 'Covering 2024−2026.')).toEqual({ invented: [], dropped: [] })
    expect(magnitudeOf('2024−2026')).toBe(2024)
  })

  it('a LETTER-GLUED figure is a figure — FY2026 → FY2031 is a changed year (#542 review F1)', () => {
    // The whole-match lookbehind read every glued digit run as "part of a name" and this compared
    // EQUAL. The boundary now sits on the sign (ranges) and the currency code (word tails) only.
    // Mutation that kills this: restore `(?<![A-Za-z0-9])` in front of the whole DIGIT_NUMBER_RE.
    const report = factDiff('Guidance covers FY2026 spending.', 'Guidance covers FY2031 spending.')
    expect(report.inventedNumbers).toEqual(['2031'])
    expect(report.droppedNumbers).toEqual(['2026'])
    expect(magnitudeOf('FY2026')).toBe(2026)
  })

  it('…which reverses the old PRU15 reading, deliberately: the glued digits ARE extracted now', () => {
    // The cost of F1, pinned as a decision: a product-name digit run re-enters the figure space.
    // It errs toward a REPORTED false positive (dropped/invented), and the entity arm still tracks
    // the name itself — the silent FY-blindness was the dangerous direction.
    expect(magnitudeOf('PRU15')).toBe(15)
  })

  it('a currency code cannot be a word tail — "covers 3" is not "Rs 3" (#542 F1 follow-through)', () => {
    // With the whole-match boundary gone, case-insensitive `Rs` matched the tail of "covers" and
    // an ordinary verb next to a numeral parsed as an INR amount. The currency group carries its
    // own letter boundary. Mutation that kills this: delete `(?<![A-Za-z])` before the currency.
    expect(figures('The report covers 3.', 'The report covers 3.')).toEqual({ invented: [], dropped: [] })
    expect(unitOf('covers 3')).toBe('')
  })
})

/**
 * The DECLARED limits, pinned. Each is a product decision, not a defect — and each is pinned here
 * precisely so a later change to it is a decision rather than an accident. The false-negative half
 * matters most: nothing else in this suite would notice if these silently started or stopped
 * reporting.
 */
describe('declared limits', () => {
  it('FP: an idiomatic cardinal reads as an invented figure', () => {
    expect(figures('It is the largest fund.', 'It is one of the largest funds.').invented).toEqual(['one'])
  })

  it('FP: a space-less script counts as one word, so the length delta understates it', () => {
    const report = factDiff('short', '這是一個沒有空格的句子')
    expect(report.wordsAfter).toBe(1)
  })

  it('FN: semantic kind is not in the key — Q3, third and 3 are one figure', () => {
    expect(figures('The report covers Q3.', 'The report covers 3.')).toEqual({ invented: [], dropped: [] })
    expect(magnitudeOf('Q3')).toBe(magnitudeOf('third'))
  })

  it('FN: non-Latin numerals are invisible to extraction', () => {
    expect(normalizeNumberToken('٢٠٢٥')).toBeNull()
  })

  it('FN: word forms above ninety-nine parse as two figures, not one', () => {
    expect(figures('Revenue hit 250 million.', 'Revenue hit two hundred fifty million.').invented).toEqual([
      'two hundred',
      'fifty million',
    ])
  })

  it('FN: an unrepresentable digit run is skipped, so an absurd figure is invisible', () => {
    // Pinned as the declared cost of not refusing on nonsense input. The adjacent test in the
    // degenerate-input block asserts the same behaviour from the NaN side.
    const huge = '9'.repeat(400)
    expect(factDiff('Revenue held.', `Revenue was ${huge}.`).inventedNumbers).toEqual([])
  })
})
