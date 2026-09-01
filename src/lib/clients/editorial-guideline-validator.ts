/**
 * Editorial Guideline payload validator (U3).
 *
 * Pure structural shape check against EDITORIAL_GUIDELINE_SECTION_SPEC (U2).
 * Consumed by the seeder orchestrator (U4) at the DB-write boundary, by the
 * extractor's per-field overrides, and by the route layer when persisting a
 * payload patch.
 *
 * The validator is INTENTIONALLY forward-compatible: payload entries that
 * are NOT in the spec are reported in `extra` but do NOT invalidate the
 * payload. Per the U2 forward-compat assumption ("tolerate seeder shape
 * changes without per-section UI rework"), the schema can evolve without
 * blocking already-persisted versions.
 *
 * What the validator DOES check:
 *   - schema_version === 1 (or missing → invalid)
 *   - Every section declared in the spec is present in payload.sections
 *   - Every field declared by each section is present under that section's
 *     `fields` map
 *   - Each field's `value` shape matches its control kind
 *   - §13 NEEDS_TECH stickiness (sec-02): fields declared with
 *     `alwaysMarker === 'NEEDS_TECH'` MUST persist as `marker === 'NEEDS_TECH'`
 *     with a null/empty value. This is the persistence-boundary gate against
 *     a misconfigured Config Seeder ever populating §13.
 *
 * What the validator does NOT check:
 *   - Whether NEEDS_INTERVIEW markers are resolved (soft gate — AM judgment)
 *   - Marker transitions (handled by transitionMarkerOnEdit in U2)
 */
import { isCompanyFact } from './company-facts'
import {
  EDITORIAL_GUIDELINE_SECTION_SPEC,
  type FieldControlKind,
  type FieldDescriptor,
  type SectionDescriptor,
} from './editorial-guideline-schema'

/**
 * `expected` widens beyond FieldControlKind so the §13 stickiness check can
 * surface its invariants ("§13 marker=NEEDS_TECH", "§13 value=null|\"\"")
 * via the same array consumers already inspect. Use string for the wider
 * surface; the values are documentation, not branching keys.
 */
export interface ValidatorTypeMismatch {
  key: string
  expected: FieldControlKind | string
  got: string
}

export type ValidatorResult =
  | { valid: true }
  | {
      valid: false
      missing: string[]
      extra: string[]
      typeMismatches: ValidatorTypeMismatch[]
    }

/**
 * Detect the runtime type of a value at a level of detail useful for telling
 * the operator why the validator rejected it. JS `typeof null === 'object'`
 * is the usual footgun — we surface `'null'` explicitly.
 */
