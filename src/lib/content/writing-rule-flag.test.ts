/**
 * ENG-371 U1 — the flag vocabulary and the count behind it.
 *
 * The counting assertions run against `measureLensViolations` for real rather than a stub: the
 * whole point of KTD2 is that the counter and the enforcement loop share ONE instrument, and a
 * stubbed instrument would let the two drift while this file stayed green.
 */
import { describe, it, expect } from 'vitest'
import {
  isWritingRuleFlagged,
  isMissingWritingRuleColumn,
  WRITING_RULE_FLAG_COLUMNS,
} from './writing-rule-flag'
import {
  breachesSourceMinimum,
  buildUncheckedWritingRuleCheck,
  buildWritingRuleCheck,
  countIndependentSources,
  countWritingRuleViolations,
  registrableDomainOf,
} from './writing-rule-count'
import { HOUSE_DEFAULT_CONSTRAINTS, type DerivedConstraints } from '@/lib/lens/writer-constraints'

const DAMAN: DerivedConstraints = {
  ...HOUSE_DEFAULT_CONSTRAINTS,
  maxSentenceWords: 20,
  maxParagraphSentences: 3,
}

describe('isWritingRuleFlagged (R4)', () => {
  it.each([
    ['flagged', true],
    ['passed', false],
    ['unchecked', false],
    [null, false],
    [undefined, false],
    // An unrecognised future status reads as NOT flagged — the cost lands on the reader, never on
    // the generation insert.
    ['some_future_status', false],
  ] as const)('%s → %s', (status, expected) => {
    expect(isWritingRuleFlagged(status)).toBe(expected)
  })
})

describe('isMissingWritingRuleColumn', () => {
  it.each(WRITING_RULE_FLAG_COLUMNS)('matches a 42703 naming %s', (column) => {
    expect(isMissingWritingRuleColumn({
      code: '42703',
      message: `column content_outputs.${column} does not exist`,
    })).toBe(true)
  })

  it('matches PostgREST’s schema-cache miss on a write', () => {
    expect(isMissingWritingRuleColumn({
      code: 'PGRST204',
      message: "Could not find the 'writing_rule_check' column of 'content_outputs' in the schema cache",
    })).toBe(true)
  })

  it('does NOT match a 42703 about some other column', () => {
    // Retrying without OUR keys would hide a different bug behind a second identical failure.
    expect(isMissingWritingRuleColumn({
      code: '42703',
      message: 'column content_outputs.guideline_verdict does not exist',
    })).toBe(false)
  })

  it('does NOT match the SIBLING advisory pair’s missing column', () => {
    // The one assertion that proves this is not `isMissingArticleRequirementsColumn` under a new
    // name. A shared predicate would let one pair's retry drop the other pair's keys.
    expect(isMissingWritingRuleColumn({
      code: '42703',
      message: 'column content_outputs.article_requirements_status does not exist',
    })).toBe(false)
  })

  it.each([
    [null],
    [undefined],
    [{ code: '23505', message: 'duplicate key value violates unique constraint' }],
    [{ code: null, message: 'writing_rule_status' }],
  ])('does not match %s', (error) => {
    expect(isMissingWritingRuleColumn(error as never)).toBe(false)
  })

  it('a code match with NO message falls through to the retry', () => {
    expect(isMissingWritingRuleColumn({ code: '42703', message: '' })).toBe(true)
  })
})

describe('countWritingRuleViolations (R1, R3, KTD2)', () => {
  it('reports the 28-word sentence against a confirmed 20-word cap, quoting it (AE1)', () => {
    const sentence = 'The regulator said on Monday that the new capital rules would apply to every '
      + 'licensed broker operating in the emirate from the first day of next quarter onwards.'
    const violations = countWritingRuleViolations(sentence, DAMAN)

    expect(violations).toHaveLength(1)
    expect(violations[0].rule).toBe('sentence_length')
    expect(violations[0].measured).toBe(28)
    expect(violations[0].limit).toBe(20)
    // The offending text itself — an index alone is not findable (ENG-337).
    expect(violations[0].text).toContain('licensed broker')
  })

  it('reports a paragraph over the sentence-count cap', () => {
    const body = 'One. Two. Three. Four.'
    const violations = countWritingRuleViolations(body, DAMAN)
    const paragraph = violations.find((v) => v.rule === 'paragraph_length')
    expect(paragraph).toMatchObject({ measured: 4, limit: 3 })
  })

  it('returns nothing for a clean body', () => {
    expect(countWritingRuleViolations('Short and clean. Two sentences only.', DAMAN)).toEqual([])
  })

  it('DROPS the forbid rules — they carry no number and belong to the enforcement loop (KTD2)', () => {
    const forbidding: DerivedConstraints = {
      ...DAMAN,
      forbidBodyQuestions: true,
      forbidBodyExclamations: true,
    }
    const violations = countWritingRuleViolations('Is this allowed? It is not!', forbidding)
    expect(violations).toEqual([])
  })
})

