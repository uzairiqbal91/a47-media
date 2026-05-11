/**
 * Tests for `src/lib/clients/editorial-guideline-validator.ts` (U3).
 *
 * Pure structural shape check — no DB, no async, no I/O. We assert:
 *   - well-formed payload passes
 *   - missing section → reported in `missing`
 *   - missing field key → reported in `missing`
 *   - wrong value shape → reported in `typeMismatches`
 *   - extra fields → reported in `extra` but payload still valid
 *   - schema_version != 1 → invalid
 *   - select with not-in-options value → typeMismatch
 *   - multi_string_list with non-string entries → typeMismatch
 *
 * The validator's spec arg is optional; we pass a tiny synthetic spec to
 * keep each test focused on the rule under examination.
 */
import { describe, it, expect } from 'vitest'
import {
  validateGuidelinePayload,
  type ValidatorResult,
} from '@/lib/clients/editorial-guideline-validator'
import type { SectionDescriptor } from '@/lib/clients/editorial-guideline-schema'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '@/lib/clients/editorial-guideline-schema'

const TINY_SPEC: ReadonlyArray<SectionDescriptor> = [
  {
    id: 'section_demo',
    number: '1',
    title: 'Demo',
    kind: 'editable',
    fields: [
      { key: 'section_demo.text', label: 'Text', control: 'single_line_text' },
      { key: 'section_demo.list', label: 'List', control: 'multi_string_list' },
      { key: 'section_demo.count', label: 'Count', control: 'number' },
      {
        key: 'section_demo.pick',
        label: 'Pick',
        control: 'select',
        selectOptions: [
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B' },
        ],
      },
      {
        key: 'section_demo.checks',
        label: 'Checks',
        control: 'multi_select',
        selectOptions: [
          { value: 'x', label: 'X' },
          { value: 'y', label: 'Y' },
        ],
      },
    ],
  },
]

function wellFormed(): unknown {
  return {
    schema_version: 1,
    sections: {
      section_demo: {
        fields: {
          'section_demo.text': { value: 'hi', marker: 'INFERRED' },
          'section_demo.list': { value: ['a', 'b'], marker: 'INFERRED' },
          'section_demo.count': { value: 12, marker: 'INFERRED' },
          'section_demo.pick': { value: 'a', marker: 'INFERRED' },
          'section_demo.checks': { value: ['x', 'y'], marker: 'INFERRED' },
        },
      },
    },
    question_set: null,
    transcript_draft: null,
    last_extraction_at: null,
  }
}

