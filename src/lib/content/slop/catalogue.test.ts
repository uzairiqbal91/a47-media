/**
 * ENG-126 U1 — catalogue completeness and the two-axis classification (R1, R2, R3).
 */
import { describe, expect, it } from 'vitest'

import classificationFixture from './__fixtures__/classification.json'
import {
  CATALOGUE,
  PATTERN_IDS,
  PILOT_PATTERN_IDS,
  ENG447_PATTERN_IDS,
  R2_NEW_PATTERN_IDS,
  isPatternId,
  patternById,
  patternIdsForSurface,
  type AudienceClass,
  type PatternId,
  type RepairClass,
} from './catalogue'
import { RULES, unimplementedPatterns } from './rules'
import { LENS_CONSTRAINT_PATTERN_IDS } from './lens-constraints-rules'

const REPAIR_CLASSES: RepairClass[] = ['mechanical', 'structural']
const AUDIENCE_CLASSES: AudienceClass[] = ['reader_only', 'audience_agnostic']

describe('catalogue completeness (R1, R2)', () => {
  it('carries 32: the pilot 12, R2’s 15, ENG-245’s 4 lens constraints, ENG-447’s 1', () => {
    // Was 27, then 31. ENG-245 added four MEASURING rules — word and sentence counts against
    // thresholds from the client's own lens — which is a different kind of thing from the 27 that
    // classify prose. ENG-447 added `emoji-anywhere`, a classifying rule like the 27 but with the
    // audience class its heading-only sibling could not have. Each cohort is counted separately so
    // the splits stay visible rather than collapsing into a bare 32.
    expect(CATALOGUE).toHaveLength(32)
    expect(PILOT_PATTERN_IDS).toHaveLength(12)
    expect(R2_NEW_PATTERN_IDS).toHaveLength(15)
    expect(LENS_CONSTRAINT_PATTERN_IDS).toHaveLength(4)
    expect(ENG447_PATTERN_IDS).toHaveLength(1)
    expect([...PATTERN_IDS].sort()).toEqual(
      [...PILOT_PATTERN_IDS, ...R2_NEW_PATTERN_IDS, ...LENS_CONSTRAINT_PATTERN_IDS, ...ENG447_PATTERN_IDS].sort(),
    )
  })

  it('matches the checked-in expected id set, so adding a rule without updating the baseline is red', () => {
    const expected = classificationFixture.patterns.map((p) => p.id)
    expect([...PATTERN_IDS]).toEqual(expected)
  })

  it('has no duplicate ids', () => {
    expect(new Set(PATTERN_IDS).size).toBe(PATTERN_IDS.length)
  })

  it('implements every catalogue pattern as a rule, and no rule without a catalogue entry', () => {
    expect(unimplementedPatterns()).toEqual([])
    expect(RULES).toHaveLength(CATALOGUE.length)
    for (const rule of RULES) expect(isPatternId(rule.patternId)).toBe(true)
  })

  it('rejects an unknown pattern id loudly rather than returning undefined', () => {
    expect(() => patternById('not-a-pattern' as PatternId)).toThrow(/unknown slop pattern id/)
    expect(isPatternId('not-a-pattern')).toBe(false)
  })
})

describe('the two classification axes (R3)', () => {
  // Two SEPARATE completeness assertions: one omitted axis must fail on its own axis's test, not
  // be masked by the other passing.
  it('every entry carries a repair class', () => {
    for (const p of CATALOGUE) {
      expect(REPAIR_CLASSES, `${p.id} repair`).toContain(p.repair)
    }
  })

  it('every entry carries an audience class', () => {
    for (const p of CATALOGUE) {
      expect(AUDIENCE_CLASSES, `${p.id} audience`).toContain(p.audience)
    }
  })

  it('the checked-in classification fixture is asserted whole', () => {
    const actual = CATALOGUE.map((p) => ({ id: p.id, repair: p.repair, audience: p.audience }))
    expect(actual).toEqual(classificationFixture.patterns)
  })

  // The axes are orthogonal (R3) — "neither may be derived from the other". A test that only
  // proves the axes CAN differ is satisfied by hand-placing two entries and copying the repair
  // class onto the other 25, so this asserts all four quadrants are populated instead.
  it('populates all four quadrants, so neither axis is a copy of the other', () => {
    const quadrant = (repair: RepairClass, audience: AudienceClass) =>
      CATALOGUE.filter((p) => p.repair === repair && p.audience === audience).map((p) => p.id)

    expect(quadrant('mechanical', 'reader_only').length).toBeGreaterThan(0)
    expect(quadrant('mechanical', 'audience_agnostic').length).toBeGreaterThan(0)
    expect(quadrant('structural', 'reader_only').length).toBeGreaterThan(0)
    expect(quadrant('structural', 'audience_agnostic').length).toBeGreaterThan(0)
  })

  // Over-labelling everything `audience_agnostic` is the direction that leaks a reader-only rule
  // onto an audio script. Name the typography patterns explicitly so a future relabel is red.
  it('classifies every typographic tell reader_only', () => {
    const readerOnly = CATALOGUE.filter((p) => p.audience === 'reader_only').map((p) => p.id).sort()
    expect(readerOnly).toEqual(
      [
        'curly-quotes',
        'em-dash',
        'emoji-in-heading',
        'inline-header-vertical-list',
        'mid-sentence-bold',
        'title-case-heading',
      ].sort(),
    )
  })

  // The ported harness typed em dashes `structural` on a single-axis scheme. On one axis that
  // places them in the spoken set, where a dash is inaudible.
  it('classifies em dashes reader_only regardless of their repair class', () => {
    const emDash = patternById('em-dash')
    expect(emDash.audience).toBe('reader_only')
    expect(emDash.repair).toBe('mechanical')
    expect(patternIdsForSurface('spoken')).not.toContain('em-dash')
    expect(patternIdsForSurface('written')).toContain('em-dash')
  })

  it('builds the spoken surface as a strict subset with no reader-only member (R15, R16)', () => {
    const spoken = new Set(patternIdsForSurface('spoken'))
    const written = new Set(patternIdsForSurface('written'))
    expect(written.size).toBe(CATALOGUE.length)
    for (const p of CATALOGUE) {
      expect(spoken.has(p.id)).toBe(p.audience === 'audience_agnostic')
    }
    expect(spoken.size).toBeLessThan(written.size)
  })
})

describe('R10 over R13 — the unconditional carve-out', () => {
  it('marks hedging, and only hedging, as unreachable inside a compliance disclaimer', () => {
    const withProtection = CATALOGUE.filter((p) => (p.unconditionalProtections?.length ?? 0) > 0)
    expect(withProtection.map((p) => p.id)).toEqual(['excessive-hedging'])
    expect(patternById('excessive-hedging').unconditionalProtections).toEqual(['compliance-disclaimer'])
  })
})
