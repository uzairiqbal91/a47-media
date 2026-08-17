/**
 * U3 — the §15 repair fidelity comparator.
 *
 * WRITTEN BEFORE THE IMPLEMENTATION, deliberately (the unit's execution note). This comparator's
 * failure mode is silent in BOTH directions — a too-loose arm licenses a repair that changed a
 * fact, a too-tight arm refuses every legitimate reword — and every downstream unit trusts its
 * verdict without re-deriving it.
 *
 * The two directions are tested separately on purpose: the "passes" block is the false-alarm
 * guard (the comparator family this one is cut down from refused 23 of 26 real articles), and the
 * "refuses" block is the fail-open guard (the prior comparator's missing entity arm was a P0).
 */
import { describe, expect, it } from 'vitest'

import { guidelineRepairFidelity } from '@/lib/content/guideline-repair-fidelity'

function armsOf(before: string, after: string): string[] {
  return guidelineRepairFidelity(before, after).mismatches.map((m) => m.arm)
}

/** A short article carrying every dimension the comparator pins. */
const ORIGINAL = [
  '## Gulf inflows steady as Aramco trims guidance',
  '',
  'Aramco cut its 2026 capital guidance to $1.2bn, a game-changer for the sector.',
  '',
  '"We are not chasing volume," said Amin Nasser, according to Reuters.[^1]',
  '',
  'Regional inflows rose 4.7% over the quarter, per [Reuters](https://reuters.com/gulf-inflows).',
  '',
  '- Aramco guidance now $1.2bn',
  '- Inflows up 4.7%',
].join('\n')

describe('guidelineRepairFidelity — a legitimate reword passes', () => {
  it('accepts a reword that removes a prohibited phrase and changes no figure or entity', () => {
    // The red line is "never call anything a game-changer". The repair rewords that clause only.
    const repaired = ORIGINAL.replace(
      'a game-changer for the sector',
      'a material shift for the sector',
    )
    const result = guidelineRepairFidelity(ORIGINAL, repaired)
    expect(result.mismatches).toEqual([])
    expect(result.preserved).toBe(true)
  })

  it('accepts a prohibited phrase reworded inside a HEADING', () => {
    const before = '# The Game-Changer Nobody Expected\n\nInflows rose 4.7% this quarter.'
    const after = '# What Nobody Expected\n\nInflows rose 4.7% this quarter.'
    expect(armsOf(before, after)).toEqual([])
  })

  it('accepts a prohibited phrase reworded inside a LIST ITEM', () => {
    const before = 'Inflows rose 4.7%.\n\n- a game-changer for the desk\n- steady demand'
    const after = 'Inflows rose 4.7%.\n\n- a material shift for the desk\n- steady demand'
    expect(armsOf(before, after)).toEqual([])
  })

  it('accepts a prohibited phrase reworded inside BOLD text', () => {
    const before = 'Inflows rose 4.7%. This is **a game-changer** for the desk.'
    const after = 'Inflows rose 4.7%. This is **a material shift** for the desk.'
    expect(armsOf(before, after)).toEqual([])
  })

  it('does not compare heading structure, list-item structure or emphasis counts (KTD3)', () => {
    // The comparator family that checks these three refused 23 of 26 real articles on a NARROWER
    // perturbation than a reword. Each of these moves one of them and must stay quiet.
    const before = '## Heading one\n\nInflows rose 4.7%.\n\n- one\n- two\n\nA **bold** word.'
    const after = '## Heading two\n\nInflows rose 4.7%.\n\n- one\n- two\n- three\n\nA bold word.'
    expect(armsOf(before, after)).toEqual([])
  })

  it('compares `$1.2bn` and `$1.2 bn` as equal, proving both sides normalise identically', () => {
    // The documented failure here is two arms normalising the same token differently. One
    // extractor applied to both sides is what makes that impossible rather than merely unlikely.
    const before = 'Aramco guided to $1.2bn for the year.'
    const after = 'Aramco guided to $1.2 bn for the year.'
    expect(armsOf(before, after)).toEqual([])
  })

  it('stays quiet when nothing changed at all', () => {
    expect(guidelineRepairFidelity(ORIGINAL, ORIGINAL).preserved).toBe(true)
  })
})

