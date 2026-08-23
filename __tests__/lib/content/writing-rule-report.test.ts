/**
 * ENG-371 U5 — the breach report's classification, which is where the report can lie.
 *
 * Every claim the report makes about an EXISTING row rests on two things it cannot see directly:
 * which rule was in force when the row was written, and which string the live counter would have
 * measured. Both are tested here; the script itself stays a thin runner over this function.
 */
import { describe, it, expect } from 'vitest'
import {
  assertBucketSum,
  classifyWritingRuleRow,
  WRITING_RULE_BUCKETS,
  type WritingRuleBucket,
  type WritingRuleRowInput,
} from '@/lib/content/writing-rule-report'
import { stripPipelineAdditions } from '@/lib/content/gate-body-hash'
import { HOUSE_DEFAULT_CONSTRAINTS } from '@/lib/lens/writer-constraints'

const CONFIRMED_AT = '2026-08-11T00:00:00.000Z'
const DAMAN_CAPS = { ...HOUSE_DEFAULT_CONSTRAINTS, maxSentenceWords: 20, maxParagraphSentences: 3 }

const OVER_CAP_SENTENCE = 'The regulator said on Monday that the new capital rules would apply to '
  + 'every licensed broker operating in the emirate from the first day of next quarter onwards.'
const CLEAN_BODY = 'The regulator published the rules on Monday. Brokers have until October.'

function row(over: Partial<WritingRuleRowInput> = {}): WritingRuleRowInput {
  return {
    isText: true,
    body: CLEAN_BODY,
    createdAt: '2026-08-20T00:00:00.000Z',
    boundVersion: { constraints: DAMAN_CAPS, provenance: 'confirmed', confirmedAt: CONFIRMED_AT },
    sourceMinimum: null,
    sourceCount: 0,
    ...over,
  }
}

describe('classifyWritingRuleRow — the timestamp binding (KTD7)', () => {
  it('a row created BEFORE its version’s confirmation is unconfirmed-at-generation, never a breach', () => {
    // The confirmation patched the version in place, so today's values look like they always
    // applied. Counting this row would report a client breaching a rule that did not yet exist.
    const classification = classifyWritingRuleRow(row({
      createdAt: '2026-08-01T00:00:00.000Z',
      body: OVER_CAP_SENTENCE,
    }))
    expect(classification.bucket).toBe('unconfirmed-at-generation')
    expect(classification.rulesBreached).toEqual([])
  })

  it('a row created AFTER it is counted against the version’s current values', () => {
    const classification = classifyWritingRuleRow(row({ body: OVER_CAP_SENTENCE }))
    expect(classification.bucket).toBe('breach-sentence_length')
    expect(classification.violations[0]).toMatchObject({ measured: 28, limit: 20 })
  })

  it('a version with house provenance never produces a breach', () => {
    const classification = classifyWritingRuleRow(row({
      body: OVER_CAP_SENTENCE,
      boundVersion: { constraints: HOUSE_DEFAULT_CONSTRAINTS, provenance: 'house', confirmedAt: null },
    }))
    expect(classification.bucket).toBe('unconfirmed-at-generation')
  })
})

describe('classifyWritingRuleRow — the source rule (KTD5)', () => {
  it('a SEEDED minimum produces no source-rule breach, because the reader returns null for it', () => {
    // The report calls the same `confirmedSourceMinimumFromPayload` the pipeline does, which
    // returns null for `DEFAULT_APPLIED`. Null here means the rule is not in force at all.
    const classification = classifyWritingRuleRow(row({ sourceMinimum: null, sourceCount: 0 }))
    expect(classification.rulesInForce).not.toContain('source_minimum')
    expect(classification.bucket).toBe('clean')
  })

  it('a confirmed minimum with too few distinct outlets is a source breach', () => {
    const classification = classifyWritingRuleRow(row({ sourceMinimum: 2, sourceCount: 1 }))
    expect(classification.bucket).toBe('breach-source_minimum')
    expect(classification.rulesInForce).toContain('source_minimum')
  })

  it('the source rule alone can put an otherwise-unconfirmed row in a bucket', () => {
    const classification = classifyWritingRuleRow(row({
      boundVersion: { constraints: HOUSE_DEFAULT_CONSTRAINTS, provenance: 'house', confirmedAt: null },
      sourceMinimum: 2,
      sourceCount: 3,
      body: OVER_CAP_SENTENCE,
    }))
    // Clean: the caps were never in force for this row, so the over-long sentence is not counted.
    expect(classification.bucket).toBe('clean')
    expect(classification.rulesInForce).toEqual(['source_minimum'])
  })
})

