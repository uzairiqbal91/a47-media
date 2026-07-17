/**
 * Tests for the shared effective-marker resolution + tally.
 *
 * The tally feeds the approve dialog, which is the last screen before an AI-written document
 * carries a human's name. Two properties matter most and are pinned here:
 *   - Resolution PRECEDENCE matches the editor's pills (alwaysMarker > saved > default > INFERRED),
 *     because a tally that disagrees with the pills above it is worse than no tally.
 *   - A never-written payload does NOT read as "0 needing attention" — the spec defaults decide.
 *     This is the real-world case: every live client's guideline was approve-ready with 0 confirmed.
 */
import { describe, it, expect } from 'vitest'
import {
  resolveFieldMarker,
  summarizeGuidelineMarkers,
} from '@/lib/clients/editorial-guideline-markers'
import type { FieldDescriptor } from '@/lib/clients/editorial-guideline-schema'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'

const field = (over: Partial<FieldDescriptor> = {}): FieldDescriptor =>
  ({
    key: 'section_1.a',
    label: 'A',
    control: 'single_line_text',
    ...over,
  }) as FieldDescriptor

describe('resolveFieldMarker', () => {
  it('alwaysMarker wins over a saved marker (§13 NEEDS_TECH is sticky)', () => {
    const marker = resolveFieldMarker(
      field({ alwaysMarker: 'NEEDS_TECH', defaultMarker: 'INFERRED' }),
      { fields: { 'section_1.a': { value: 'x', marker: 'confirmed by AM' } } },
    )
    expect(marker).toBe('NEEDS_TECH')
  })

  it('a saved marker wins over the spec default', () => {
    const marker = resolveFieldMarker(
      field({ defaultMarker: 'NEEDS_INTERVIEW' }),
      { fields: { 'section_1.a': { value: 'x', marker: 'confirmed by AM' } } },
    )
    expect(marker).toBe('confirmed by AM')
  })

  it('falls back to the spec default when the field was never written', () => {
    expect(
      resolveFieldMarker(field({ defaultMarker: 'INFERRED_NEEDS_VALIDATION' }), {
        fields: {},
      }),
    ).toBe('INFERRED_NEEDS_VALIDATION')
  })

  it('falls back to INFERRED when there is no default and no saved marker', () => {
    expect(resolveFieldMarker(field(), undefined)).toBe('INFERRED')
  })
})

describe('summarizeGuidelineMarkers', () => {
  const sections = [
    {
      id: 'section_1',
      fields: [
        field({ key: 'section_1.a' }),
        field({ key: 'section_1.b', defaultMarker: 'INFERRED_NEEDS_VALIDATION' }),
        field({ key: 'section_1.c', defaultMarker: 'NEEDS_INTERVIEW' }),
        field({ key: 'section_1.d', alwaysMarker: 'NEEDS_TECH' }),
      ],
    },
    {
      id: 'section_2',
      fields: [
        field({ key: 'section_2.a', defaultMarker: 'DEFAULT_APPLIED' }),
        field({ key: 'section_2.b' }),
      ],
    },
  ]

  it('counts both confirmation markers as one "confirmed" bucket', () => {
    const payload = {
      sections: {
        section_1: {
          fields: {
            'section_1.a': { value: 'x', marker: 'confirmed by AM' },
            'section_1.b': { value: 'y', marker: 'confirmed by interview' },
          },
        },
      },
    } as unknown as EditorialGuidelinePayload

    const s = summarizeGuidelineMarkers(payload, sections)
    // The approver cares that a human vouched, not by which route.
    expect(s.confirmed).toBe(2)
    expect(s.needsValidation).toBe(0)
  })

  it('an entirely unwritten payload reports the spec defaults, not zeroes', () => {
    // The berita ks / Myco / South Era case: nothing confirmed, and the dialog must say so
    // rather than render an all-clear.
    const s = summarizeGuidelineMarkers(
      { sections: {} } as unknown as EditorialGuidelinePayload,
      sections,
    )
    expect(s.confirmed).toBe(0)
    expect(s.needsValidation).toBe(1)
    expect(s.needsInterview).toBe(1)
    expect(s.needsTech).toBe(1)
    expect(s.defaultApplied).toBe(1)
    expect(s.inferred).toBe(2) // the two fields with no default
    expect(s.total).toBe(6)
  })

  it('every field lands in exactly one bucket', () => {
    const s = summarizeGuidelineMarkers(
      { sections: {} } as unknown as EditorialGuidelinePayload,
      sections,
    )
    const bucketed =
      s.confirmed +
      s.needsValidation +
      s.needsInterview +
      s.inferred +
      s.defaultApplied +
      s.needsTech
    expect(bucketed).toBe(s.total)
  })

  it('does not throw on a malformed payload with no sections key', () => {
    // Legacy/partial rows reach this from the DB — the dialog must still open.
    expect(() =>
      summarizeGuidelineMarkers({} as unknown as EditorialGuidelinePayload, sections),
    ).not.toThrow()
  })
})
