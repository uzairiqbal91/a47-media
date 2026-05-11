import type { SupabaseClient } from '@supabase/supabase-js'
import {
  EDITORIAL_GUIDELINE_SECTION_SPEC,
  transitionMarkerOnEdit,
  type FieldDescriptor,
} from './editorial-guideline-schema'
import type {
  EditorialGuidelineFieldValueWithMarker,
  EditorialGuidelinePayload,
  EditorialGuidelineSectionValue,
} from './editorial-guideline-types'

/**
 * Editorial-guideline in-place saver (U3).
 *
 * Handles debounced AM auto-saves and merge-dialog applies. Both go through
 * a single CAS UPDATE on `editorial_guideline_versions` keyed by `id` AND
 * `version` (the optimistic-lock token). On a CAS hit, the saver:
 *
 *   1. Merges the patch into the current `json_payload`
 *   2. For every patched field, runs `transitionMarkerOnEdit(currentMarker, editSource)`
 *      to set the new marker
 *   3. Bumps `version: expectedVersion + 1`
 *
 * Critical invariants:
 *   - CAS predicate uses real `version: expectedVersion` (NOT a no-op
 *     `version → version`). See plan U3 risk list — verified by tests.
 *   - §13 fields are NEVER writable via `am_inline` edits. The UI control is
 *     disabled, but a direct API call would otherwise bypass — the saver
 *     short-circuits with `needs_tech_immutable` so the route can map to 400.
 *   - Edit-source naming reconciliation: callers may pass `'extractor_apply'`
 *     (the route-side term that includes the action context) — we normalize to
 *     `'extractor'` before calling `transitionMarkerOnEdit`.
 */

export type EditSource = 'am_inline' | 'extractor_apply'

export type SaveGuidelineResult =
  | {
      status: 'ok'
      newVersion: number
      jsonPayload: EditorialGuidelinePayload
    }
  | { status: 'stale'; currentVersion: number }
  | { status: 'not_found' }
  | { status: 'needs_tech_immutable'; fieldKey: string }

export interface SaveGuidelineInPlaceParams {
  versionId: string
  /**
   * Partial patch over `EditorialGuidelinePayload`. Either:
   *   - Top-level keys (e.g. `transcript_draft`, `question_set`, `last_extraction_at`)
   *   - Or `sections: { <section_id>: { fields: { <field_key>: { value, marker? } } } }`
   *
   * For section/field updates, the saver merges into the existing payload
   * field-by-field; for top-level keys, the patch overwrites verbatim.
   */
  jsonPayloadPatch: Partial<EditorialGuidelinePayload>
  expectedVersion: number
  editSource: EditSource
}

/** Lookup map from field_key → FieldDescriptor for fast §13 detection. */
const FIELD_INDEX = (() => {
  const map = new Map<string, FieldDescriptor>()
  for (const section of EDITORIAL_GUIDELINE_SECTION_SPEC) {
    for (const field of section.fields) {
      map.set(field.key, field)
    }
  }
  return map
})()

function isNeedsTechField(fieldKey: string): boolean {
  const field = FIELD_INDEX.get(fieldKey)
  if (!field) return false
  return field.alwaysMarker === 'NEEDS_TECH'
}

/**
 * Internal type of one parsed patched field entry — used to feed the marker
 * transition rule for each touched field.
 */
interface PatchedField {
  sectionId: string
  fieldKey: string
  newValue: unknown
  /** Marker carried by the patch, if any. Most patches let the saver decide. */
  patchedMarker?: string
}

/**
 * Walk `patch.sections` and produce a flat list of touched fields. Empty
 * sections (no fields key) are ignored.
 */
function extractPatchedFields(
  patch: Partial<EditorialGuidelinePayload>,
): PatchedField[] {
  const out: PatchedField[] = []
  const sections = patch.sections
  if (!sections) return out

  for (const [sectionId, sectionValue] of Object.entries(sections)) {
    const fields = (sectionValue as EditorialGuidelineSectionValue | undefined)?.fields
    if (!fields || typeof fields !== 'object') continue

    for (const [fieldKey, fv] of Object.entries(fields)) {
      const patched = fv as EditorialGuidelineFieldValueWithMarker
      out.push({
        sectionId,
        fieldKey,
        newValue: patched?.value,
        patchedMarker: typeof patched?.marker === 'string' ? patched.marker : undefined,
      })
    }
  }
  return out
}

