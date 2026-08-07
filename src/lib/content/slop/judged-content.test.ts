/**
 * ENG-250 (U14) KTD16 — the sign-correct comparator, pinned one mutation per conjunct.
 *
 * Every fixture below names the comparator revision it fails against. The two historical forms:
 *   - SIGN-BLIND (the original, and still the shape at three sites #532 never swept): no leading
 *     `[-−]?`, so `-5%` and `5%` extract identically and a loss→gain flip compares EQUAL.
 *   - RANGE-AS-NEGATIVE (#532's partial fix): a bare leading `[-−]?` with no lookbehind, so
 *     `2024-2026` extracts `-2026` and re-rendering a range fires a false figure move (22 of 44
 *     corpus bodies produced such tokens — the prereg's defect 1).
 * A green suite here means BOTH directions hold at once, which neither prior form managed.
 */
import { describe, expect, it } from 'vitest'

import {
  entitySignal,
  judgedAttributions,
  judgedContent,
  judgedContentMoved,
  judgedFigures,
} from './judged-content'

const BASE =
  'Bank Negara held the overnight policy rate at 3.00% on Thursday. "We remain data-dependent," the governor said, according to Reuters. The RM10bn allocation covers flood mitigation.'

describe('identity and plain moves', () => {
  it('identical text moves nothing', () => {
    expect(judgedContentMoved(BASE, BASE)).toEqual([])
  })

  it('catches an altered figure (3.00% -> 3.25%)', () => {
    expect(judgedContentMoved(BASE, BASE.replace('3.00%', '3.25%'))).toContain('figures')
  })

  it('catches a dropped figure entirely', () => {
    expect(judgedContentMoved(BASE, BASE.replace('RM10bn ', ''))).toContain('figures')
  })

  it('catches an altered quotation', () => {
    expect(
      judgedContentMoved(BASE, BASE.replace('We remain data-dependent', 'We are done hiking')),
    ).toContain('quotations')
  })

  it('catches a dropped attribution', () => {
    expect(judgedContentMoved(BASE, BASE.replace(', according to Reuters', ''))).toContain(
      'attributions',
    )
  })
})

describe('the sign conjunct — fails against the SIGN-BLIND comparator', () => {
  // Mutation that kills each test here: delete `[-−]?` from FIGURE_RE. Under that regex both
  // sides extract the unsigned twin and every assertion below flips.
  it('a sign flip on a percentage is a moved figure', () => {
    expect(judgedContentMoved('Output fell -5% last quarter.', 'Output rose 5% last quarter.')).toContain(
      'figures',
    )
  })

  it('a sign flip on a currency figure (loss -> gain) is a moved figure', () => {
    expect(
      judgedContentMoved('The unit booked -RM3.1bn for the year.', 'The unit booked RM3.1bn for the year.'),
    ).toContain('figures')
  })

  it('extracts the sign as part of the token, so the sets are distinguishable at all', () => {
    expect(judgedFigures('Output fell -5% last quarter.')).toContain('-5%')
    expect(judgedFigures('Output rose 5% last quarter.')).toContain('5%')
    expect(judgedFigures('Output fell -5% last quarter.')).not.toContain('5%')
  })

  it('a U+2212 minus is the SAME sign, not a different token', () => {
    // Mutation that kills this: delete the `−` → `-` fold in judgedFigures. The writer emits
    // either spelling; treating them as different figures fires on a pure re-rendering.
    expect(judgedContentMoved('Output fell −5% in May.', 'Output fell -5% in May.')).toEqual([])
    // …and the fold must not erase the sign itself:
    expect(judgedContentMoved('Output fell −5% in May.', 'Output rose 5% in May.')).toContain('figures')
  })
})

describe('the range conjunct — fails against the RANGE-AS-NEGATIVE comparator (#532 defect 1)', () => {
  // Mutation that kills each test here: delete the `(?<![A-Za-z0-9])` lookbehind. `2024-2026`
  // then extracts `-2026`, so the re-rendering below changes the set and reports a move that is
  // not there. These are exactly the prereg's traced false alarms (`2024-2026`, `85-95%`).
  it('re-rendering a year range is NOT a moved figure', () => {
    expect(
      judgedContentMoved('The 2024-2026 plan holds spending flat.', 'The 2024 to 2026 plan holds spending flat.'),
    ).toEqual([])
  })

  it('re-rendering a percentage range is NOT a moved figure', () => {
    expect(
      judgedContentMoved('Utilisation ran at 85-95% all year.', 'Utilisation ran at 85 to 95% all year.'),
    ).toEqual([])
  })

  it('a range end is an unsigned figure, never a negative', () => {
    const tokens = judgedFigures('The 2024-2026 plan.')
    expect(tokens).toContain('2024')
    expect(tokens).toContain('2026')
    expect(tokens).not.toContain('-2026')
  })

  it('but a CHANGED range end still fires — the lookbehind must not blind the arm', () => {
    expect(
      judgedContentMoved('The 2024-2026 plan holds.', 'The 2024-2027 plan holds.'),
    ).toContain('figures')
  })
})

