/**
 * ENG-471 — a regeneration may ADD and REFRESH, never DELETE.
 *
 * The fixtures are shaped from the real split found on 2026-08-31: a stored guideline of ~122
 * fields across 23 sections (everything generated on or before 2026-08-09) meeting a draft that
 * returns ~23 across 9. Before this, the draft was inserted as the whole document and the
 * difference was silently deleted on seven live workspaces.
 */
import { describe, expect, it } from 'vitest'

import {
  isEmptyGuidelineValue,
  mergeGuidelineOntoStored,
} from '@/lib/clients/guideline-merge'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'

const field = (value: unknown, marker = 'INFERRED') => ({ value, marker })

const payload = (
  sections: Record<string, Record<string, unknown>>,
  extra: Record<string, unknown> = {},
): EditorialGuidelinePayload =>
  ({
    schema_version: 1,
    question_set: null,
    transcript_draft: null,
    last_extraction_at: null,
    ...extra,
    sections: Object.fromEntries(
      Object.entries(sections).map(([id, fields]) => [id, { fields }]),
    ),
  }) as unknown as EditorialGuidelinePayload

const keysOf = (p: EditorialGuidelinePayload): string[] =>
  Object.values(p.sections ?? {}).flatMap((s) => Object.keys(s?.fields ?? {})).sort()

describe('ENG-471 · a regeneration never deletes', () => {
  /** The shape that broke: the stored document says far more than the draft does. */
  const stored = payload({
    section_6: {
      'section_6.max_sentence_length': field('20 words'),
      'section_6.headline_case': field('sentence case'),
    },
    section_14: { 'section_14.escalation_contact_email': field('ops@example.com') },
    appendix_a: { 'appendix_a.story_production_sla': field('4 hours') },
    section_15: { 'section_15.red_lines': field('Never guarantee returns.', 'confirmed by AM') },
  })

  const draft = payload({
    section_15: { 'section_15.red_lines': field('Avoid promising returns.') },
  })

  it('keeps every field the draft never mentioned', () => {
    const { payload: merged, keptFields } = mergeGuidelineOntoStored(stored, draft)

    expect(keysOf(merged)).toEqual([
      'appendix_a.story_production_sla',
      'section_14.escalation_contact_email',
      'section_6.headline_case',
      'section_6.max_sentence_length',
      'section_15.red_lines',
    ].sort())

    // Four stored fields, one drafted — the other three would previously have been deleted.
    expect(keptFields.sort()).toEqual([
      'appendix_a.story_production_sla',
      'section_14.escalation_contact_email',
      'section_6.headline_case',
      'section_6.max_sentence_length',
    ].sort())
  })

  it('keeps whole sections the draft omitted', () => {
    const { payload: merged } = mergeGuidelineOntoStored(stored, draft)
    expect(Object.keys(merged.sections).sort()).toEqual(
      ['appendix_a', 'section_14', 'section_15', 'section_6'].sort(),
    )
  })

  it('still refreshes what the draft DOES cover', () => {
    const { payload: merged } = mergeGuidelineOntoStored(stored, draft)
    expect(merged.sections.section_15.fields['section_15.red_lines']).toEqual(
      field('Avoid promising returns.'),
    )
  })

  it('adds fields the draft introduces', () => {
    const withNew = payload({ section_20: { 'section_20.products': field(['a']) } })
    const { payload: merged } = mergeGuidelineOntoStored(stored, withNew)
    expect(merged.sections.section_20.fields['section_20.products']).toEqual(field(['a']))
    expect(keysOf(merged)).toContain('section_6.max_sentence_length')
  })

  it('a first seed with nothing stored returns the draft untouched', () => {
    const { payload: merged, keptFields } = mergeGuidelineOntoStored(null, draft)
    expect(merged).toBe(draft)
    expect(keptFields).toEqual([])
  })

  it('does not mutate the stored payload it was handed', () => {
    const before = JSON.stringify(stored)
    mergeGuidelineOntoStored(stored, draft)
    expect(JSON.stringify(stored)).toBe(before)
  })
})