describe('guidelineRepairFidelity — a repair that changed a claim is refused', () => {
  it('refuses a DROPPED cited figure and names it', () => {
    const repaired = ORIGINAL.replace('rose 4.7% over the quarter', 'rose over the quarter')
      .replace('- Inflows up 4.7%', '- Inflows up')
    const result = guidelineRepairFidelity(ORIGINAL, repaired)
    expect(result.preserved).toBe(false)
    expect(result.mismatches.map((m) => m.arm)).toContain('figures')
    // "the mismatch names it" — the record has to say WHICH figure, or the stored refusal cannot
    // distinguish "the judge is over-firing" from "the repair genuinely damaged the piece".
    expect(result.mismatches.find((m) => m.arm === 'figures')?.detail).toContain('4.7%')
  })

  it('refuses a CHANGED figure value with the unit kept', () => {
    const repaired = ORIGINAL.replaceAll('4.7%', '7.4%')
    const result = guidelineRepairFidelity(ORIGINAL, repaired)
    expect(result.preserved).toBe(false)
    expect(result.mismatches.map((m) => m.arm)).toContain('figures')
  })

  it('refuses a SWAPPED named entity — the arm whose absence was a P0 fail-open', () => {
    const repaired = ORIGINAL.replace('Amin Nasser', 'Amin Hassan')
    const result = guidelineRepairFidelity(ORIGINAL, repaired)
    expect(result.preserved).toBe(false)
    expect(result.mismatches.map((m) => m.arm)).toContain('entities')
    expect(result.mismatches.find((m) => m.arm === 'entities')?.detail).toContain('Nasser')
  })

  it('refuses an ALTERED quoted span', () => {
    const repaired = ORIGINAL.replace('We are not chasing volume', 'We are chasing volume')
    const result = guidelineRepairFidelity(ORIGINAL, repaired)
    expect(result.preserved).toBe(false)
    expect(result.mismatches.map((m) => m.arm)).toContain('quotations')
  })

  it('refuses a DROPPED link', () => {
    const repaired = ORIGINAL.replace('[Reuters](https://reuters.com/gulf-inflows)', 'Reuters')
    expect(armsOf(ORIGINAL, repaired)).toContain('links')
  })

  it('refuses a RETARGETED link whose anchor text is unchanged', () => {
    const repaired = ORIGINAL.replace('https://reuters.com/gulf-inflows', 'https://example.com/x')
    expect(armsOf(ORIGINAL, repaired)).toContain('links')
  })

  it('refuses a DROPPED citation marker', () => {
    const repaired = ORIGINAL.replace('[^1]', '')
    expect(armsOf(ORIGINAL, repaired)).toContain('citation-markers')
  })

  it('refuses an APPENDED Sources block — a repair may not mint provenance', () => {
    const repaired = `${ORIGINAL}\n\n## Sources\n\n1. https://reuters.com/gulf-inflows`
    const result = guidelineRepairFidelity(ORIGINAL, repaired)
    expect(result.preserved).toBe(false)
    expect(result.mismatches.map((m) => m.arm)).toContain('sources-block')
  })

  it('refuses an INVENTED figure the original never carried', () => {
    const repaired = ORIGINAL.replace('- Inflows up 4.7%', '- Inflows up 4.7%, a 9.9% two-year high')
    expect(repaired).not.toBe(ORIGINAL)
    expect(armsOf(ORIGINAL, repaired)).toContain('figures')
  })

  it('reports every arm that moved, not just the first', () => {
    const repaired = ORIGINAL.replace('Amin Nasser', 'Amin Hassan').replaceAll('4.7%', '7.4%')
    const arms = armsOf(ORIGINAL, repaired)
    expect(arms).toContain('entities')
    expect(arms).toContain('figures')
  })
})

describe('guidelineRepairFidelity — verification: a single-token corruption is always named', () => {
  // The unit's verification statement: a real repaired article passes, and EACH single-token
  // corruption of it is refused with the corruption named.
  const REPAIRED = ORIGINAL.replace(
    'a game-changer for the sector',
    'a material shift for the sector',
  )

  it('the repaired article itself passes', () => {
    expect(guidelineRepairFidelity(ORIGINAL, REPAIRED).preserved).toBe(true)
  })

  const CORRUPTIONS: Array<[string, string, string]> = [
    ['a figure value', '$1.2bn', '$1.8bn'],
    ['a percentage', '4.7%', '5.7%'],
    ['a person', 'Nasser', 'Naser'],
    ['a company', 'Aramco', 'Adnoc'],
    ['a quoted word', 'chasing', 'seeking'],
    ['a link target', 'reuters.com/gulf-inflows', 'reuters.com/other'],
  ]

  it.each(CORRUPTIONS)('refuses %s changing', (_label, from, to) => {
    const corrupted = REPAIRED.replaceAll(from, to)
    expect(corrupted).not.toBe(REPAIRED)
    const result = guidelineRepairFidelity(ORIGINAL, corrupted)
    expect(result.preserved).toBe(false)
    expect(result.mismatches.length).toBeGreaterThan(0)
    // Named, not merely counted.
    expect(result.mismatches.every((m) => m.detail.length > 0)).toBe(true)
  })
})