export async function saveGuidelineInPlace(
  client: SupabaseClient,
  params: SaveGuidelineInPlaceParams,
): Promise<SaveGuidelineResult> {
  const { versionId, jsonPayloadPatch, expectedVersion, editSource } = params

  // ─── §13 guard: NO write source may touch a needs_tech field ───
  // §13 (CMS / social credentials) is permanently NEEDS_TECH per R23. The
  // extractor's per-field shape check already drops NEEDS_TECH-targeted
  // overrides before the merge dialog (U4 spec), but this is defense in
  // depth: even a forged extractor_apply patch or a future bug in the
  // extractor pipeline cannot bypass §13 stickiness at the persistence
  // boundary. We check BEFORE the read so a malformed direct API call
  // fails fast without spending a round trip on the DB.
  const patched = extractPatchedFields(jsonPayloadPatch)
  for (const p of patched) {
    if (isNeedsTechField(p.fieldKey)) {
      return { status: 'needs_tech_immutable', fieldKey: p.fieldKey }
    }
  }

  // ─── Step 1: read current row (for json_payload + markers) ───
  const { data: currentRow, error: readErr } = await client
    .from('editorial_guideline_versions')
    .select('id, version, json_payload')
    .eq('id', versionId)
    .maybeSingle()

  if (readErr) {
    throw new Error(
      `Failed to read editorial_guideline_version ${versionId}: ${readErr.message}`,
    )
  }
  if (!currentRow) {
    return { status: 'not_found' }
  }

  const current = currentRow as {
    id: string
    version: number
    json_payload: Record<string, unknown>
  }

  if (current.version !== expectedVersion) {
    return { status: 'stale', currentVersion: current.version }
  }

  // ─── Step 2: build the new json_payload by merging the patch in ───
  const currentPayload = (current.json_payload ?? {}) as Record<string, unknown>
  const nextPayload: Record<string, unknown> = { ...currentPayload }

  // Top-level keys (transcript_draft, question_set, last_extraction_at,
  // schema_version) — overwrite verbatim. `sections` is handled separately
  // below so we can merge per-field markers.
  for (const [key, value] of Object.entries(jsonPayloadPatch)) {
    if (key === 'sections') continue
    nextPayload[key] = value as unknown
  }

  // Sections: merge per-field. For every touched field, compute the new marker
  // via the transition rule unless the patch carries an explicit marker.
  const patchedFields = extractPatchedFields(jsonPayloadPatch)
  if (patchedFields.length > 0) {
    const currentSections = (currentPayload.sections ?? {}) as Record<string, unknown>
    const nextSections: Record<string, EditorialGuidelineSectionValue> = {
      ...(currentSections as Record<string, EditorialGuidelineSectionValue>),
    }

    // U2's transition table accepts `'am_inline' | 'extractor'`. The route-side
    // term `'extractor_apply'` collapses to `'extractor'` for marker logic.
    const transitionSource = editSource === 'am_inline' ? 'am_inline' : 'extractor'

    for (const p of patchedFields) {
      const sectionCurrent = (currentSections[p.sectionId] ?? { fields: {} }) as
        EditorialGuidelineSectionValue
      const sectionNext = (nextSections[p.sectionId] ?? { fields: {} }) as
        EditorialGuidelineSectionValue

      const fieldCurrent = sectionCurrent.fields?.[p.fieldKey] as
        | EditorialGuidelineFieldValueWithMarker
        | undefined

      // Existing marker; default to whatever the field descriptor says.
      const currentMarker =
        (fieldCurrent?.marker as
          | 'INFERRED'
          | 'INFERRED_NEEDS_VALIDATION'
          | 'DEFAULT_APPLIED'
          | 'NEEDS_INTERVIEW'
          | 'NEEDS_TECH'
          | 'confirmed by interview'
          | 'confirmed by AM') ?? 'INFERRED'

      const newMarker = transitionMarkerOnEdit(currentMarker, transitionSource)

      const newFieldValue: EditorialGuidelineFieldValueWithMarker = {
        value: p.newValue,
        marker: newMarker,
      }

      const nextFields = {
        ...(sectionNext.fields ?? {}),
        [p.fieldKey]: newFieldValue,
      }
      nextSections[p.sectionId] = { fields: nextFields }
    }

    nextPayload.sections = nextSections
  }

  // ─── Step 3: CAS UPDATE — real predicate, never a no-op `version → version` ───
  const nextVersion = expectedVersion + 1
  const { data: updatedRows, error: updateErr } = await client
    .from('editorial_guideline_versions')
    .update({
      json_payload: nextPayload,
      version: nextVersion,
    })
    .eq('id', versionId)
    .eq('version', expectedVersion)
    .select('version, json_payload')

  if (updateErr) {
    throw new Error(
      `Failed to CAS-update editorial_guideline_version ${versionId}: ${updateErr.message}`,
    )
  }

  const updated = Array.isArray(updatedRows) ? updatedRows[0] : updatedRows
  if (!updated) {
    // CAS miss — a parallel writer bumped the version between our read and
    // our update. Re-read to surface the actual current version to the caller.
    const { data: reread } = await client
      .from('editorial_guideline_versions')
      .select('version')
      .eq('id', versionId)
      .maybeSingle()
    return {
      status: 'stale',
      currentVersion:
        (reread as { version?: number } | null)?.version ?? expectedVersion,
    }
  }

  return {
    status: 'ok',
    newVersion: (updated as { version: number }).version,
    jsonPayload: (updated as { json_payload: EditorialGuidelinePayload }).json_payload,
  }
}