function describeValueType(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

/**
 * Check whether `value` has a shape compatible with `field.control`. Loose:
 * we accept null/undefined as "no value yet" for every control because the
 * seeder may leave fields blank with a NEEDS_INTERVIEW marker.
 *
 * Returns `null` on success or a description of the expected type on failure.
 */
function checkFieldValueShape(
  value: unknown,
  field: FieldDescriptor,
): ValidatorTypeMismatch | null {
  // A missing-or-null value is fine for any control; the marker carries the
  // "this field is blank" signal.
  if (value === null || value === undefined) return null

  switch (field.control) {
    case 'single_line_text':
    case 'multi_line_text':
    case 'free_text':
    case 'read_only_static':
    case 'needs_tech_only':
      if (typeof value !== 'string') {
        return {
          key: field.key,
          expected: field.control,
          got: describeValueType(value),
        }
      }
      return null

    case 'multi_string_list':
      if (!Array.isArray(value)) {
        return {
          key: field.key,
          expected: field.control,
          got: describeValueType(value),
        }
      }
      if (!value.every(v => typeof v === 'string')) {
        return {
          key: field.key,
          expected: field.control,
          got: 'array<non-string>',
        }
      }
      return null

    case 'number':
      // Number.isFinite rejects NaN, Infinity, and -Infinity — Infinity slips
      // past the bare typeof + isNaN check and would corrupt downstream
      // serialization. Same rule applied in the transcript extractor's
      // shape check.
      if (!Number.isFinite(value)) {
        return {
          key: field.key,
          expected: field.control,
          got: describeValueType(value),
        }
      }
      return null

    case 'select':
      if (typeof value !== 'string') {
        return {
          key: field.key,
          expected: field.control,
          got: describeValueType(value),
        }
      }
      if (
        field.selectOptions &&
        !field.selectOptions.some(opt => opt.value === value)
      ) {
        return {
          key: field.key,
          expected: field.control,
          got: `string<not-in-options>(${value})`,
        }
      }
      return null

    case 'multi_select':
      if (!Array.isArray(value)) {
        return {
          key: field.key,
          expected: field.control,
          got: describeValueType(value),
        }
      }
      if (!value.every(v => typeof v === 'string')) {
        return {
          key: field.key,
          expected: field.control,
          got: 'array<non-string>',
        }
      }
      if (field.selectOptions) {
        const allowed = new Set(field.selectOptions.map(opt => opt.value))
        for (const v of value) {
          if (!allowed.has(v as string)) {
            return {
              key: field.key,
              expected: field.control,
              got: `array<contains-not-in-options:${String(v)}>`,
            }
          }
        }
      }
      return null

    case 'fact_list': {
      // ENG-404 U10 — an array of well-formed facts. A malformed entry is a SHAPE error rather than
      // something to coerce: a fact missing its citation must never be stored, and silently
      // repairing one here would defeat the engine's no-citation-no-fact rule from the other side.
      if (!Array.isArray(value)) {
        return { key: field.key, expected: field.control, got: typeof value }
      }
      for (const entry of value) {
        if (!isCompanyFact(entry)) {
          return { key: field.key, expected: field.control, got: 'array<malformed-fact>' }
        }
      }
      return null
    }

    default: {
      // Exhaustiveness — if a new control kind lands, the type-checker should
      // catch this. At runtime we accept anything.
      const _exhaustive: never = field.control
      void _exhaustive
      return null
    }
  }
}

/**
 * Top-level payload validator. Pure function — no I/O, no side effects.
 *
 * @param payload The candidate payload (typically `editorial_guideline_versions.json_payload`).
 * @param sections Optional override — defaults to EDITORIAL_GUIDELINE_SECTION_SPEC.
 *                 Tests can pass a smaller spec to assert behavior in isolation.
 */
export function validateGuidelinePayload(
  payload: unknown,
  sections: ReadonlyArray<SectionDescriptor> = EDITORIAL_GUIDELINE_SECTION_SPEC,
): ValidatorResult {
  const missing: string[] = []
  const extra: string[] = []
  const typeMismatches: ValidatorTypeMismatch[] = []

  // ─── schema_version ───
  const root = payload as
    | {
        schema_version?: unknown
        sections?: unknown
      }
    | null
    | undefined

  if (!root || typeof root !== 'object') {
    return {
      valid: false,
      missing: ['<root>'],
      extra: [],
      typeMismatches: [],
    }
  }

  if (root.schema_version !== 1) {
    return {
      valid: false,
      missing: ['schema_version'],
      extra: [],
      typeMismatches: [],
    }
  }

  const sectionsValue = root.sections
  if (!sectionsValue || typeof sectionsValue !== 'object' || Array.isArray(sectionsValue)) {
    return {
      valid: false,
      missing: ['sections'],
      extra: [],
      typeMismatches: [],
    }
  }

  const sectionsMap = sectionsValue as Record<string, unknown>

  // Build a set of allowed section ids so we can detect extras.
  const allowedSectionIds = new Set(sections.map(s => s.id))

  // ─── Each declared section must be present, with all its declared fields ───
  for (const section of sections) {
    const sectionPayload = sectionsMap[section.id] as
      | { fields?: unknown }
      | undefined
    if (!sectionPayload || typeof sectionPayload !== 'object') {
      // A section added after this payload was written is not missing — it never existed here. The
      // allowance is declared per-section (`optionalInLegacyPayloads`) rather than inferred, so this
      // stays a deliberate carve-out for newly-added sections and not a general softening: a
      // payload that has LOST §3 is still invalid.
      if (!section.optionalInLegacyPayloads) missing.push(section.id)
      continue
    }

    const fieldsValue = sectionPayload.fields
    if (!fieldsValue || typeof fieldsValue !== 'object' || Array.isArray(fieldsValue)) {
      // Missing or malformed fields container — every declared field is missing.
      for (const field of section.fields) {
        missing.push(field.key)
      }
      continue
    }

    const fieldsMap = fieldsValue as Record<string, unknown>
    const declaredFieldKeys = new Set(section.fields.map(f => f.key))

    // Declared fields must be present.
    for (const field of section.fields) {
      const fv = fieldsMap[field.key] as
        | { value?: unknown; marker?: unknown }
        | undefined
      if (!fv || typeof fv !== 'object') {
        missing.push(field.key)
        continue
      }
      const mismatch = checkFieldValueShape(fv.value, field)
      if (mismatch) typeMismatches.push(mismatch)

      // ─── §13 NEEDS_TECH stickiness (sec-02) ───
      // R23 + persistence-boundary defense: any field declared with
      // `alwaysMarker: 'NEEDS_TECH'` (i.e. every §13 field) MUST persist as
      // marker=NEEDS_TECH with a null/empty value. The Config Seeder is not
      // supposed to populate §13, and the saver guards the AM/extractor
      // write paths — but if either layer were bypassed (forged request,
      // future regression, AI-generated payload), the validator surfaces the
      // violation here and the seeder orchestrator's `validateGuidelinePayload`
      // gate at the DB-write boundary refuses to persist.
      if (field.alwaysMarker === 'NEEDS_TECH') {
        if (fv.marker !== 'NEEDS_TECH') {
          typeMismatches.push({
            key: field.key,
            expected: '§13 marker=NEEDS_TECH',
            got: String(fv.marker ?? 'undefined'),
          })
        }
        if (fv.value !== null && fv.value !== undefined && fv.value !== '') {
          typeMismatches.push({
            key: field.key,
            expected: '§13 value=null|""',
            got: describeValueType(fv.value),
          })
        }
      }
    }

    // Fields in payload but not in spec — report as extras (non-blocking).
    for (const key of Object.keys(fieldsMap)) {
      if (!declaredFieldKeys.has(key)) {
        extra.push(`${section.id}.fields.${key}`)
      }
    }
  }

  // ─── Sections in payload but not in spec — report as extras ───
  for (const key of Object.keys(sectionsMap)) {
    if (!allowedSectionIds.has(key)) {
      extra.push(`sections.${key}`)
    }
  }

  if (missing.length === 0 && typeMismatches.length === 0) {
    return { valid: true }
  }
  return { valid: false, missing, extra, typeMismatches }
}