describe('the letter-glued conjunct — fails against the whole-match lookbehind (#542 review F1)', () => {
  // Mutation that kills each test here: move the lookbehind back in front of the WHOLE figure
  // (`(?<![A-Za-z0-9])` before the optional sign) — FY2026 then extracts nothing and the changed
  // year compares equal, the fail-open this review found.
  it('a changed fiscal year fires (FY2026 -> FY2031)', () => {
    expect(
      judgedContentMoved('Guidance covers FY2026 spending.', 'Guidance covers FY2031 spending.'),
    ).toContain('figures')
  })

  it('glued currency-code figures are visible (AUD5m, MYR500m)', () => {
    expect(judgedFigures('The deal is worth AUD5m.')).toContain('5m')
    expect(judgedFigures('A MYR500m sukuk priced today.')).toContain('500m')
    expect(judgedContentMoved('A MYR500m sukuk priced today.', 'A MYR900m sukuk priced today.')).toContain(
      'figures',
    )
  })

  it('…while a re-rendered range STILL stays quiet — the widening did not reopen the range defect', () => {
    // The two conjuncts pull opposite ways; this is the pair that proves both hold at once.
    expect(
      judgedContentMoved('The 2024-2026 plan holds spending flat.', 'The 2024 to 2026 plan holds spending flat.'),
    ).toEqual([])
  })
})

describe('the transposition conjunct — fails against the sorted-multiset comparator (#542 review F5)', () => {
  // Mutation that kills this: re-append `.sort()` in judgedFigures. The multiset is identical,
  // so only an ordered-sequence comparison can see the re-pairing — and a re-paired figure is a
  // changed fact wearing intact numbers.
  it('re-paired figures fire even though the multiset is identical', () => {
    expect(
      judgedContentMoved(
        'Exports rose 5% while imports fell 3% in May.',
        'Exports rose 3% while imports fell 5% in May.',
      ),
    ).toContain('figures')
  })

  it('a pure split preserves document order and stays quiet', () => {
    expect(
      judgedContentMoved(
        'Exports rose 5% while imports fell 3% over the month.',
        'Exports rose 5%. Imports fell 3% over the month.',
      ),
    ).toEqual([])
  })
})

describe('the speaker-before-verb arm (#542 review F3)', () => {
  // Mutation that kills the positive tests: delete PRE_VERB_ATTRIBUTION_RE's pass in
  // judgedAttributions. Mutation that kills the negative ones: delete the PRE_VERB_STOP check.
  it('sees an active-voice attribution at all', () => {
    expect(judgedAttributions('Ahmad said the rally would hold.')).toContain('ahmad')
    expect(judgedAttributions('Bank Negara reported a surplus.')).toContain('bank negara')
  })

  it('a swapped speaker fires', () => {
    expect(
      judgedContentMoved('Ahmad said the rally would hold.', 'Farid said the rally would hold.'),
    ).toContain('attributions')
  })

  it('the passive→active rewrite no longer drops the outlet silently (prereg defect 2, closed)', () => {
    expect(
      judgedContentMoved('Rates held, according to Reuters.', 'Reuters reported that rates held.'),
    ).toEqual([])
  })

  it('a pure split with the same speaker does not fire', () => {
    expect(
      judgedContentMoved(
        'The rally held, and Ahmad said the tone was firm.',
        'The rally held. Ahmad said the tone was firm.',
      ),
    ).toEqual([])
  })

  it('a split promoting a pronoun or collective to sentence-initial does not fire', () => {
    // The loop's signature repair capitalizes what follows the split; a pronoun or common
    // collective must not enter the set as a "name" it never was.
    expect(judgedContentMoved('Rates held, he said.', 'Rates held. He said so.')).toEqual([])
    expect(judgedContentMoved('The tone was firm, analysts said.', 'The tone was firm. Analysts said so.')).toEqual([])
    expect(judgedContentMoved('Rates held, the fed said.', 'Rates held. The fed said so.')).toEqual([])
  })
})

