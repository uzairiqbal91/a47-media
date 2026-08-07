/**
 * ENG-250 (U14) — the furniture gate, one mutation per dimension.
 *
 * Each positive fixture regresses exactly ONE dimension and asserts the gate names it; deleting
 * that dimension's comparison in `furnitureRegressions` kills exactly that test. The negative
 * fixtures are the splits the enforcement loop legitimately performs — a gate that fires on those
 * rejects every pass and quietly turns enforcement off.
 */
import { describe, expect, it } from 'vitest'

import { furnitureRegressions } from './furniture-parity'

const PIECE = [
  '# Rate held at 3.00%',
  '',
  'Bank Negara held the overnight policy rate at 3.00% on Thursday, the sixth straight meeting without a move¹. "We remain data-dependent," the governor said, according to Reuters.',
  '',
  '> Analysts called the decision widely expected.',
  '',
  'See [the full statement](https://www.bnm.gov.my/statement) and https://example.com/context for detail.',
  '',
  '## What it means',
  '',
  'Markets took the news in stride [2].',
].join('\n')

describe('identity and the splits the loop performs', () => {
  it('identical text has no regressions', () => {
    expect(furnitureRegressions(PIECE, PIECE)).toEqual([])
  })

  it('a pure sentence split is not a regression', () => {
    const before =
      'The central bank said rates would stay at 3.00% for now, and analysts expect no change before the next review in September.'
    const after =
      'The central bank said rates would stay at 3.00% for now. Analysts expect no change before the next review in September.'
    expect(furnitureRegressions(before, after)).toEqual([])
  })

  it('a paragraph re-division is not a regression', () => {
    const before = 'One short line. Another line. A third line here. A fourth one. A fifth one.'
    const after = 'One short line. Another line. A third line here.\n\nA fourth one. A fifth one.'
    expect(furnitureRegressions(before, after)).toEqual([])
  })
})