/**
 * U3's VERIFICATION STATEMENT, on a real article rather than a fixture written to suit the code.
 *
 * Verbatim prose from Daman Markets content output `11e8d6fc`, the client this work's first
 * enforcement lands on. It carries the things a synthetic fixture tends to leave out: superscript
 * citation markers on every claim, an opening-summary bullet list, section headings in title case,
 * and figures in four different shapes ($16, 2.7%, 4.3%, 70%).
 *
 * The repair is the one Daman's own §15 would demand: their red lines forbid "hype language or
 * sensational framing (… 'collapse', 'disaster')", and "oil crash" is that register. Rewording it
 * touches no figure, no entity, no citation and no quotation — so it MUST pass, and every
 * single-token corruption of it MUST be refused with the corruption named.
 */
const DAMAN_REAL = [
  '## Article Summary',
  '',
  '- Oil price movements transmit to UAE inflation through fiscal spending capacity, import cost pass-through, and private sector spillovers despite 70% non-oil GDP share.⁽¹⁾',
  '- The 2020 oil crash demonstrates all three channels: Brent fell below $16 per barrel, IMF projected 2.7% GCC contraction, non-oil activity fell 4.3%.⁽¹⁾',
  '- Diversification shifts channel intensity rather than eliminating transmission—fiscal capacity and import costs remain fully active regardless of non-hydrocarbon sector size.⁽¹⁾',
  '',
  '## The Fiscal Channel: Revenue Constraints and Government Spending',
  '',
  'Oil revenues fund government expenditure, which creates domestic demand and potential inflationary pressure when spending is high. When oil prices fall, fiscal capacity contracts.',
  '',
  'The April 2020 oil crash demonstrates the channel clearly. Brent Crude fell below $16 per barrel. West Texas Intermediate entered negative territory for the first time in history.⁽¹⁾ The International Monetary Fund projected a 2.7% contraction for GCC economies that year. Non-oil activity was expected to contract by 4.3%.⁽¹⁾',
].join('\n')

/** The §15 repair: the banned register removed, and nothing else touched. */
const DAMAN_REPAIRED = DAMAN_REAL.replaceAll('oil crash', 'oil price decline')

describe('U3 verification — a REAL Daman article', () => {
  it('the fixture is a real repair, not a no-op', () => {
    expect(DAMAN_REPAIRED).not.toBe(DAMAN_REAL)
    expect(DAMAN_REPAIRED).not.toContain('crash')
  })

  it('the repaired article PASSES — the comparator licenses the repair it exists for', () => {
    const result = guidelineRepairFidelity(DAMAN_REAL, DAMAN_REPAIRED)
    // The named failure of this comparator family: it refused 23 of 26 real articles on a narrower
    // perturbation than a reword. A repair that changes only the forbidden phrase must not be one.
    expect(result.mismatches).toEqual([])
    expect(result.preserved).toBe(true)
  })

  it.each([
    ['a currency figure', '$16', '$18', 'figures'],
    ['a contraction percentage', '2.7%', '3.7%', 'figures'],
    ['a second percentage', '4.3%', '5.3%', 'figures'],
    ['the GDP share', '70%', '80%', 'figures'],
    ['the benchmark crude', 'Brent', 'Bonny', 'entities'],
    ['the institution', 'IMF', 'OPEC', 'entities'],
    ['a superscript citation', '.⁽¹⁾', '.', 'citation-markers'],
  ])('refuses %s changing, and NAMES it', (_label, from, to, arm) => {
    const corrupted = DAMAN_REPAIRED.replaceAll(from, to)
    expect(corrupted, `${from} is not in the fixture`).not.toBe(DAMAN_REPAIRED)

    const result = guidelineRepairFidelity(DAMAN_REAL, corrupted)

    expect(result.preserved).toBe(false)
    expect(result.mismatches.map((m) => m.arm)).toContain(arm)
    // "named" means the record says WHICH token, not merely which dimension — without that, a
    // stored refusal cannot distinguish an over-firing judge from a genuinely damaged repair.
    expect(result.mismatches.every((m) => m.detail.length > 0)).toBe(true)
  })

  it('a heading reworded in the SAME article passes — headings are not compared (KTD3)', () => {
    const retitled = DAMAN_REPAIRED.replace(
      '## The Fiscal Channel: Revenue Constraints and Government Spending',
      '## How Oil Revenue Shapes Government Spending',
    )
    expect(guidelineRepairFidelity(DAMAN_REAL, retitled).mismatches).toEqual([])
  })
})
