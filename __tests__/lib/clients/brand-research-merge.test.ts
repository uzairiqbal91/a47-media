/**
 * O5 — `mergeDeepResearchIntoGuideline`: the confirmed-respecting merge.
 *
 * Deep research seeds §17.competitors as INFERRED_NEEDS_VALIDATION, but it runs against a live
 * guideline a human may already have corrected — so it must DIFF ON THE STATUS MARKER and never
 * overwrite a `confirmed` field. Empty findings must never blank an existing field.
 *
 * ENG-241 cut this from five written findings to one. Differentiation, category conventions,
 * audience, platform mix and the §19 source union lost their fields, so the assertions here check
 * that the merge WRITES NOTHING for them.
 *
 * ENG-421 U11 (R17a) added the second: how those competitors publish. It obeys the same three
 * rules — marker diff, never blank on empty, never clobber a confirmation — which is why it is
 * asserted alongside rather than in a suite of its own.
 */
import { describe, it, expect } from 'vitest'
import { mergeDeepResearchIntoGuideline } from '@/lib/clients/guideline-research'
import type { BrandResearchFindings } from '@/lib/clients/brand-research-engine'
import type {
  EditorialGuidelinePayload,
  EditorialGuidelineFieldValueWithMarker,
} from '@/lib/clients/editorial-guideline-types'

const FINDINGS: BrandResearchFindings = {
  competitors: ['Bernama', 'Utusan'],
  competitorPatterns: ['Bernama — daily wire copy, few explainers'],
}
function basePayload(
  overrides: Record<string, EditorialGuidelineFieldValueWithMarker> = {},
): EditorialGuidelinePayload {
  return {
    schema_version: 1,
    sections: {
      section_17: {
        fields: {
          'section_17.competitors': { value: [], marker: 'NEEDS_INTERVIEW' },
          ...overrides,
        },
      },
    },
    question_set: null,
    transcript_draft: null,
    last_extraction_at: null,
  }
}

function field(p: EditorialGuidelinePayload, key: string): EditorialGuidelineFieldValueWithMarker {
  const sec = key.split('.')[0]
  return p.sections[sec].fields[key]
}