describe('each dimension binds — one regression, one name', () => {
  it('figures: a sign flip is caught through the sign-correct comparator', () => {
    // The negative-figure fixture: a rewrite flipping -5% to 5% must be REJECTED. Fails against
    // the sign-blind comparator, under which both sides extract '5%'.
    expect(furnitureRegressions('Output fell -5% in May.', 'Output rose 5% in May.')).toContain('figures')
  })

  it('quotations: rewording inside quote marks is caught', () => {
    expect(
      furnitureRegressions('"We remain data-dependent," she said.', '"We are done hiking," she said.'),
    ).toContain('quotations')
  })

  it('attributions: dropping the outlet is caught', () => {
    expect(
      furnitureRegressions('Rates held, according to Reuters.', 'Rates held, sources indicated.'),
    ).toContain('attributions')
  })

  it('links: swapping a linked citation is caught — the attribution arm alone cannot see this', () => {
    // The prereg's defect 3: `[KITCO](url)` → `[CNBC](url)` hides from the attribution arm behind
    // its own `(?!\()` lookahead. The link dimension is what closes it.
    expect(
      furnitureRegressions('Gold held [KITCO](https://kitco.com/a).', 'Gold held [CNBC](https://kitco.com/a).'),
    ).toContain('links')
  })

  it('links: dropping a bare URL is caught', () => {
    expect(furnitureRegressions('See https://example.com/x for more.', 'See the report for more.')).toContain(
      'links',
    )
  })

  it('citation markers: a dropped superscript is caught', () => {
    expect(furnitureRegressions('The sixth straight hold¹.', 'The sixth straight hold.')).toContain(
      'citation-markers',
    )
  })

  it('citation markers: a dropped numeric bracket is caught', () => {
    expect(furnitureRegressions('Markets rallied [2].', 'Markets rallied.')).toContain('citation-markers')
  })

  it('headings: a renamed heading is caught even at equal counts', () => {
    expect(furnitureRegressions('## What it means\n\nBody.', '## Key takeaways\n\nBody.')).toContain(
      'headings',
    )
  })

  it('headings: a dropped heading is caught', () => {
    expect(furnitureRegressions('## What it means\n\nBody.', 'Body.')).toContain('headings')
  })

  it('blockquotes: a dropped quote block is caught', () => {
    expect(furnitureRegressions('> Quoted line.\n\nBody.', 'Quoted line.\n\nBody.')).toContain('blockquotes')
  })

  it('blockquotes: EDITED content inside the block is caught at equal line counts (#542 F4)', () => {
    // The line-count comparison was content-blind: a rewrite editing the words INSIDE a quote
    // block — the material the preservation instruction most explicitly protects — kept the count
    // and sailed through. Mutation that kills this: compare counts instead of block content.
    expect(
      furnitureRegressions('> The decision was widely expected.\n\nBody.', '> The decision was a surprise.\n\nBody.'),
    ).toContain('blockquotes')
  })

  it('blockquotes: re-wrapping the same quote across lines stays quiet', () => {
    expect(
      furnitureRegressions(
        '> The decision was widely expected by analysts.\n\nBody.',
        '> The decision was widely\n> expected by analysts.\n\nBody.',
      ),
    ).toEqual([])
  })

  it('fences: a dropped code fence is caught', () => {
    expect(furnitureRegressions('```\ncode\n```\n\nBody.', 'code\n\nBody.')).toContain('fences')
  })

  it('fences: EDITED content inside the fence is caught at equal line counts (#542 F4)', () => {
    expect(
      furnitureRegressions('```\nconst a = 1;\n```\n\nBody.', '```\nconst a = 2;\n```\n\nBody.'),
    ).toContain('fences')
  })

  it('list items: a dropped or edited item is caught, and a renumbering is not (#542 F7)', () => {
    const list = '- first point\n- second point\n\nBody.'
    expect(furnitureRegressions(list, '- first point\n\nBody.')).toContain('list-items')
    expect(furnitureRegressions(list, '- first point\n- second idea\n\nBody.')).toContain('list-items')
    // Marker KIND matters; the ordinal value does not — the LIST dimension stays quiet on a
    // renumbering. (The figure arm may still read the raw ordinal digits and fire separately;
    // that is its documented breadth, and over-report is the safe direction.)
    expect(
      furnitureRegressions('1. first\n2. second\n\nBody.', '1. first\n3. second\n\nBody.'),
    ).not.toContain('list-items')
    expect(furnitureRegressions('- first\n- second\n\nBody.', '1. first\n2. second\n\nBody.')).toContain(
      'list-items',
    )
  })

  it('emphasis: a stripped bold label is caught; moving emphasis intact is not (#542 F7)', () => {
    // The baseline's finding: formatting habits ARE the detectable voice. A rewrite that strips
    // the client's bold label lead has moved the piece toward "ours" with every word intact.
    expect(
      furnitureRegressions('**What happened:** Rates held steady.', 'What happened: Rates held steady.'),
    ).toContain('emphasis')
    // Counts, not spans: the same number of bold segments in a re-divided sentence stays quiet.
    expect(
      furnitureRegressions(
        '**What happened:** Rates held steady and the pause was framed as patience.',
        '**What happened:** Rates held steady. The pause was framed as patience.',
      ),
    ).toEqual([])
  })

  it('the composite piece survives itself and loses each furniture class detectably', () => {
    expect(furnitureRegressions(PIECE, PIECE.replace('¹', ''))).toContain('citation-markers')
    expect(furnitureRegressions(PIECE, PIECE.replace('> ', ''))).toContain('blockquotes')
    expect(furnitureRegressions(PIECE, PIECE.replace('## What it means', '## The meaning'))).toContain(
      'headings',
    )
    expect(
      furnitureRegressions(PIECE, PIECE.replace('https://example.com/context', 'https://example.com/other')),
    ).toContain('links')
  })
})