describe('registrableDomainOf / countIndependentSources (KTD5)', () => {
  it.each([
    ['https://www.reuters.com/markets/x', 'reuters.com'],
    ['https://uk.reuters.com/markets/x', 'reuters.com'],
    ['https://reuters.com/', 'reuters.com'],
    ['https://www.bbc.co.uk/news/1', 'bbc.co.uk'],
    ['https://news.bbc.co.uk/news/1', 'bbc.co.uk'],
    ['https://www.thenational.ae/business', 'thenational.ae'],
    ['ftp://reuters.com/x', ''],
    ['not a url', ''],
    ['', ''],
  ])('%s → %s', (url, expected) => {
    expect(registrableDomainOf(url)).toBe(expected)
  })

  it('the same outlet cited twice counts ONCE', () => {
    expect(countIndependentSources([
      { url: 'https://www.reuters.com/a' },
      { url: 'https://uk.reuters.com/b' },
    ])).toBe(1)
  })

  it('two outlets count twice; an unparseable entry is not an outlet', () => {
    expect(countIndependentSources([
      { url: 'https://www.reuters.com/a' },
      { url: 'https://www.bloomberg.com/b' },
      { url: null },
    ])).toBe(2)
  })

  // ENG-1216 (ENG-575 item 12) — first-hand material never fills the second independent slot.
  it('an article plus a video transcript of the same story is ONE independent source', () => {
    expect(countIndependentSources([
      { url: 'https://www.reuters.com/a' },
      { url: 'https://www.youtube.com/watch?v=abc', source_class: 'video' },
    ])).toBe(1)
  })

  it('an article plus a post caption or a social post is ONE independent source', () => {
    expect(countIndependentSources([
      { url: 'https://www.thenational.ae/a' },
      { url: 'https://www.instagram.com/p/xyz/', source_class: 'video_captions' },
      { url: 'https://x.com/someone/status/1' },
    ])).toBe(1)
  })

  it('a pasted video on its own is still the piece\'s one source', () => {
    expect(countIndependentSources([
      { url: 'https://www.youtube.com/watch?v=abc', source_class: 'video' },
      { url: 'https://www.tiktok.com/@a/video/2', source_class: 'video' },
    ])).toBe(1)
  })

  it('a press release still counts as its outlet (unchanged)', () => {
    expect(countIndependentSources([
      { url: 'https://www.reuters.com/a' },
      { url: 'https://www.prnewswire.com/b', source_class: 'press_release' },
    ])).toBe(2)
  })
})

describe('buildWritingRuleCheck (R3, R4)', () => {
  const CHECKED_AT = '2026-08-21T00:00:00.000Z'

  it('flags a cap breach and keeps the offending text', () => {
    const violations = countWritingRuleViolations(
      'The regulator said on Monday that the new capital rules would apply to every licensed '
      + 'broker operating in the emirate from the first day of next quarter onwards.',
      DAMAN,
    )
    const record = buildWritingRuleCheck({
      capsCounted: true,
      violations,
      sourceCount: null,
      sourceMinimum: null,
      describesBody: 'shipping',
      checkedAt: CHECKED_AT,
    })

    expect(record.status).toBe('flagged')
    expect(isWritingRuleFlagged(record.status)).toBe(true)
    expect(record.violations[0].text).toContain('licensed broker')
    // No §9 minimum was confirmed, so neither number is invented.
    expect('sourceMinimum' in record).toBe(false)
    expect('sourceCount' in record).toBe(false)
  })

  it('flags a source shortfall with BOTH numbers (AE3)', () => {
    const record = buildWritingRuleCheck({
      capsCounted: false,
      violations: [],
      sourceCount: 1,
      sourceMinimum: 2,
      describesBody: 'shipping',
      checkedAt: CHECKED_AT,
    })

    expect(record).toMatchObject({ status: 'flagged', sourceCount: 1, sourceMinimum: 2 })
    // The one field that keeps `violations: []` from reading as "caps are clean".
    expect(record.capsCounted).toBe(false)
  })

  it('passes when every counted rule is clean', () => {
    const record = buildWritingRuleCheck({
      capsCounted: true,
      violations: [],
      sourceCount: 3,
      sourceMinimum: 2,
      describesBody: 'guideline_repaired',
      checkedAt: CHECKED_AT,
    })
    expect(record.status).toBe('passed')
    expect(record.describesBody).toBe('guideline_repaired')
  })

  it('never flags a shortfall against an UNCONFIRMED minimum', () => {
    // The auto-seeded "recommend 2" is not the client's rule (KTD5). A null minimum can never flag.
    expect(breachesSourceMinimum(1, null)).toBe(false)
    const record = buildWritingRuleCheck({
      capsCounted: true,
      violations: [],
      sourceCount: 1,
      sourceMinimum: null,
      describesBody: 'shipping',
      checkedAt: CHECKED_AT,
    })
    expect(record.status).toBe('passed')
  })

  it('records an unchecked count rather than dropping it', () => {
    const record = buildUncheckedWritingRuleCheck({
      failureReason: 'the sentence lexer threw',
      describesBody: 'unresolved',
      checkedAt: CHECKED_AT,
    })
    expect(record).toMatchObject({
      status: 'unchecked',
      capsCounted: false,
      violations: [],
      failureReason: 'the sentence lexer threw',
    })
    expect(isWritingRuleFlagged(record.status)).toBe(false)
  })
})