describe('attributions and labels', () => {
  it('a SWAPPED sentence-initial attribution fires — the case fix holds in both directions (#542 F2)', () => {
    // The main-session commit proved the quiet direction (a split promoting the cue to
    // sentence-initial stays quiet); this is the loud one: the promoted cue's NAME still
    // participates in the comparison, so swapping it moves the set.
    expect(
      judgedContentMoved('According to Reuters, rates held.', 'According to Bloomberg, rates held.'),
    ).toContain('attributions')
  })

  it('catches a re-attributed bracketed source label', () => {
    expect(
      judgedContentMoved('Gold held near the highs [KITCO].', 'Gold held near the highs [CNBC].'),
    ).toContain('attributions')
  })

  it('catches a dropped bracketed source label', () => {
    expect(judgedContentMoved('Gold held near the highs [KITCO].', 'Gold held near the highs.')).toContain(
      'attributions',
    )
  })

  it('sees a prose attribution whose outlet is not a hardcoded name', () => {
    expect(judgedAttributions('The figure was confirmed, according to theEdge Markets.').length).toBeGreaterThan(0)
  })

  it('does NOT fire when a bracketed label merely moves within the body', () => {
    expect(judgedContentMoved('A [KITCO] and B.', 'B and A [KITCO].')).toEqual([])
  })

  it('does NOT read markdown anchor text as a source label', () => {
    expect(
      judgedContentMoved(
        'See [the quarterly report](https://example.com/q3) for detail.',
        'See [the full quarterly filing](https://example.com/q3) for detail.',
      ),
    ).toEqual([])
  })

  it('does NOT fire when a split moves the words AFTER an intact attribution', () => {
    expect(
      judgedContentMoved(
        'Riyadh needs $81 a barrel, according to the International Monetary Fund cited by the Institute for Energy Research.',
        'Riyadh needs $81 a barrel, according to the International Monetary Fund. The figure was cited by the Institute for Energy Research.',
      ),
    ).toEqual([])
  })

  it('does NOT fire when a split makes the attribution cue sentence-initial (#542 review F1)', () => {
    // The loop's signature repair capitalizes the cue; a lowercase-only cue alternation made the
    // outlet vanish from the after-set and rejected the good pass. The token must survive the
    // case change of the CUE while the name-shape requirement stays case-sensitive.
    expect(
      judgedContentMoved(
        'Gold held near highs and traders stayed cautious, according to Reuters.',
        'Gold held near highs. Traders stayed cautious. According to Reuters, the move was orderly.',
      ),
    ).toEqual([])
  })

  it('a genuinely dropped attribution still fires after the cue went case-insensitive', () => {
    expect(
      judgedContentMoved(
        'Gold held near highs, according to Reuters.',
        'Gold held near highs, analysts suggested.',
      ),
    ).toContain('attributions')
  })
})

describe('the splits the enforcement loop actually performs', () => {
  it('a pure sentence split that preserves everything moves nothing', () => {
    expect(
      judgedContentMoved(
        'The central bank said rates would stay at 3.00% for now, and analysts expect no change before the next review in September.',
        'The central bank said rates would stay at 3.00% for now. Analysts expect no change before the next review in September.',
      ),
    ).toEqual([])
  })

  it('a split that only moves sentence punctuation off a year moves nothing', () => {
    expect(
      judgedContentMoved('It happened in 2024. The rate held.', 'It happened in 2024, and the rate held.'),
    ).toEqual([])
  })

  it('but a changed year still fires, so the punctuation strip did not blind the arm', () => {
    expect(judgedContentMoved('It happened in 2024.', 'It happened in 2025.')).toContain('figures')
  })

  it('an invented figure fires through the factDiff numbers arm', () => {
    expect(judgedContentMoved('Output was 3.2 million barrels.', 'Output was 4.7 million barrels.')).toContain(
      'figures',
    )
  })

  it('the entity signal is available but never a judged dimension', () => {
    const before =
      'The central bank said rates would stay at 3.00% for now, and analysts expect no change.'
    const after =
      'The central bank said rates would stay at 3.00% for now. Analysts expect no change.'
    // A split manufactures a sentence-initial capital; the signal sees it, the gate must not.
    expect(entitySignal(before, after)).toContain('+Analysts')
    expect(judgedContentMoved(before, after)).toEqual([])
  })

  it('judgedContent carries all three sets, so a caller cannot silently receive fewer', () => {
    const jc = judgedContent(BASE)
    expect(jc.figures.length).toBeGreaterThan(0)
    expect(jc.quotations.length).toBeGreaterThan(0)
    expect(jc.attributions.length).toBeGreaterThan(0)
  })
})
