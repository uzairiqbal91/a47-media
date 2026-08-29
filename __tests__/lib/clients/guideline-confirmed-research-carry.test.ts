/**
 * ENG-421 U3 / KTD5 (R14, AE4) — a full regeneration keeps what a human confirmed.
 *
 * A lens save rewrites the whole rulebook from the lens (KD4), which is what stops voice and rules
 * drifting apart. But `brand_research_runs` stores sources and cost, NOT findings — so a competitor
 * list an operator paid a deep-research pass for, then read, corrected and confirmed, exists in
 * exactly one place: the previous guideline version. Regenerating over it destroys it with nothing
 * to restore it from.
 *
 * The rule is the marker, not the field: `INFERRED_NEEDS_VALIDATION` is the model's guess and is
 * replaced by the new model's guess, as it should be.
 */
import { describe, it, expect } from 'vitest'
import { carryConfirmedResearchFields } from '@/lib/clients/guideline-research'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'

function payload(
  fields: Record<string, { value: unknown; marker: string }>,
  extras: Record<string, unknown> = {},
): EditorialGuidelinePayload {
  const sections: Record<string, { fields: Record<string, unknown> }> = {}
  for (const [key, field] of Object.entries(fields)) {
    const section = key.split('.')[0]!
    sections[section] = { fields: { ...(sections[section]?.fields ?? {}), [key]: field } }
  }
  return { ...extras, sections } as unknown as EditorialGuidelinePayload
}

const read = (p: EditorialGuidelinePayload, key: string) =>
  p.sections?.[key.split('.')[0]!]?.fields?.[key]

describe('carryConfirmedResearchFields', () => {
  it('AE4: a human-confirmed competitor list survives a full regeneration', () => {
    const previous = payload({
      'section_17.competitors': { value: ['Gulf News', 'The National'], marker: 'confirmed by AM' },
    })
    const fresh = payload({
      'section_17.competitors': { value: [], marker: 'INFERRED_NEEDS_VALIDATION' },
    })

    const { payload: merged, carriedFields } = carryConfirmedResearchFields(previous, fresh)

    expect(read(merged, 'section_17.competitors')).toEqual({
      value: ['Gulf News', 'The National'],
      marker: 'confirmed by AM',
    })
    expect(carriedFields).toEqual(['section_17.competitors'])
  })

  it('carries the MARKER with the value, not just the value', () => {
    // A confirmed fact arriving back as "confirm me" would ask the operator to redo work they
    // already did, on every single lens edit.
    const previous = payload({
      'section_20.key_people': { value: ['A. Teow, CEO'], marker: 'confirmed by interview' },
    })
    const fresh = payload({
      'section_20.key_people': { value: [], marker: 'INFERRED_NEEDS_VALIDATION' },
    })

    const { payload: merged } = carryConfirmedResearchFields(previous, fresh)

    expect(read(merged, 'section_20.key_people')?.marker).toBe('confirmed by interview')
  })

  it('does NOT carry a field the model merely guessed last time', () => {
    const previous = payload({
      'section_17.competitors': { value: ['a stale guess'], marker: 'INFERRED_NEEDS_VALIDATION' },
    })
    const fresh = payload({
      'section_17.competitors': { value: ['a fresh guess'], marker: 'INFERRED_NEEDS_VALIDATION' },
    })

    const { payload: merged, carriedFields } = carryConfirmedResearchFields(previous, fresh)

    expect(read(merged, 'section_17.competitors')?.value).toEqual(['a fresh guess'])
    expect(carriedFields).toEqual([])
  })

  it('carries every company-facts field independently', () => {
    const previous = payload({
      'section_20.products': { value: ['Wealth'], marker: 'confirmed by AM' },
      'section_20.history': { value: 'Founded 2019', marker: 'INFERRED_NEEDS_VALIDATION' },
      'section_20.milestones': { value: ['IPO'], marker: 'confirmed by AM' },
    })
    const fresh = payload({
      'section_20.products': { value: [], marker: 'INFERRED_NEEDS_VALIDATION' },
      'section_20.history': { value: 'Founded 2020', marker: 'INFERRED_NEEDS_VALIDATION' },
      'section_20.milestones': { value: [], marker: 'INFERRED_NEEDS_VALIDATION' },
    })

    const { payload: merged, carriedFields } = carryConfirmedResearchFields(previous, fresh)

    expect(read(merged, 'section_20.products')?.value).toEqual(['Wealth'])
    expect(read(merged, 'section_20.milestones')?.value).toEqual(['IPO'])
    // Unconfirmed, so the fresh draft wins — including the corrected founding year.
    expect(read(merged, 'section_20.history')?.value).toBe('Founded 2020')
    expect(carriedFields.sort()).toEqual(['section_20.milestones', 'section_20.products'])
  })

  it('does not carry confirmed VOICE prose — that is the decision, not an oversight', () => {
    // KD4: voice-prose hand-edits do not survive a regeneration. Widening the carry to every
    // confirmed field would quietly turn "a lens save regenerates the rulebook" into "a lens save
    // regenerates the parts nobody has looked at".
    const previous = payload({
      'section_01.voice': { value: 'A hand-written house voice.', marker: 'confirmed by AM' },
    })
    const fresh = payload({
      'section_01.voice': { value: 'Regenerated from the new lens.', marker: 'INFERRED' },
    })

    const { payload: merged, carriedFields } = carryConfirmedResearchFields(previous, fresh)

    expect(read(merged, 'section_01.voice')?.value).toBe('Regenerated from the new lens.')
    expect(carriedFields).toEqual([])
  })

  it('is a no-op on the first seed, when there is no previous version', () => {
    const fresh = payload({
      'section_17.competitors': { value: [], marker: 'INFERRED_NEEDS_VALIDATION' },
    })

    const { payload: merged, carriedFields } = carryConfirmedResearchFields(null, fresh)

    expect(merged).toBe(fresh)
    expect(carriedFields).toEqual([])
  })

  it('leaves every non-research section of the fresh draft untouched', () => {
    const previous = payload({
      'section_17.competitors': { value: ['Kept'], marker: 'confirmed by AM' },
      'section_03.tone': { value: 'old tone', marker: 'confirmed by AM' },
    })
    const fresh = payload(
      {
        'section_17.competitors': { value: [], marker: 'INFERRED_NEEDS_VALIDATION' },
        'section_03.tone': { value: 'new tone', marker: 'INFERRED' },
      },
      { meta: { version: 4 } },
    )

    const { payload: merged } = carryConfirmedResearchFields(previous, fresh)

    expect(read(merged, 'section_03.tone')?.value).toBe('new tone')
    expect((merged as unknown as { meta: { version: number } }).meta).toEqual({ version: 4 })
  })
})