describe('mergeDeepResearchIntoGuideline', () => {
  it('seeds §17.competitors as INFERRED_NEEDS_VALIDATION', () => {
    const { payload: merged } = mergeDeepResearchIntoGuideline(basePayload(), FINDINGS)

    const competitors = field(merged, 'section_17.competitors')
    expect(competitors.value).toEqual(['Bernama', 'Utusan'])
    expect(competitors.marker).toBe('INFERRED_NEEDS_VALIDATION')
  })

  it('writes NOTHING for the findings whose fields ENG-241 deleted', () => {
    // The findings are non-empty on every one of these, so a merge that still wrote them would
    // show up here. This is the assertion that stops the deleted fields being revived by accident
    // through the research path, where the schema's survivor pin would never see them.
    const { payload: merged } = mergeDeepResearchIntoGuideline(basePayload(), FINDINGS)

    expect(Object.keys(merged.sections.section_17.fields).sort()).toEqual([
      'section_17.competitor_patterns',
      'section_17.competitors',
    ])
    expect(merged.sections.section_18).toBeUndefined()
    expect(merged.sections.section_19).toBeUndefined()
  })

  it('seeds §17.competitor_patterns as INFERRED_NEEDS_VALIDATION (R17a)', () => {
    const { payload: merged } = mergeDeepResearchIntoGuideline(basePayload(), FINDINGS)

    const patterns = field(merged, 'section_17.competitor_patterns')
    expect(patterns.value).toEqual(['Bernama — daily wire copy, few explainers'])
    expect(patterns.marker).toBe('INFERRED_NEEDS_VALIDATION')
  })

  it('never clobbers a CONFIRMED publishing-pattern list', () => {
    const confirmed = basePayload({
      'section_17.competitor_patterns': {
        value: ['Checked by hand'],
        marker: 'confirmed by AM',
      },
    })

    const { payload: merged, wroteFields } = mergeDeepResearchIntoGuideline(confirmed, FINDINGS)

    expect(field(merged, 'section_17.competitor_patterns').value).toEqual(['Checked by hand'])
    expect(wroteFields).toEqual(['section_17.competitors'])
  })

  it('an empty pattern sweep never blanks an existing list', () => {
    const existing = basePayload({
      'section_17.competitor_patterns': {
        value: ['Something previously found'],
        marker: 'INFERRED_NEEDS_VALIDATION',
      },
    })

    const { payload: merged } = mergeDeepResearchIntoGuideline(existing, {
      competitors: [],
      competitorPatterns: [],
    })

    expect(field(merged, 'section_17.competitor_patterns').value).toEqual([
      'Something previously found',
    ])
  })

  it('NEVER overwrites a human-confirmed field', () => {
    const confirmed = basePayload({
      'section_17.competitors': { value: ['HandPickedCo'], marker: 'confirmed by AM' },
    })
    const { payload: merged } = mergeDeepResearchIntoGuideline(confirmed, FINDINGS)

    const competitors = field(merged, 'section_17.competitors')
    expect(competitors.value).toEqual(['HandPickedCo'])
    expect(competitors.marker).toBe('confirmed by AM')
  })

  it('also respects "confirmed by interview"', () => {
    const confirmed = basePayload({
      'section_17.competitors': { value: ['InterviewCo'], marker: 'confirmed by interview' },
    })
    const { payload: merged } = mergeDeepResearchIntoGuideline(confirmed, FINDINGS)
    expect(field(merged, 'section_17.competitors').value).toEqual(['InterviewCo'])
    expect(field(merged, 'section_17.competitors').marker).toBe('confirmed by interview')
  })

  it('empty findings never blank an existing field', () => {
    const empty: BrandResearchFindings = { competitors: [], competitorPatterns: [] }
    const before = basePayload({
      'section_17.competitors': { value: ['KeepMe'], marker: 'INFERRED' },
    })
    const { payload: merged } = mergeDeepResearchIntoGuideline(before, empty)
    expect(field(merged, 'section_17.competitors').value).toEqual(['KeepMe'])
    expect(field(merged, 'section_17.competitors').marker).toBe('INFERRED')
  })

  /**
   * `wroteFields` is what the route branches on to decide whether to touch the row at all.
   *
   * Before ENG-241 the merge had an unconditional §19 provenance write, so "the merge returned"
   * and "the payload changed" were the same statement and the caller could bump `version` on a
   * successful CAS alone. Narrowing to one finding broke that silently: both remaining guards
   * decline in ordinary operation, and the route then bumped `version` past `version_at_approval`
   * on a byte-identical payload — lighting "Recent changes are awaiting approval" and asking a human to re-approve
   * a zero-byte diff. These pin the distinction that stops it.
   */
  describe('wroteFields — the caller must be able to tell a no-op merge from a real one', () => {
    const EMPTY_FINDINGS: BrandResearchFindings = { competitors: [], competitorPatterns: [] }

    it('reports every field it wrote', () => {
      const { wroteFields } = mergeDeepResearchIntoGuideline(basePayload(), FINDINGS)
      expect(wroteFields).toEqual(['section_17.competitors', 'section_17.competitor_patterns'])
    })

    it('is EMPTY when the sweep found no competitors', () => {
      const { wroteFields } = mergeDeepResearchIntoGuideline(basePayload(), EMPTY_FINDINGS)
      expect(wroteFields).toEqual([])
    })

    it('is EMPTY when ALL of §17 is already human-confirmed — the steady state after one review', () => {
      // Both fields, deliberately. Confirming only the competitor list still leaves a real write
      // for the patterns, and reporting that as a no-op would skip a row update that should happen.
      const confirmed = basePayload({
        'section_17.competitors': { value: ['HandPickedCo'], marker: 'confirmed by AM' },
        'section_17.competitor_patterns': { value: ['Checked'], marker: 'confirmed by AM' },
      })
      const { wroteFields } = mergeDeepResearchIntoGuideline(confirmed, FINDINGS)
      expect(wroteFields).toEqual([])
    })

    // There is no longer a test for "sources alone are not a write". §19's provenance write was the
    // reason a sweep with no competitors still changed the payload, and that trap is now closed at
    // the TYPE level: `mergeDeepResearchIntoGuideline` does not take sources. A test asserting it
    // could only restate the signature, so the compiler holds this one.
  })
})