describe('ENG-471 · an empty draft value never overwrites a full stored one', () => {
  const stored = payload({
    section_17: {
      'section_17.competitors': field(['Abyan Capital', 'Dawul'], 'INFERRED_NEEDS_VALIDATION'),
    },
    section_9: { 'section_9.attribution_rules': field('Name every source.') },
  })

  it('keeps a populated list when the draft returns []', () => {
    // The real case: a workspace with no stored brand research makes the drafter return `[]`, and
    // `guideline-research.ts` says those findings exist in exactly one place — this document.
    const draft = payload({ section_17: { 'section_17.competitors': field([]) } })
    const { payload: merged, refusedEmptyOverwrites } = mergeGuidelineOntoStored(stored, draft)

    expect(merged.sections.section_17.fields['section_17.competitors']).toEqual(
      field(['Abyan Capital', 'Dawul'], 'INFERRED_NEEDS_VALIDATION'),
    )
    expect(refusedEmptyOverwrites).toContain('section_17.competitors')
  })

  it.each([
    ['an empty string', ''],
    ['whitespace only', '   '],
    ['null', null],
    ['an empty object', {}],
  ])('keeps a populated value when the draft returns %s', (_label, empty) => {
    const draft = payload({ section_9: { 'section_9.attribution_rules': field(empty) } })
    const { payload: merged } = mergeGuidelineOntoStored(stored, draft)
    expect(merged.sections.section_9.fields['section_9.attribution_rules'].value).toBe(
      'Name every source.',
    )
  })

  it('DOES let a real value replace a real value', () => {
    const draft = payload({ section_9: { 'section_9.attribution_rules': field('Cite inline.') } })
    const { payload: merged, refusedEmptyOverwrites } = mergeGuidelineOntoStored(stored, draft)
    expect(merged.sections.section_9.fields['section_9.attribution_rules'].value).toBe('Cite inline.')
    expect(refusedEmptyOverwrites).not.toContain('section_9.attribution_rules')
  })

  it('DOES let an empty draft value fill a field that was already empty', () => {
    const emptyStored = payload({ section_9: { 'section_9.attribution_rules': field('') } })
    const draft = payload({ section_9: { 'section_9.attribution_rules': field('', 'NEEDS_INTERVIEW') } })
    const { payload: merged } = mergeGuidelineOntoStored(emptyStored, draft)
    expect(merged.sections.section_9.fields['section_9.attribution_rules'].marker).toBe(
      'NEEDS_INTERVIEW',
    )
  })
})

describe('ENG-471 · top-level payload keys survive too', () => {
  it('keeps slop_filter and question_set when the draft omits them', () => {
    // These are written by surfaces OTHER than the drafter. `slop_filter` carries a workspace's
    // anti-slop declaration; a draft that says nothing about it must not switch it off.
    const stored = payload(
      { section_1: { 'section_1.editorial_owner': field('Ops') } },
      {
        slop_filter: { disabled: false, declared_patterns: ['em_dash'] },
        question_set: { questions: [{ id: 'q1' }] },
        transcript_draft: 'a pasted transcript',
      },
    )
    const draft = payload({ section_1: { 'section_1.editorial_owner': field('Editorial') } })

    const { payload: merged } = mergeGuidelineOntoStored(stored, draft)

    expect((merged as unknown as Record<string, unknown>).slop_filter).toEqual({
      disabled: false,
      declared_patterns: ['em_dash'],
    })
    expect((merged as unknown as Record<string, unknown>).question_set).toEqual({
      questions: [{ id: 'q1' }],
    })
    expect((merged as unknown as Record<string, unknown>).transcript_draft).toBe(
      'a pasted transcript',
    )
  })

  it('lets the draft set a top-level key that was empty', () => {
    const stored = payload({ section_1: {} }, { last_extraction_at: null })
    const draft = payload({ section_1: {} }, { last_extraction_at: '2026-08-31T00:00:00Z' })
    const { payload: merged } = mergeGuidelineOntoStored(stored, draft)
    expect((merged as unknown as Record<string, unknown>).last_extraction_at).toBe(
      '2026-08-31T00:00:00Z',
    )
  })
})

describe('isEmptyGuidelineValue', () => {
  it.each([
    [null, true],
    [undefined, true],
    ['', true],
    ['  \n ', true],
    [[], true],
    [{}, true],
    ['x', false],
    [['x'], false],
    [{ a: 1 }, false],
    [0, false],
    [false, false],
  ])('%s -> %s', (value, expected) => {
    expect(isEmptyGuidelineValue(value)).toBe(expected)
  })
})
