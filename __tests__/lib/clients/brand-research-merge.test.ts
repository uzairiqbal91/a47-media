/**
 * O5 — `mergeDeepResearchIntoGuideline`: the confirmed-respecting merge.
 *
 * Deep research seeds §17/§18/§19 as INFERRED_NEEDS_VALIDATION / INFERRED, but it runs against a
 * live guideline a human may already have corrected — so it must DIFF ON THE STATUS MARKER and
 * never overwrite a `confirmed` field. Empty findings must never blank an existing field.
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
      section_18: { fields: {} },
      section_19: {
        fields: {
          'section_19.sources': { value: ['https://old.example/x'], marker: 'DEFAULT_APPLIED' },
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
  it('seeds §17/§18 as INFERRED_NEEDS_VALIDATION and unions §19 sources', () => {
    const merged = mergeDeepResearchIntoGuideline(basePayload(), FINDINGS, SOURCES)

    const competitors = field(merged, 'section_17.competitors')
    expect(competitors.value).toEqual(['Bernama', 'Utusan'])
    expect(competitors.marker).toBe('INFERRED_NEEDS_VALIDATION')

    expect(field(merged, 'section_17.differentiation').marker).toBe('INFERRED_NEEDS_VALIDATION')
    expect(field(merged, 'section_18.primary_audience').value).toBe('Malay-speaking urban readers')
    expect(field(merged, 'section_18.primary_audience').marker).toBe('INFERRED_NEEDS_VALIDATION')

    // Signals/conventions inform (plain INFERRED).
    expect(field(merged, 'section_18.audience_signals').marker).toBe('INFERRED')
    expect(field(merged, 'section_17.category_conventions').marker).toBe('INFERRED')

    // §19 sources = union of the old and the new URLs.
    expect(field(merged, 'section_19.sources').value).toEqual([
      'https://old.example/x',
      'https://new1.example/a',
      'https://new2.example/b',
    ])
  })

  it('NEVER overwrites a human-confirmed field', () => {
    const confirmed = basePayload({
      'section_17.competitors': { value: ['HandPickedCo'], marker: 'confirmed by AM' },
    })
    const merged = mergeDeepResearchIntoGuideline(confirmed, FINDINGS, SOURCES)

    const competitors = field(merged, 'section_17.competitors')
    expect(competitors.value).toEqual(['HandPickedCo'])
    expect(competitors.marker).toBe('confirmed by AM')
    // …but a NON-confirmed sibling field still gets seeded.
    expect(field(merged, 'section_18.primary_audience').marker).toBe('INFERRED_NEEDS_VALIDATION')
  })

  it('also respects "confirmed by interview"', () => {
    const confirmed = basePayload({
      'section_17.competitors': { value: ['InterviewCo'], marker: 'confirmed by interview' },
    })
    const merged = mergeDeepResearchIntoGuideline(confirmed, FINDINGS, SOURCES)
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
    const merged = mergeDeepResearchIntoGuideline(before, empty, [])
    expect(field(merged, 'section_17.competitors').value).toEqual(['KeepMe'])
    expect(field(merged, 'section_17.competitors').marker).toBe('INFERRED')
  })
})