describe('classifyWritingRuleRow — exclusivity', () => {
  it('a row breaching two rules lands in multi-rule-breach and names both', () => {
    const classification = classifyWritingRuleRow(row({
      body: OVER_CAP_SENTENCE,
      sourceMinimum: 2,
      sourceCount: 0,
    }))
    expect(classification.bucket).toBe('multi-rule-breach')
    expect(classification.rulesBreached).toEqual(['sentence_length', 'source_minimum'])
  })

  it('a row breaching both caps is multi-rule, not two single buckets', () => {
    const body = `${OVER_CAP_SENTENCE} One. Two. Three.`
    const classification = classifyWritingRuleRow(row({ body }))
    expect(classification.bucket).toBe('multi-rule-breach')
    expect(classification.rulesBreached).toEqual(['sentence_length', 'paragraph_length'])
  })

  it.each([
    ['non-text', row({ isText: false, body: OVER_CAP_SENTENCE })],
    ['unbindable', row({ boundVersion: null, body: OVER_CAP_SENTENCE })],
    ['unmeasurable-body', row({ body: null })],
    ['unmeasurable-body', row({ body: '   ' })],
  ] as const)('lands in %s', (bucket, input) => {
    expect(classifyWritingRuleRow(input).bucket).toBe(bucket)
  })

  it('a row with no bindable lens version never reaches a breach bucket', () => {
    // Even with a confirmed source minimum: without the version we cannot say what was in force,
    // and inventing a partial answer is what makes a report unarguable-with.
    const classification = classifyWritingRuleRow(row({
      boundVersion: null,
      sourceMinimum: 2,
      sourceCount: 0,
    }))
    expect(classification.bucket).toBe('unbindable')
  })
})

describe('the report measures the string the LIVE counter measures', () => {
  it('excises the Sources footnote before counting', () => {
    // Five numbered outlet lines are one paragraph past a three-sentence cap. The live counter
    // never sees them (it runs before the append); the report has to remove them to agree.
    const footnote = '\n\n---\nSources:\n'
      + [1, 2, 3, 4, 5].map((n) => `${n}. Outlet ${n} — https://www.outlet${n}.com/story`).join('\n')
    const stored = `${CLEAN_BODY}${footnote}`

    expect(classifyWritingRuleRow(row({ body: stored })).bucket).not.toBe('clean')
    expect(classifyWritingRuleRow(row({ body: stripPipelineAdditions(stored) })).bucket).toBe('clean')
  })

  it('excises inlined images before counting', () => {
    const stored = `${CLEAN_BODY}\n\n![A caption that the pipeline inlined after the insert](https://x/y.png)`
    expect(classifyWritingRuleRow(row({ body: stripPipelineAdditions(stored) })).bucket).toBe('clean')
  })
})

describe('assertBucketSum', () => {
  it('passes when every row landed in exactly one bucket', () => {
    const counts = new Map<WritingRuleBucket, number>([['clean', 3], ['unbindable', 2]])
    expect(() => assertBucketSum(counts, 5)).not.toThrow()
  })

  it('THROWS when the parts do not add up to the whole', () => {
    // A silently dropped row is indistinguishable from a rule that never fires.
    const counts = new Map<WritingRuleBucket, number>([['clean', 3]])
    expect(() => assertBucketSum(counts, 5)).toThrow(/does not equal/)
  })

  it('sums over the DECLARED bucket list, so an unlisted bucket fails loudly', () => {
    const counts = new Map<string, number>([['clean', 3], ['a-bucket-nobody-declared', 2]])
    expect(() => assertBucketSum(counts as never, 5)).toThrow(/does not equal/)
    expect(WRITING_RULE_BUCKETS).not.toContain('a-bucket-nobody-declared')
  })
})
