/**
 * Tests for `src/lib/clients/editorial-guideline-schema.ts` (U2).
 *
 * Coverage:
 *   - structural assertions on EDITORIAL_GUIDELINE_SECTION_SPEC: count, IDs,
 *     numbers, field-key uniqueness
 *   - per-section-kind invariants: §1 read-only metadata, §13 NEEDS_TECH
 *     sticky, appendices A–D read-only
 *   - transitionMarkerOnEdit: every (currentMarker × editSource) combo,
 *     plus the NEEDS_TECH stickiness rule
 */
import { describe, it, expect } from 'vitest'
import {
  EDITORIAL_GUIDELINE_SECTION_SPEC,
  transitionMarkerOnEdit,
} from '@/lib/clients/editorial-guideline-schema'
import type { StatusMarker } from '@/types/database'

// ────────────────────────────────────────────────────────────
// Structural assertions
// ────────────────────────────────────────────────────────────

describe('EDITORIAL_GUIDELINE_SECTION_SPEC — structure', () => {
  it('covers 19 sections + 4 appendices (length === 23)', () => {
    // 15 original + §16–§19, the brand-research sections (U17). Adding them cost NO migration:
    // the spec is a ReadonlyArray in code and the payload is jsonb. That property is exactly
    // why this document was worth reviving rather than replacing.
    expect(EDITORIAL_GUIDELINE_SECTION_SPEC).toHaveLength(23)
  })

  it('has unique section IDs', () => {
    const ids = EDITORIAL_GUIDELINE_SECTION_SPEC.map((s) => s.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('contains section numbers 1 through 19 and appendices A through D', () => {
    const numbers = EDITORIAL_GUIDELINE_SECTION_SPEC.map((s) => s.number)
    for (let i = 1; i <= 19; i += 1) {
      expect(numbers).toContain(String(i))
    }
    for (const letter of ['A', 'B', 'C', 'D']) {
      expect(numbers).toContain(letter)
    }
  })

  it('keeps the appendices last, so the rendered document still reads in order', () => {
    const ids = EDITORIAL_GUIDELINE_SECTION_SPEC.map((s) => s.id)
    expect(ids.indexOf('section_19')).toBeLessThan(ids.indexOf('appendix_a'))
  })

  it('has no field-key collisions across sections', () => {
    const allKeys: string[] = []
    for (const section of EDITORIAL_GUIDELINE_SECTION_SPEC) {
      for (const field of section.fields) {
        allKeys.push(field.key)
      }
    }
    expect(new Set(allKeys).size).toBe(allKeys.length)
  })

  it('every field key is dot-prefixed by its section id', () => {
    for (const section of EDITORIAL_GUIDELINE_SECTION_SPEC) {
      for (const field of section.fields) {
        expect(field.key.startsWith(`${section.id}.`)).toBe(true)
      }
    }
  })
})

// ────────────────────────────────────────────────────────────
// Section-specific invariants
// ────────────────────────────────────────────────────────────

describe('EDITORIAL_GUIDELINE_SECTION_SPEC — section-specific rules', () => {
  it('§1 is editable client-identity metadata with single_line_text fields', () => {
    // §1 is seeded from client_workspaces but must be AM-correctable by hand,
    // so every field is an editable single_line_text control (not read-only).
    const section1 = EDITORIAL_GUIDELINE_SECTION_SPEC.find((s) => s.id === 'section_1')
    expect(section1).toBeDefined()
    expect(section1!.kind).toBe('editable')
    for (const field of section1!.fields) {
      expect(field.control).toBe('single_line_text')
    }
  })

  it('§13 fields all carry alwaysMarker NEEDS_TECH and control needs_tech_only', () => {
    const section13 = EDITORIAL_GUIDELINE_SECTION_SPEC.find((s) => s.id === 'section_13')
    expect(section13).toBeDefined()
    expect(section13!.kind).toBe('needs_tech_section')
    for (const field of section13!.fields) {
      expect(field.control).toBe('needs_tech_only')
      expect(field.alwaysMarker).toBe('NEEDS_TECH')
    }
  })

  it('appendices A–D are kind "appendix" with only read_only_static fields', () => {
    const appendixIds = ['appendix_a', 'appendix_b', 'appendix_c', 'appendix_d']
    for (const id of appendixIds) {
      const appendix = EDITORIAL_GUIDELINE_SECTION_SPEC.find((s) => s.id === id)
      expect(appendix).toBeDefined()
      expect(appendix!.kind).toBe('appendix')
      for (const field of appendix!.fields) {
        expect(field.control).toBe('read_only_static')
      }
    }
  })

  it('select / multi_select fields always declare selectOptions', () => {
    for (const section of EDITORIAL_GUIDELINE_SECTION_SPEC) {
      for (const field of section.fields) {
        if (field.control === 'select' || field.control === 'multi_select') {
          expect(field.selectOptions).toBeDefined()
          expect(field.selectOptions!.length).toBeGreaterThan(0)
        }
      }
    }
  })
})

// ────────────────────────────────────────────────────────────
// transitionMarkerOnEdit — full table
// ────────────────────────────────────────────────────────────

describe('transitionMarkerOnEdit — am_inline source', () => {
  const cases: Array<{ from: StatusMarker; to: StatusMarker }> = [
    { from: 'INFERRED', to: 'confirmed by AM' },
    { from: 'INFERRED_NEEDS_VALIDATION', to: 'confirmed by AM' },
    { from: 'DEFAULT_APPLIED', to: 'confirmed by AM' },
    { from: 'NEEDS_INTERVIEW', to: 'confirmed by AM' },
    { from: 'NEEDS_TECH', to: 'NEEDS_TECH' },
    { from: 'confirmed by interview', to: 'confirmed by AM' },
    { from: 'confirmed by AM', to: 'confirmed by AM' },
  ]

  for (const { from, to } of cases) {
    it(`transitions ${from} -> ${to} on am_inline edit`, () => {
      expect(transitionMarkerOnEdit(from, 'am_inline')).toBe(to)
    })
  }
})

describe('transitionMarkerOnEdit — extractor source', () => {
  const cases: Array<{ from: StatusMarker; to: StatusMarker }> = [
    { from: 'INFERRED', to: 'confirmed by interview' },
    { from: 'INFERRED_NEEDS_VALIDATION', to: 'confirmed by interview' },
    { from: 'DEFAULT_APPLIED', to: 'confirmed by interview' },
    { from: 'NEEDS_INTERVIEW', to: 'confirmed by interview' },
    { from: 'NEEDS_TECH', to: 'NEEDS_TECH' },
    { from: 'confirmed by interview', to: 'confirmed by interview' },
    { from: 'confirmed by AM', to: 'confirmed by interview' },
  ]

  for (const { from, to } of cases) {
    it(`transitions ${from} -> ${to} on extractor edit`, () => {
      expect(transitionMarkerOnEdit(from, 'extractor')).toBe(to)
    })
  }
})

describe('transitionMarkerOnEdit — NEEDS_TECH stickiness', () => {
  it('keeps NEEDS_TECH under am_inline', () => {
    expect(transitionMarkerOnEdit('NEEDS_TECH', 'am_inline')).toBe('NEEDS_TECH')
  })

  it('keeps NEEDS_TECH under extractor', () => {
    expect(transitionMarkerOnEdit('NEEDS_TECH', 'extractor')).toBe('NEEDS_TECH')
  })
})