describe('validateGuidelinePayload', () => {
  it('returns valid: true on a well-formed payload', () => {
    const result = validateGuidelinePayload(wellFormed(), TINY_SPEC)
    expect(result).toEqual({ valid: true })
  })

  it('reports the section id when an entire section is missing', () => {
    const result = validateGuidelinePayload(
      {
        schema_version: 1,
        sections: {},
      },
      TINY_SPEC,
    )
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.missing).toContain('section_demo')
    }
  })

  it('reports each missing field key when its section is present but empty', () => {
    const result = validateGuidelinePayload(
      {
        schema_version: 1,
        sections: {
          section_demo: { fields: {} },
        },
      },
      TINY_SPEC,
    )
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.missing).toContain('section_demo.text')
      expect(result.missing).toContain('section_demo.list')
      expect(result.missing).toContain('section_demo.count')
      expect(result.missing).toContain('section_demo.pick')
      expect(result.missing).toContain('section_demo.checks')
    }
  })

  it('reports a type mismatch when a multi_string_list field is given a string', () => {
    const payload = wellFormed() as { sections: Record<string, { fields: Record<string, { value: unknown; marker: string }> }> }
    payload.sections.section_demo.fields['section_demo.list'] = {
      value: 'oops not an array',
      marker: 'INFERRED',
    }
    const result: ValidatorResult = validateGuidelinePayload(payload, TINY_SPEC)
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.typeMismatches).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            key: 'section_demo.list',
            expected: 'multi_string_list',
          }),
        ]),
      )
    }
  })

  it('reports a type mismatch when a number field is given a string', () => {
    const payload = wellFormed() as { sections: Record<string, { fields: Record<string, { value: unknown; marker: string }> }> }
    payload.sections.section_demo.fields['section_demo.count'] = {
      value: '12',
      marker: 'INFERRED',
    }
    const result = validateGuidelinePayload(payload, TINY_SPEC)
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.typeMismatches.some(m => m.key === 'section_demo.count')).toBe(true)
    }
  })

  it('reports a type mismatch when a select value is not in selectOptions', () => {
    const payload = wellFormed() as { sections: Record<string, { fields: Record<string, { value: unknown; marker: string }> }> }
    payload.sections.section_demo.fields['section_demo.pick'] = {
      value: 'z', // not in [a, b]
      marker: 'INFERRED',
    }
    const result = validateGuidelinePayload(payload, TINY_SPEC)
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.typeMismatches.some(m => m.key === 'section_demo.pick')).toBe(true)
    }
  })

  it('reports a type mismatch when multi_select contains a non-option value', () => {
    const payload = wellFormed() as { sections: Record<string, { fields: Record<string, { value: unknown; marker: string }> }> }
    payload.sections.section_demo.fields['section_demo.checks'] = {
      value: ['x', 'zzz'],
      marker: 'INFERRED',
    }
    const result = validateGuidelinePayload(payload, TINY_SPEC)
    expect(result.valid).toBe(false)
  })

  it('tolerates extra fields not declared in the spec (forward-compat)', () => {
    const payload = wellFormed() as Record<string, unknown>
    ;(payload.sections as Record<string, { fields: Record<string, unknown> }>).section_demo.fields[
      'section_demo.bonus_field_added_later'
    ] = { value: 'whatever', marker: 'INFERRED' }
    const result = validateGuidelinePayload(payload, TINY_SPEC)
    // Extras are reported but the payload remains valid.
    expect(result.valid).toBe(true)
  })

  it('tolerates extra sections not declared in the spec (forward-compat)', () => {
    const payload = wellFormed() as Record<string, unknown>
    ;(payload.sections as Record<string, { fields: Record<string, unknown> }>)[
      'section_future'
    ] = { fields: {} }
    const result = validateGuidelinePayload(payload, TINY_SPEC)
    expect(result.valid).toBe(true)
  })

  it('rejects when schema_version is missing', () => {
    const payload: Record<string, unknown> = {
      sections: { section_demo: { fields: {} } },
    }
    const result = validateGuidelinePayload(payload, TINY_SPEC)
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.missing).toContain('schema_version')
    }
  })

  it('rejects when schema_version is not 1', () => {
    const payload: Record<string, unknown> = {
      schema_version: 2,
      sections: { section_demo: { fields: {} } },
    }
    const result = validateGuidelinePayload(payload, TINY_SPEC)
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.missing).toContain('schema_version')
    }
  })

  it('rejects when payload is not an object', () => {
    expect(validateGuidelinePayload(null).valid).toBe(false)
    expect(validateGuidelinePayload(42).valid).toBe(false)
    expect(validateGuidelinePayload('hi').valid).toBe(false)
  })

  it('accepts null/undefined values on any field (seeder may leave blanks)', () => {
    const payload = wellFormed() as { sections: Record<string, { fields: Record<string, { value: unknown; marker: string }> }> }
    payload.sections.section_demo.fields['section_demo.text'] = {
      value: null,
      marker: 'NEEDS_INTERVIEW',
    }
    const result = validateGuidelinePayload(payload, TINY_SPEC)
    expect(result.valid).toBe(true)
  })

  it('default-spec smoke test: an empty payload reports every section as missing', () => {
    const result = validateGuidelinePayload({
      schema_version: 1,
      sections: {},
    })
    expect(result.valid).toBe(false)
    if (!result.valid) {
      // 19 sections + 4 appendices declared in U2's spec.
      const sectionIds = EDITORIAL_GUIDELINE_SECTION_SPEC.map(s => s.id)
      for (const id of sectionIds) {
        expect(result.missing).toContain(id)
      }
    }
  })
})
