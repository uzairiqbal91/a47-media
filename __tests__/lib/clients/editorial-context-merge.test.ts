/**
 * ENG-477 — merging the §9 / §14 sweep into a guideline.
 *
 * Andre chose the overwrite rule explicitly: *"only fill blanks and re-fill its own guesses."* So
 * the load-bearing assertions are the two refusals — a human-confirmed field is never clobbered,
 * and an empty sweep never blanks one — because those are what make the button safe to press twice
 * in front of a client.
 *
 * The third is `CARRIED_RESEARCH_FIELDS`. Leg 1 of the Refresh rebuilds the rulebook from the lens
 * BEFORE this merge runs, so a researched field missing from that list is silently blanked on every
 * subsequent click — a confirmation an operator made by hand, destroyed by the next press of the
 * same button.
 */
import { describe, it, expect } from 'vitest'

import {
  mergeEditorialContextIntoGuideline,
  CARRIED_RESEARCH_FIELDS,
} from '@/lib/clients/guideline-research'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'
import type { EditorialContextFindings } from '@/lib/clients/editorial-context-engine'

const FINDINGS: EditorialContextFindings = {
  tierOneSources: [
    { outlet: 'Gulf News', sourceUrl: 'https://example.com/a' },
    { outlet: 'WAM', sourceUrl: 'https://example.com/b' },
  ],
  reviewNamedEntities: ['The regulator', 'The founder'],
  reviewKeywords: ['lawsuit', 'investigation'],
}

const EMPTY: EditorialContextFindings = {
  tierOneSources: [],
  reviewNamedEntities: [],
  reviewKeywords: [],
}

function payloadWith(
  fields: Record<string, { value: unknown; marker: string }> = {},
): EditorialGuidelinePayload {
  const sections: Record<string, { fields: Record<string, unknown> }> = {}
  for (const [key, field] of Object.entries(fields)) {
    const section = key.split('.')[0]
    sections[section] = { fields: { ...(sections[section]?.fields ?? {}), [key]: field } }
  }
  return { sections } as unknown as EditorialGuidelinePayload
}

function fieldAt(payload: EditorialGuidelinePayload, key: string) {
  return (payload.sections as Record<string, { fields?: Record<string, { value: unknown; marker: string }> }>)[
    key.split('.')[0]
  ]?.fields?.[key]
}

describe('what it writes', () => {
  it('fills §9 as a plain list of outlet names', () => {
    // `region_specific_tier1_sources` is a free_text control, and the schema's own helper text tells
    // the operator to CUT what does not belong. A newline list is the shape that invites cutting.
    const { payload } = mergeEditorialContextIntoGuideline(payloadWith(), FINDINGS)

    expect(fieldAt(payload, 'section_9.region_specific_tier1_sources')?.value).toBe(
      'Gulf News\nWAM',
    )
  })

  it('fills §14 as string lists', () => {
    const { payload } = mergeEditorialContextIntoGuideline(payloadWith(), FINDINGS)

    expect(fieldAt(payload, 'section_14.review_named_entities')?.value).toEqual([
      'The regulator',
      'The founder',
    ])
    expect(fieldAt(payload, 'section_14.review_keywords')?.value).toEqual([
      'lawsuit',
      'investigation',
    ])
  })

  it('marks everything NEEDS VALIDATION — nothing lands confirmed', () => {
    // The engine has no branch that writes any other marker, and neither does this. A researched
    // field reaching a writer without a human is the failure the whole confirm flow exists to stop.
    const { payload, wroteFields } = mergeEditorialContextIntoGuideline(payloadWith(), FINDINGS)

    for (const key of wroteFields) {
      expect(fieldAt(payload, key)?.marker, key).toBe('INFERRED_NEEDS_VALIDATION')
    }
    expect(wroteFields).toHaveLength(3)
  })

  it('re-fills its OWN previous guess', () => {
    // Andre's rule, the permissive half: an unconfirmed field is the last model's guess and gets
    // replaced by this one's.
    const stale = payloadWith({
      'section_14.review_keywords': { value: ['old guess'], marker: 'INFERRED_NEEDS_VALIDATION' },
    })

    const { payload } = mergeEditorialContextIntoGuideline(stale, FINDINGS)

    expect(fieldAt(payload, 'section_14.review_keywords')?.value).toEqual([
      'lawsuit',
      'investigation',
    ])
  })
})

describe('what it refuses to touch', () => {
  it('NEVER clobbers a field a human confirmed', () => {
    const confirmed = payloadWith({
      'section_9.region_specific_tier1_sources': {
        value: 'Only the two outlets we actually trust',
        marker: 'confirmed by AM',
      },
    })

    const { payload, wroteFields } = mergeEditorialContextIntoGuideline(confirmed, FINDINGS)

    expect(fieldAt(payload, 'section_9.region_specific_tier1_sources')?.value).toBe(
      'Only the two outlets we actually trust',
    )
    expect(wroteFields).not.toContain('section_9.region_specific_tier1_sources')
  })

  it('NEVER blanks an existing value on a sweep that found nothing', () => {
    // A quiet sweep is not evidence that the previous answer was wrong.
    const existing = payloadWith({
      'section_14.review_keywords': { value: ['lawsuit'], marker: 'INFERRED_NEEDS_VALIDATION' },
    })

    const { payload, wroteFields } = mergeEditorialContextIntoGuideline(existing, EMPTY)

    expect(fieldAt(payload, 'section_14.review_keywords')?.value).toEqual(['lawsuit'])
    expect(wroteFields).toEqual([])
  })

  it('leaves the rest of the guideline alone', () => {
    // §15 especially: it is the enforcement surface, and nothing in this sweep may reach it.
    const other = payloadWith({
      'section_15.red_lines': { value: ['no paid coverage'], marker: 'confirmed by AM' },
    })

    const { payload } = mergeEditorialContextIntoGuideline(other, FINDINGS)

    expect(fieldAt(payload, 'section_15.red_lines')?.value).toEqual(['no paid coverage'])
  })
})

describe('the carry-forward list', () => {
  it('carries every field this merge can write', () => {
    // The set-level assertion, because the failure is a set-level one: a field written here but
    // missing from the carry list is destroyed by leg 1 of the NEXT Refresh, silently.
    const { wroteFields } = mergeEditorialContextIntoGuideline(payloadWith(), FINDINGS)

    for (const key of wroteFields) {
      expect(CARRIED_RESEARCH_FIELDS as readonly string[], key).toContain(key)
    }
  })
})
