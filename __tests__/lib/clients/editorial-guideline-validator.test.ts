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

  // ────────────────────────────────────────────────────────────
  // B7 / test-006: string-control type-mismatch coverage
  //
  // The validator collapses 5 string-control kinds into a single switch
  // branch (`single_line_text | multi_line_text | free_text |
  // read_only_static | needs_tech_only`). Each needs a mismatch test so a
  // future refactor that splits the branch can't silently drop one of the
  // kinds.
  // ────────────────────────────────────────────────────────────

  describe('string-control type mismatch (B7 / test-006)', () => {
    function specWithControl(
      control:
        | 'single_line_text'
        | 'multi_line_text'
        | 'free_text'
        | 'read_only_static'
        | 'needs_tech_only',
    ): ReadonlyArray<SectionDescriptor> {
      const field: SectionDescriptor['fields'][number] =
        control === 'needs_tech_only'
          ? {
              key: 'section_demo.field',
              label: 'Field',
              control,
              alwaysMarker: 'NEEDS_TECH',
            }
          : { key: 'section_demo.field', label: 'Field', control }
      return [
        {
          id: 'section_demo',
          number: '1',
          title: 'Demo',
          kind: 'editable',
          fields: [field],
        },
      ]
    }

    function payloadWith(value: unknown, marker = 'INFERRED'): unknown {
      return {
        schema_version: 1,
        sections: {
          section_demo: {
            fields: {
              'section_demo.field': { value, marker },
            },
          },
        },
        question_set: null,
        transcript_draft: null,
        last_extraction_at: null,
      }
    }

    it('single_line_text: number value reports typeMismatch with expected=single_line_text', () => {
      const result = validateGuidelinePayload(
        payloadWith(123),
        specWithControl('single_line_text'),
      )
      expect(result.valid).toBe(false)
      if (!result.valid) {
        expect(result.typeMismatches).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              key: 'section_demo.field',
              expected: 'single_line_text',
            }),
          ]),
        )
      }
    })

    it('multi_line_text: boolean value reports typeMismatch with expected=multi_line_text', () => {
      const result = validateGuidelinePayload(
        payloadWith(true),
        specWithControl('multi_line_text'),
      )
      expect(result.valid).toBe(false)
      if (!result.valid) {
        expect(result.typeMismatches).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              key: 'section_demo.field',
              expected: 'multi_line_text',
            }),
          ]),
        )
      }
    })

    it('free_text: array value reports typeMismatch with expected=free_text', () => {
      const result = validateGuidelinePayload(
        payloadWith([]),
        specWithControl('free_text'),
      )
      expect(result.valid).toBe(false)
      if (!result.valid) {
        expect(result.typeMismatches).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              key: 'section_demo.field',
              expected: 'free_text',
            }),
          ]),
        )
      }
    })

    it('read_only_static: number value reports typeMismatch with expected=read_only_static', () => {
      const result = validateGuidelinePayload(
        payloadWith(42),
        specWithControl('read_only_static'),
      )
      expect(result.valid).toBe(false)
      if (!result.valid) {
        expect(result.typeMismatches).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              key: 'section_demo.field',
              expected: 'read_only_static',
            }),
          ]),
        )
      }
    })

    it('needs_tech_only: number value reports typeMismatch with expected=needs_tech_only (when marker stickiness allows it)', () => {
      // needs_tech_only fields are sticky on the §13 invariant: marker must
      // be NEEDS_TECH and the value must be null/empty. To isolate the
      // type-mismatch branch we use a non-§13 section_id (so the §13
      // value-stickiness rule doesn't fire) and a marker=NEEDS_TECH so
      // the marker-stickiness rule doesn't fire either. Only the type
      // mismatch should be reported.
      //
      // Note: the validator's §13 stickiness only triggers when the
      // section_id is literally 'section_13', so using 'section_demo' here
      // exercises the pure type-mismatch branch.
      const result = validateGuidelinePayload(
        payloadWith(42, 'NEEDS_TECH'),
        specWithControl('needs_tech_only'),
      )
      expect(result.valid).toBe(false)
      if (!result.valid) {
        expect(result.typeMismatches).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              key: 'section_demo.field',
              expected: 'needs_tech_only',
            }),
          ]),
        )
      }
    })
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
      // Every REQUIRED section is reported missing. ENG-404 U10 added the first section flagged
      // `optionalInLegacyPayloads` (§20, company facts): guidelines written before it existed are
      // valid without it, so an empty payload does not report it — and asserting that it did would
      // pin the opposite of the behaviour that keeps 13 live clients' guidelines saveable.
      const required = EDITORIAL_GUIDELINE_SECTION_SPEC.filter(s => !s.optionalInLegacyPayloads)
      const optional = EDITORIAL_GUIDELINE_SECTION_SPEC.filter(s => s.optionalInLegacyPayloads)
      expect(required.length).toBeGreaterThan(0)
      for (const s of required) expect(result.missing).toContain(s.id)
      for (const s of optional) expect(result.missing).not.toContain(s.id)
    }
  })

  describe('§13 NEEDS_TECH stickiness (sec-02)', () => {
    /**
     * Spec snippet mirroring §13: every field is `alwaysMarker: 'NEEDS_TECH'`,
     * control `needs_tech_only`. Validator must refuse any payload that
     * persists a non-NEEDS_TECH marker or a non-null/non-empty value for these
     * fields — even when the rest of the shape is otherwise correct.
     */
    const NEEDS_TECH_SPEC: ReadonlyArray<SectionDescriptor> = [
      {
        id: 'section_13',
        number: '13',
        title: 'Distribution (NEEDS_TECH)',
        kind: 'needs_tech_section',
        fields: [
          {
            key: 'section_13.primary_destination',
            label: 'Primary destination',
            control: 'needs_tech_only',
            alwaysMarker: 'NEEDS_TECH',
          },
          {
            key: 'section_13.cms_credential_id',
            label: 'CMS credential ID',
            control: 'needs_tech_only',
            alwaysMarker: 'NEEDS_TECH',
          },
        ],
      },
    ]

    it('accepts §13 fields with marker=NEEDS_TECH + empty value', () => {
      const payload = {
        schema_version: 1,
        sections: {
          section_13: {
            fields: {
              'section_13.primary_destination': {
                value: '',
                marker: 'NEEDS_TECH',
              },
              'section_13.cms_credential_id': {
                value: null,
                marker: 'NEEDS_TECH',
              },
            },
          },
        },
      }
      const result = validateGuidelinePayload(payload, NEEDS_TECH_SPEC)
      expect(result).toEqual({ valid: true })
    })

    it('rejects a §13 field with marker !== NEEDS_TECH', () => {
      const payload = {
        schema_version: 1,
        sections: {
          section_13: {
            fields: {
              'section_13.primary_destination': {
                value: '',
                marker: 'confirmed by AM',
              },
              'section_13.cms_credential_id': {
                value: null,
                marker: 'NEEDS_TECH',
              },
            },
          },
        },
      }
      const result = validateGuidelinePayload(payload, NEEDS_TECH_SPEC)
      expect(result.valid).toBe(false)
      if (!result.valid) {
        expect(result.typeMismatches).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              key: 'section_13.primary_destination',
              expected: '§13 marker=NEEDS_TECH',
            }),
          ]),
        )
      }
    })

    it('rejects a §13 field with a non-empty value even when marker=NEEDS_TECH', () => {
      // The Config Seeder must NEVER write a credential or destination value
      // into the payload. Even with the correct marker, the value must stay
      // null or empty.
      const payload = {
        schema_version: 1,
        sections: {
          section_13: {
            fields: {
              'section_13.primary_destination': {
                value: 'wordpress',
                marker: 'NEEDS_TECH',
              },
              'section_13.cms_credential_id': {
                value: null,
                marker: 'NEEDS_TECH',
              },
            },
          },
        },
      }
      const result = validateGuidelinePayload(payload, NEEDS_TECH_SPEC)
      expect(result.valid).toBe(false)
      if (!result.valid) {
        expect(result.typeMismatches).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              key: 'section_13.primary_destination',
              expected: '§13 value=null|""',
            }),
          ]),
        )
      }
    })

    it('rejects both invariants when BOTH marker and value are wrong', () => {
      const payload = {
        schema_version: 1,
        sections: {
          section_13: {
            fields: {
              'section_13.primary_destination': {
                value: 'wordpress',
                marker: 'confirmed by AM',
              },
              'section_13.cms_credential_id': {
                value: null,
                marker: 'NEEDS_TECH',
              },
            },
          },
        },
      }
      const result = validateGuidelinePayload(payload, NEEDS_TECH_SPEC)
      expect(result.valid).toBe(false)
      if (!result.valid) {
        const keys = result.typeMismatches
          .filter(m => m.key === 'section_13.primary_destination')
          .map(m => m.expected)
        expect(keys).toEqual(
          expect.arrayContaining([
            '§13 marker=NEEDS_TECH',
            '§13 value=null|""',
          ]),
        )
      }
    })

    // REMOVED by ENG-241: "accepts the full default-spec §13 when every field is correctly
    // sticky". §13 was the only section carrying `alwaysMarker`, and it was deleted, so that
    // sanity check had no subject left — `find(s => s.id === 'section_13')!` would throw. The
    // complementary assertion now lives in `editorial-guideline-schema.test.ts`: the real spec
    // carries NO alwaysMarker field at all. The stickiness INVARIANT above is unaffected — it
    // runs against the injected NEEDS_TECH_SPEC, which is what keeps it non-vacuous.
  })
})
