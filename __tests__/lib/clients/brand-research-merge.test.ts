/**
 * O5 — `mergeDeepResearchIntoGuideline`: the confirmed-respecting merge.
 *
 * Deep research seeds §17.competitors as INFERRED_NEEDS_VALIDATION, but it runs against a live
 * guideline a human may already have corrected — so it must DIFF ON THE STATUS MARKER and never
 * overwrite a `confirmed` field. Empty findings must never blank an existing field.
 *
 * ENG-241 cut this from five written findings to one. Differentiation, category conventions,
 * audience, platform mix and the §19 source union lost their fields, so the assertions here now
 * check that the merge WRITES NOTHING for them — the engine still produces them, and writing them
 * anywhere would only create keys the saver drops. `reportHomelessFindings` logs the waste.
 */
import { describe, it, expect } from 'vitest'
import { mergeDeepResearchIntoGuideline } from '@/lib/clients/guideline-research'
import type { BrandResearchFindings, BrandResearchSource } from '@/lib/clients/brand-research-engine'
import type {
  EditorialGuidelinePayload,
  EditorialGuidelineFieldValueWithMarker,
} from '@/lib/clients/editorial-guideline-types'

const FINDINGS: BrandResearchFindings = {
  competitors: ['Bernama', 'Utusan'],
  differentiation: 'Fastest local political coverage.',
  categoryConventions: ['breaking-first headlines'],
  primaryAudience: 'Malay-speaking urban readers',
  audienceSignals: ['politics', 'crowds'],
  platformMix: ['Facebook', 'TikTok'],
}
const SOURCES: BrandResearchSource[] = [
  { url: 'https://new1.example/a', title: 'A' },
  { url: 'https://new2.example/b', title: 'B' },
]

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
    const { payload: merged } = mergeDeepResearchIntoGuideline(basePayload(), FINDINGS, SOURCES)

    const competitors = field(merged, 'section_17.competitors')
    expect(competitors.value).toEqual(['Bernama', 'Utusan'])
    expect(competitors.marker).toBe('INFERRED_NEEDS_VALIDATION')
  })

  it('writes NOTHING for the findings whose fields ENG-241 deleted', () => {
    // The findings are non-empty on every one of these, so a merge that still wrote them would
    // show up here. This is the assertion that stops the deleted fields being revived by accident
    // through the research path, where the schema's survivor pin would never see them.
    const { payload: merged } = mergeDeepResearchIntoGuideline(basePayload(), FINDINGS, SOURCES)

    expect(Object.keys(merged.sections.section_17.fields)).toEqual(['section_17.competitors'])
    expect(merged.sections.section_18).toBeUndefined()
    expect(merged.sections.section_19).toBeUndefined()
  })

  it('NEVER overwrites a human-confirmed field', () => {
    const confirmed = basePayload({
      'section_17.competitors': { value: ['HandPickedCo'], marker: 'confirmed by AM' },
    })
    const { payload: merged } = mergeDeepResearchIntoGuideline(confirmed, FINDINGS, SOURCES)

    const competitors = field(merged, 'section_17.competitors')
    expect(competitors.value).toEqual(['HandPickedCo'])
    expect(competitors.marker).toBe('confirmed by AM')
  })

  it('also respects "confirmed by interview"', () => {
    const confirmed = basePayload({
      'section_17.competitors': { value: ['InterviewCo'], marker: 'confirmed by interview' },
    })
    const { payload: merged } = mergeDeepResearchIntoGuideline(confirmed, FINDINGS, SOURCES)
    expect(field(merged, 'section_17.competitors').value).toEqual(['InterviewCo'])
    expect(field(merged, 'section_17.competitors').marker).toBe('confirmed by interview')
  })

  it('empty findings never blank an existing field', () => {
    const empty: BrandResearchFindings = {
      competitors: [],
      differentiation: '',
      categoryConventions: [],
      primaryAudience: '',
      audienceSignals: [],
      platformMix: [],
    }
    const before = basePayload({
      'section_17.competitors': { value: ['KeepMe'], marker: 'INFERRED' },
    })
    const { payload: merged } = mergeDeepResearchIntoGuideline(before, empty, [])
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
   * on a byte-identical payload — lighting "Edited since approval" and asking a human to re-approve
   * a zero-byte diff. These pin the distinction that stops it.
   */
  describe('wroteFields — the caller must be able to tell a no-op merge from a real one', () => {
    const EMPTY_FINDINGS: BrandResearchFindings = {
      competitors: [],
      differentiation: '',
      categoryConventions: [],
      primaryAudience: '',
      audienceSignals: [],
      platformMix: [],
    }

    it('reports the field it wrote', () => {
      const { wroteFields } = mergeDeepResearchIntoGuideline(basePayload(), FINDINGS, SOURCES)
      expect(wroteFields).toEqual(['section_17.competitors'])
    })

    it('is EMPTY when the sweep found no competitors', () => {
      const { wroteFields } = mergeDeepResearchIntoGuideline(
        basePayload(),
        EMPTY_FINDINGS,
        SOURCES,
      )
      expect(wroteFields).toEqual([])
    })

    it('is EMPTY when §17 is already human-confirmed — the steady state after one review', () => {
      const confirmed = basePayload({
        'section_17.competitors': { value: ['HandPickedCo'], marker: 'confirmed by AM' },
      })
      const { wroteFields } = mergeDeepResearchIntoGuideline(confirmed, FINDINGS, SOURCES)
      expect(wroteFields).toEqual([])
    })

    it('sources alone are NOT a write — they used to be, via §19, and that is the trap', () => {
      // A sweep always returns sources. If sources counted as a write the empty case above could
      // never be reached, and every run would bump the version again.
      const { wroteFields } = mergeDeepResearchIntoGuideline(
        basePayload(),
        EMPTY_FINDINGS,
        SOURCES,
      )
      expect(SOURCES.length).toBeGreaterThan(0)
      expect(wroteFields).toEqual([])
    })
  })
})
