import type { SupabaseClient } from '@supabase/supabase-js'
import {
  EDITORIAL_GUIDELINE_SECTION_SPEC,
  transitionMarkerOnEdit,
  type FieldDescriptor,
  type SectionDescriptor,
} from './editorial-guideline-schema'
import { CHAT_CHECK_MARKER, isProductRulesPayload, PRODUCT_RULES_SECTION_SPEC } from './product-brand-rules'
import { renderGuidelineMarkdown } from './editorial-guideline-markdown-renderer'
import { renderGuidelineGenerationMarkdown } from './editorial-guideline-generation-view'
import { SLOP_FILTER_PAYLOAD_KEY, parseDeclaration } from '@/lib/content/slop/lens-exemptions'
import { isCompanyFactField, reconcileFactStamps, type FactActor } from './company-facts'
import type {
  DroppedPatchKey,
  EditorialGuidelineFieldValueWithMarker,
  EditorialGuidelinePayload,
  EditorialGuidelineSectionValue,
  StatusMarker,
} from './editorial-guideline-types'

/**
 * Editorial-guideline in-place saver (U3).
 *
 * Handles debounced AM auto-saves and merge-dialog applies. Both go through
 * a single CAS UPDATE on `editorial_guideline_versions` keyed by `id` AND
 * `version` (the optimistic-lock token) AND `is_current = true` (C-002). On
 * a CAS hit, the saver:
 *
 *   1. Merges the patch into the current `json_payload`
 *   2. For every patched field, runs `transitionMarkerOnEdit(currentMarker, editSource)`
 *      to set the new marker
 *   3. Bumps `version: expectedVersion + 1`
 *
 * Critical invariants:
 *   - CAS predicate uses real `version: expectedVersion` AND `is_current=true`.
 *     A concurrent rollback can flip `is_current=false` between the AM's
 *     edit and the CAS UPDATE landing — without the `is_current=true`
 *     predicate, the saver would silently persist AM edits into a stranded
 *     version the AM no longer sees in the UI (C-002).
 *   - §13 fields are NEVER writable via `am_inline` edits. The UI control is
 *     disabled, but a direct API call would otherwise bypass — the saver
 *     short-circuits with `needs_tech_immutable` so the route can map to 400.
 *   - Top-level patch keys are allowlisted (sec-08). Only `sections`,
 *     `question_set`, `transcript_draft`, `last_extraction_at` are accepted.
 *     `schema_version` is read-only post-creation. Other keys are dropped
 *     with a warning.
 *   - Per-field keys must exist in the spec (C-010). Unknown field keys
 *     (e.g. a forged `sections.section_99.fields["bogus.key"]`) are dropped
 *     with a warning, not merged — protects against payload pollution while
 *     keeping the door open for schema evolution.
 *   - Edit-source naming reconciliation: callers may pass `'extractor_apply'`
 *     (the route-side term that includes the action context) — we normalize to
 *     `'extractor'` before calling `transitionMarkerOnEdit`.
 *
 * ─── Edit sources (B5 / sec-10) ───
 *
 *   - `am_inline`        AM user edits a field via the structured editor.
 *                        Applies §13 guard + marker transition to
 *                        `confirmed by AM`.
 *   - `extractor_apply`  Extractor-proposed override applied via the merge
 *                        dialog. Applies §13 guard + marker transition to
 *                        `confirmed by interview`.
 *   - `system`           System-triggered metadata write (e.g.
 *                        `last_extraction_at` after a successful extraction).
 *                        NO §13 guard (the patch never touches a section
 *                        field) and NO marker transition. Honest attribution
 *                        for non-human, non-extractor writes — previously
 *                        stamped as `am_inline` which was an audit lie.
 */

export type EditSource = 'am_inline' | 'extractor_apply' | 'system'

export type SaveGuidelineResult =
  | {
      status: 'ok'
      newVersion: number
      jsonPayload: EditorialGuidelinePayload
      /**
       * U16 (ENG-258 · R47): every patch entry whose value was NOT persisted, each tagged with WHY
       * (`unknown` field/top-level keys per C-010/sec-08, `misplaced` known-key-wrong-section,
       * `malformed` unparseable section shapes reported as `<sectionId>.*`, `read_only`
       * `schema_version`). The save-what-you-recognize behavior is unchanged; this retires the
       * silent-200-and-discard by carrying the drops to the route's response body, where the
       * editor names them to the operator (alarming only on the non-`read_only` classes). Empty
       * means everything in the patch persisted — the envelope is exhaustive, including malformed
       * shapes that could not even be walked.
       */
      droppedKeys: DroppedPatchKey[]
    }
  | { status: 'stale'; currentVersion: number }
  /**
   * The row exists at this id but is no longer `is_current=true` (a concurrent
   * rollback bumped a different row to current). Surfaced as a distinct
   * status so the route can reload-and-refetch UX rather than the generic
   * stale dialog. Caller may navigate to the new current row using
   * `currentVersionId` if provided.
   */
  | {
      status: 'not_current'
      currentVersionId: string | null
      currentVersion: number | null
    }
  | { status: 'not_found' }
  | { status: 'needs_tech_immutable'; fieldKey: string }
  /**
   * A patched top-level value failed its own validation. ENG-126's `slop_filter` is the first:
   * an unknown pattern id there would be accepted at write and then throw at every read, which the
   * seam catches and degrades to "skip this piece" — disabling the filter for that workspace with
   * no visible error. Rejected at the keyboard instead.
   */
  | { status: 'invalid'; reason: string }
  /**
   * ENG-404 U9 (KTD7) — rendering the payload threw, so the save was REJECTED and nothing was
   * written. `fieldKey` names the field being saved when it happened.
   *
   * Fail-closed, deliberately, and it is the harder of the two choices. The alternative — save the
   * payload and skip the render, which is what this used to do — leaves the row's stored markdown
   * disagreeing with its payload. Under liveness that markdown IS what the writer reads, so the
   * operator's edit would be saved, visible in the editor, and invisible to the writer: exactly the
   * bug this unit exists to kill, recreated by the repair for it.
   *
   * The cost is real and accepted: a render failure loses that keystroke's save. The operator must
   * SEE it — a persistent inline banner, never a toast, because a toast can be missed in precisely
   * the way this whole unit is about.
   */
  | { status: 'render_failed'; fieldKey: string; reason: string }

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
  /**
   * ENG-404 U11 (R27, R30; KTD6) — who is behind this write, from the caller's VERIFIED session.
   *
   * REQUIRED, and `null` is a statement rather than an omission: it means no human is vouching for
   * anything in this patch (the research merge writes as `null`). A company fact arriving with the
   * confirmed marker is stamped with this actor, or refused when there is none — the record of who
   * vouched for a claim about a real company is written HERE, never taken from the request body.
   *
   * Not optional-with-a-default on purpose: an optional param that production omits and tests stub
   * is a feature the suite measures and the product does not have.
   */
  actor: FactActor
}

/** Lookup map from field_key → FieldDescriptor for fast §13 detection. */
function fieldIndexOf(spec: ReadonlyArray<SectionDescriptor>): Map<string, FieldDescriptor> {
  const map = new Map<string, FieldDescriptor>()
  for (const section of spec) {
    for (const field of section.fields) {
      map.set(field.key, field)
    }
  }
  return map
}
const FIELD_INDEX = fieldIndexOf(EDITORIAL_GUIDELINE_SECTION_SPEC)

/**
 * U16 review finding 4: field_key → the section id that DECLARES it. The global FIELD_INDEX alone
 * let a spec-known key ride in under the WRONG sectionId — it passed `isKnownFieldKey`, merged
 * into a junk section the renderer never visits (the renderer walks the spec's section ids, not
 * the payload's), and was absent from droppedKeys: persisted-but-invisible, the worst of both.
 * Membership is now enforced: a known key outside its declared section is dropped and reported
 * as `misplaced`, and no spec-unknown section can be created in `json_payload`.
 */
function fieldSectionOf(spec: ReadonlyArray<SectionDescriptor>): Map<string, string> {
  const map = new Map<string, string>()
  for (const section of spec) {
    for (const field of section.fields) {
      map.set(field.key, section.id)
    }
  }
  return map
}
const FIELD_SECTION = fieldSectionOf(EDITORIAL_GUIDELINE_SECTION_SPEC)

/**
 * ENG-2209 — which keys a patch may carry depends on the rulebook it lands on. Newsroom rules use the
 * two maps above, as before. Product rules (`rules_template: 'product'`, a brand made in chat) use
 * the product list, so its own fields save and the newsroom-only ones (§4, §9, §10) are dropped as
 * unknown rather than brought back.
 */
interface FieldKeyIndexes {
  fieldIndex: ReadonlyMap<string, FieldDescriptor>
  fieldSection: ReadonlyMap<string, string>
}
const NEWSROOM_INDEXES: FieldKeyIndexes = { fieldIndex: FIELD_INDEX, fieldSection: FIELD_SECTION }
const PRODUCT_INDEXES: FieldKeyIndexes = {
  fieldIndex: fieldIndexOf(PRODUCT_RULES_SECTION_SPEC),
  fieldSection: fieldSectionOf(PRODUCT_RULES_SECTION_SPEC),
}

function isNeedsTechField(fieldKey: string): boolean {
  const field = FIELD_INDEX.get(fieldKey)
  if (!field) return false
  return field.alwaysMarker === 'NEEDS_TECH'
}

/**
 * Allowlisted top-level keys for `jsonPayloadPatch` (sec-08). Anything else
 * coming in via a forged or buggy patch is dropped with a warning rather
 * than merged into `json_payload`. `schema_version` is intentionally
 * read-only post-creation — bumping schema is a migration concern, not a
 * runtime patch.
 *
 * `last_question_set_attempt` (B4 / rel-007) is written by the
 * generate-questions route on both success and failure so the AM has a
 * trace when the Question Generator AI fails — without an allowlist
 * entry the patch would be silently dropped.
 *
 * `slop_filter` (ENG-126 R11/R27) is the ONLY operator control over the
 * anti-slop filter: the kill switch and the declared-pattern exemptions.
 * It shipped read-only — `loadWorkspaceDeclaration` read it and nothing
 * could write it, so a masthead complaint had no answer short of a direct
 * DB write. Exactly the silent-drop this docstring warns about, on the
 * one key whose absence disables a client's only lever.
 */
const ALLOWED_TOP_LEVEL_KEYS = new Set<string>([
  'sections',
  'question_set',
  'transcript_draft',
  'last_extraction_at',
  'slop_filter',
  'last_question_set_attempt',
])

/** `schema_version` is acknowledged but never overwritten via patch. */
const READ_ONLY_TOP_LEVEL_KEYS = new Set<string>(['schema_version', 'rules_template'])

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
 * Walk `patch.sections` and produce a flat list of touched fields plus an EXHAUSTIVE dropped-keys
 * envelope (U16 · R47): a 200 whose `droppedKeys` is empty must mean everything in the patch
 * persisted. Four drop classes:
 *
 *   - C-010 `unknown`: a `fieldKey` not declared anywhere in the spec (`FIELD_INDEX`). Forged
 *     write or schema-evolution key that needs a code change to land.
 *   - Finding-4 `misplaced`: a spec-known key submitted under the WRONG sectionId. Merging it
 *     would create a junk section the renderer never visits — persisted-but-invisible, and worse
 *     than the honest drop. No spec-unknown section may be created in `json_payload`.
 *   - Finding-6 `malformed`: a section entry whose shape cannot be walked (non-object section,
 *     missing/non-object `fields`, arrays). Reported as `<sectionId>.*` since the keys inside are
 *     unrecoverable; a `sections` value that is not an object at all reports as `sections`.
 *   - (`read_only` is tagged by the top-level loop in `saveGuidelineInPlace`, not here.)
 *
 * The values of dropped entries do NOT propagate into the merged payload. Save-what-you-recognize
 * stands: dropping-and-reporting beats rejecting the whole patch (which would force the AM to
 * manually find the bad key).
 */
function extractPatchedFields(
  patch: Partial<EditorialGuidelinePayload>,
  indexes: FieldKeyIndexes = NEWSROOM_INDEXES,
): { patched: PatchedField[]; droppedKeys: DroppedPatchKey[] } {
  const out: PatchedField[] = []
  const dropped: DroppedPatchKey[] = []
  const sections = patch.sections
  if (!sections) return { patched: out, droppedKeys: dropped }
  if (typeof sections !== 'object' || Array.isArray(sections)) {
    // `sections` itself is unwalkable — report the whole subtree rather than pretending the
    // patch was empty. (Object.entries over a string would "walk" its characters.)
    dropped.push({ key: 'sections', reason: 'malformed' })
    return { patched: out, droppedKeys: dropped }
  }

  for (const [sectionId, sectionValue] of Object.entries(sections)) {
    const sv = sectionValue as EditorialGuidelineSectionValue | null | undefined
    const fields = sv?.fields
    if (sv === null || typeof sv !== 'object' || Array.isArray(sv) || !fields || typeof fields !== 'object' || Array.isArray(fields)) {
      // Malformed shape — previously skipped in silence, which made the envelope claim an
      // exhaustiveness it didn't have. The synthetic `.*` says "everything under this id".
      dropped.push({ key: `${sectionId}.*`, reason: 'malformed' })
      continue
    }

    for (const [fieldKey, fv] of Object.entries(fields)) {
      if (!indexes.fieldIndex.has(fieldKey)) {
        dropped.push({ key: `${sectionId}.fields.${fieldKey}`, reason: 'unknown' })
        continue
      }
      if (indexes.fieldSection.get(fieldKey) !== sectionId) {
        // Known key, wrong enclosing section (finding 4). NOTE: a §13 key smuggled under a wrong
        // section lands here (dropped + reported) rather than in the needs_tech_immutable 400 —
        // either way the value never persists; correctly-placed §13 keys still 400 below.
        dropped.push({ key: `${sectionId}.fields.${fieldKey}`, reason: 'misplaced' })
        continue
      }
      const patched = fv as EditorialGuidelineFieldValueWithMarker
      out.push({
        sectionId,
        fieldKey,
        newValue: patched?.value,
        patchedMarker: typeof patched?.marker === 'string' ? patched.marker : undefined,
      })
    }
  }
  return { patched: out, droppedKeys: dropped }
}

/**
 * Markers a `system` write may set on a field.
 *
 * The two confirmation markers are excluded by name: they mean a person vouched, and nothing
 * running without a person may assert one.
 */
const SYSTEM_DECLARABLE_MARKERS: ReadonlySet<string> = new Set<StatusMarker>([
  'INFERRED',
  'INFERRED_NEEDS_VALIDATION',
  'DEFAULT_APPLIED',
  'NEEDS_INTERVIEW',
])

function isSystemDeclarableMarker(marker: string): marker is StatusMarker {
  return SYSTEM_DECLARABLE_MARKERS.has(marker)
}

export async function saveGuidelineInPlace(
  client: SupabaseClient,
  params: SaveGuidelineInPlaceParams,
): Promise<SaveGuidelineResult> {
  const { versionId, jsonPayloadPatch, expectedVersion, editSource, actor } = params
  // One timestamp for the whole save, so two facts confirmed in the same click sort together.
  const confirmedAt = new Date().toISOString()

  // ─── §13 guard: AM/extractor sources may never touch a needs_tech field ───
  // §13 (CMS / social credentials) is permanently NEEDS_TECH per R23. The
  // extractor's per-field shape check already drops NEEDS_TECH-targeted
  // overrides before the merge dialog (U4 spec), but this is defense in
  // depth: even a forged extractor_apply patch or a future bug in the
  // extractor pipeline cannot bypass §13 stickiness at the persistence
  // boundary. We check BEFORE the read so a malformed direct API call
  // fails fast without spending a round trip on the DB.
  //
  // C-010: the §13 check runs over the spec-known patched fields only —
  // a forged key like `sections.section_13.fields["not_a_real_§13_key"]`
  // gets dropped by extractPatchedFields below (unknown key) rather than
  // being silently allowed to bypass the guard.
  //
  // B5 / sec-10: `editSource: 'system'` skips both the §13 guard and the
  // marker transition. In practice it's used only for top-level metadata
  // writes (`last_extraction_at`) that don't touch any section field. If
  // a future system writer ever submits a section-field patch (it never
  // should), the patch would still be merged but markers would NOT
  // transition — that's deliberate, system writes should not claim AM or
  // interview confirmation.
  //
  // ENG-2209: the guard reads the patch against the newsroom (global) index, before the read, as
  // it always has; no product field is offline-handled. Which keys the patch may actually WRITE
  // depends on the rulebook, so that extraction (and its dropped-keys warning) waits for the row.
  if (editSource !== 'system') {
    for (const p of extractPatchedFields(jsonPayloadPatch).patched) {
      if (isNeedsTechField(p.fieldKey)) {
        return { status: 'needs_tech_immutable', fieldKey: p.fieldKey }
      }
    }
  }

  // ─── Step 1: read current row (for json_payload + markers) ───
  const { data: currentRow, error: readErr } = await client
    .from('editorial_guideline_versions')
    .select('id, version, json_payload, is_current, is_approved, editorial_guideline_id')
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
    is_current: boolean
    is_approved: boolean
    editorial_guideline_id: string
  }

  // C-002: short-circuit when the row is no longer current. A concurrent
  // rollback can flip is_current=false between the AM's edit and the CAS
  // UPDATE — without this gate, the saver would silently persist into a
  // stranded version the AM no longer sees.
  if (!current.is_current) {
    const { data: reread } = await client
      .from('editorial_guideline_versions')
      .select('id, version')
      .eq('editorial_guideline_id', current.editorial_guideline_id)
      .eq('is_current', true)
      .maybeSingle()
    const rereadRow = reread as { id?: string; version?: number } | null
    return {
      status: 'not_current',
      currentVersionId: rereadRow?.id ?? null,
      currentVersion: rereadRow?.version ?? null,
    }
  }

  if (current.version !== expectedVersion) {
    return { status: 'stale', currentVersion: current.version }
  }

  // ─── Step 2: build the new json_payload by merging the patch in ───
  const currentPayload = (current.json_payload ?? {}) as Record<string, unknown>
  const nextPayload: Record<string, unknown> = { ...currentPayload }
  // ENG-2209: a product rulebook's patch is read against the product list (see PRODUCT_INDEXES).
  const extraction = extractPatchedFields(
    jsonPayloadPatch,
    isProductRulesPayload(currentPayload) ? PRODUCT_INDEXES : NEWSROOM_INDEXES,
  )
  if (extraction.droppedKeys.length > 0) {
    // C-010: structured warning so ops can see forged/stale keys land here.
    console.warn(
      '[editorial-guideline-saver] dropping unknown field keys from patch',
      {
        versionId,
        editSource,
        droppedKeys: extraction.droppedKeys,
      },
    )
  }

  // sec-08: top-level keys — allowlist only. Anything outside
  // ALLOWED_TOP_LEVEL_KEYS is dropped with a warning. `schema_version` is
  // recognized but never overwritten via patch.
  //
  // U16 (R47): dropped top-level keys are collected alongside the field-level drops from
  // `extractPatchedFields` and returned on the ok result — the drop itself stays a warn-and-skip
  // (save-what-you-recognize), but it is no longer invisible to the caller. Each entry carries a
  // reason: `read_only` (recognized, deliberately unwritable — not data loss) vs `unknown`
  // (the alarming class the editor warns about).
  const droppedTopLevelKeys: DroppedPatchKey[] = []
  /** Fact fields whose patch was not an array — see the merge loop below. */
  const droppedFactFields: DroppedPatchKey[] = []
  for (const [key, value] of Object.entries(jsonPayloadPatch)) {
    if (key === 'sections') continue
    if (READ_ONLY_TOP_LEVEL_KEYS.has(key)) {
      console.warn(
        '[editorial-guideline-saver] dropping read-only top-level key from patch',
        { versionId, editSource, key },
      )
      droppedTopLevelKeys.push({ key, reason: 'read_only' })
      continue
    }
    if (!ALLOWED_TOP_LEVEL_KEYS.has(key)) {
      console.warn(
        '[editorial-guideline-saver] dropping unknown top-level key from patch',
        { versionId, editSource, key },
      )
      droppedTopLevelKeys.push({ key, reason: 'unknown' })
      continue
    }
    // ENG-126: validate the declaration AT WRITE, where the operator is at the keyboard.
    //
    // `parseDeclaration` throws on an unknown pattern id, and the seam catches that throw and
    // degrades to "skip this piece". So an unvalidated typo (`em_dash` for `em-dash`) would be
    // accepted here and then silently disable the filter for that workspace forever, with the only
    // trace a refusal string inside a jsonb column nothing reads. Reject it now instead.
    if (key === SLOP_FILTER_PAYLOAD_KEY) {
      try {
        parseDeclaration(value)
      } catch (e) {
        return { status: 'invalid', reason: `slop_filter: ${(e as Error).message}` }
      }
    }
    nextPayload[key] = value as unknown
  }

  // Sections: merge per-field. For every touched field, compute the new marker
  // via the transition rule unless the patch carries an explicit marker.
  // (We already extracted patched fields at the top of the function for the
  // §13 + unknown-key guard — reuse that result here.)
  const patchedFields = extraction.patched
  if (patchedFields.length > 0) {
    const currentSections = (currentPayload.sections ?? {}) as Record<string, unknown>
    const nextSections: Record<string, EditorialGuidelineSectionValue> = {
      ...(currentSections as Record<string, EditorialGuidelineSectionValue>),
    }

    // U2's transition table accepts `'am_inline' | 'extractor'`. The route-side
    // term `'extractor_apply'` collapses to `'extractor'` for marker logic.
    // B5 / sec-10: `'system'` writes preserve the existing marker — system
    // writes don't claim AM or interview confirmation.
    const transitionSource: 'am_inline' | 'extractor' | null =
      editSource === 'am_inline'
        ? 'am_inline'
        : editSource === 'extractor_apply'
          ? 'extractor'
          : null

    for (const p of patchedFields) {
      const sectionCurrent = (currentSections[p.sectionId] ?? { fields: {} }) as
        EditorialGuidelineSectionValue
      const sectionNext = (nextSections[p.sectionId] ?? { fields: {} }) as
        EditorialGuidelineSectionValue

      const fieldCurrent = sectionCurrent.fields?.[p.fieldKey] as
        | EditorialGuidelineFieldValueWithMarker
        | undefined

      // Existing marker; default to whatever the field descriptor says.
      // C-009: cast through the imported `StatusMarker` union rather than a
      // hand-spelled literal list — keeps this in sync if the union grows.
      const currentMarker = (fieldCurrent?.marker as StatusMarker | undefined) ?? 'INFERRED'

      // For `'system'` writes, transitionSource is null — preserve the
      // existing marker rather than claiming AM/interview confirmation.
      //
      // ─── Except when a system write STATES the marker (ENG-404 U10) ───
      //
      // `patchedMarker` was extracted and then read by nothing, so a system writer's declared
      // marker was silently discarded: the company-facts research merge asked for
      // `INFERRED_NEEDS_VALIDATION` on every sweep and got whatever the field already had. It is
      // honoured here for `system` only — `edit_source: 'system'` is rejected at every API route,
      // so no client can reach this — and NEVER for a confirmation marker, because a machine write
      // may not claim that a human vouched for anything.
      const declaredMarker =
        transitionSource === null && p.patchedMarker && isSystemDeclarableMarker(p.patchedMarker)
          ? p.patchedMarker
          : null
      const newMarker = transitionSource
        ? transitionMarkerOnEdit(currentMarker, transitionSource)
        : (declaredMarker ?? currentMarker)

      // ENG-404 U11 (R27) — a company-fact list is never stored as the client sent it. The
      // confirmation stamps are the audit record of who vouched for a claim about a real company,
      // so they are computed here against what is already stored, from the verified actor.
      //
      // A non-array patch for a fact field is DROPPED, not reconciled. `reconcileFactStamps` reads
      // through `readFacts`, which answers `[]` for anything that is not an array — so storing its
      // result would turn a malformed patch into the silent deletion of every confirmed fact in
      // that field. Dropping it leaves the stored facts alone and tells the caller, through the
      // same `dropped_keys` envelope that already reports every other discarded entry.
      let newValue: unknown
      if (isCompanyFactField(p.fieldKey)) {
        if (!Array.isArray(p.newValue)) {
          console.warn('[editorial-guideline-saver] dropping non-array company-fact patch', {
            versionId,
            editSource,
            fieldKey: p.fieldKey,
          })
          droppedFactFields.push({ key: `${p.sectionId}.fields.${p.fieldKey}`, reason: 'malformed' })
          continue
        }
        newValue = reconcileFactStamps(fieldCurrent?.value, p.newValue, actor, confirmedAt)
      } else {
        newValue = p.newValue
      }

      // ENG-2209: a list a chat check confirmed keeps that marker through a save that leaves its
      // content unchanged (the editor re-sends a field it did not edit); a save that changes it
      // takes the normal marker above.
      const keepChatCheck =
        currentMarker === CHAT_CHECK_MARKER && JSON.stringify(fieldCurrent?.value) === JSON.stringify(newValue)
      const newFieldValue: EditorialGuidelineFieldValueWithMarker = keepChatCheck
        ? { ...fieldCurrent!, value: newValue }
        : { value: newValue, marker: newMarker }

      const nextFields = {
        ...(sectionNext.fields ?? {}),
        [p.fieldKey]: newFieldValue,
      }
      nextSections[p.sectionId] = { fields: nextFields }
    }

    nextPayload.sections = nextSections
  }

  // ─── Step 3: CAS UPDATE — real predicate (id + version + is_current=true) ───
  // C-002: is_current=true in the predicate closes the rollback race. If a
  // concurrent rollback flips this row's is_current=false between Step 1
  // and Step 3, the CAS UPDATE returns 0 rows and we fall through to the
  // recovery branch — same UX as a CAS miss, with `not_current` reported
  // when the row has been demoted.
  const nextVersion = expectedVersion + 1
  // O2: render `rendered_markdown` on save so a DRAFT never carries the NULL a fresh insert ships
  // with — that NULL is what kept `loadBrandIdentity` from ever feeding the agent.
  //
  // ─── But NEVER on an approved row (sec/correctness review, #354) ───
  //
  // An APPROVED row carries TWO approval-time snapshots (U16 · KTD19): `rendered_markdown` (the
  // full document — export endpoint, human surfaces, and the loader's fallback for pre-U16
  // approvals) and `rendered_generation_markdown` (the asserted business rules —
  // `loadBrandIdentity` prefers this for the agent's brand document). The saver may touch NEITHER
  // on an approved row. Writing here would mean a 1Hz autosave silently republishes half-typed
  // text to a live client's agent while `is_approved` still reads true — approval would stop
  // being the gate on what the agent reads. (The draft render below writes `rendered_markdown`
  // only; a draft needs no generation view because the loader reads approved rows exclusively,
  // and approval writes both snapshots.)
  //
  // Skipping it is only safe because re-approval publishes: `approveCurrentVersion` re-renders an
  // approved row that has been edited since (`version > version_at_approval`) rather than
  // short-circuiting on `is_approved` alone. That pairing is load-bearing in both directions — if
  // this write comes back, approval stops gating; if re-approval stops re-rendering, edits can
  // never reach the agent at all. The version bump here is what lights the UI's "Recent changes are
  // awaiting approval" indicator, which is only honest if this write is skipped. The sibling
  // brand-research merge follows the same rule. One rule, every site: the
  // render mirrors the draft; only approval moves the approved snapshot.
  //
  // Guard the render like the sibling insert/merge sites do: json_payload is the source of truth,
  // so a render throw (an unexpected value shape reaching the renderer) must NEVER fail the field
  // save — that would silently lose the human's edit on a 1Hz autosave. Approve re-renders anyway.
  //
  // `=== false`, not `!is_approved`: the column is `boolean NOT NULL DEFAULT false`, so the two are
  // identical for every row the DB can return — they differ only if `is_approved` goes missing from
  // the Step-1 SELECT, which this unchecked `as {...}` cast would not catch. This repo has shipped
  // exactly that drift before (a hand-rolled SELECT dropped a field, hidden by the cast). Under
  // drift, `=== false` skips the render (a draft keeps its NULL until approve renders it — benign
  // and self-healing) while `!is_approved` would publish unreviewed text to a live agent. Fail
  // toward the harmless one.
  const updateFields: Record<string, unknown> = { json_payload: nextPayload, version: nextVersion }
  try {
    updateFields.rendered_markdown = renderGuidelineMarkdown(
      nextPayload as unknown as EditorialGuidelinePayload,
    )
    updateFields.rendered_generation_markdown = renderGuidelineGenerationMarkdown(
      nextPayload as unknown as EditorialGuidelinePayload,
    )
  } catch (err) {
    // FAIL CLOSED. Saving the payload while skipping the render is what this used to do, and under
    // liveness it would leave the stored markdown — the thing the writer reads — disagreeing with
    // the payload the operator can see in the editor. That is the invisible-dead-edit bug, rebuilt
    // by its own fix. Better to lose one save loudly than to persist a row that lies quietly.
    console.error('[editorial-guideline-saver] render threw — save REJECTED, nothing written', {
      versionId,
      fieldKey: patchedFields[0]?.fieldKey ?? '(unknown)',
      error: (err as Error).message,
    })
    return {
      status: 'render_failed',
      fieldKey: patchedFields[0]?.fieldKey ?? '(unknown)',
      reason: (err as Error).message,
    }
  }
  const { data: updatedRows, error: updateErr } = await client
    .from('editorial_guideline_versions')
    .update(updateFields)
    .eq('id', versionId)
    .eq('version', expectedVersion)
    .eq('is_current', true)
    .select('version, json_payload')

  if (updateErr) {
    throw new Error(
      `Failed to CAS-update editorial_guideline_version ${versionId}: ${updateErr.message}`,
    )
  }

  const updated = Array.isArray(updatedRows) ? updatedRows[0] : updatedRows
  if (!updated) {
    // CAS miss — either:
    //   (a) another writer bumped `version` (classic stale), or
    //   (b) a rollback flipped `is_current=false` (not_current)
    //
    // Re-read by id to disambiguate. If the row is still current, surface
    // the version as `stale`. If the row is no longer current, surface
    // `not_current` plus the parent guideline's new current row id/version
    // so the client can navigate cleanly.
    const { data: reread } = await client
      .from('editorial_guideline_versions')
      .select('version, is_current, editorial_guideline_id')
      .eq('id', versionId)
      .maybeSingle()
    const rereadRow = reread as
      | {
          version?: number
          is_current?: boolean
          editorial_guideline_id?: string
        }
      | null

    if (rereadRow && rereadRow.is_current === false) {
      // The row was demoted by a concurrent rollback. Look up the current
      // version for the parent guideline so the client can navigate.
      let currentVersionId: string | null = null
      let currentVersionNum: number | null = null
      if (rereadRow.editorial_guideline_id) {
        const { data: nowCurrent } = await client
          .from('editorial_guideline_versions')
          .select('id, version')
          .eq('editorial_guideline_id', rereadRow.editorial_guideline_id)
          .eq('is_current', true)
          .maybeSingle()
        const nc = nowCurrent as { id?: string; version?: number } | null
        currentVersionId = nc?.id ?? null
        currentVersionNum = nc?.version ?? null
      }
      return {
        status: 'not_current',
        currentVersionId,
        currentVersion: currentVersionNum,
      }
    }

    return {
      status: 'stale',
      currentVersion: rereadRow?.version ?? expectedVersion,
    }
  }

  return {
    status: 'ok',
    newVersion: (updated as { version: number }).version,
    jsonPayload: (updated as { json_payload: EditorialGuidelinePayload }).json_payload,
    // U16 (R47): field-level drops (C-010/misplaced/malformed) + top-level drops (sec-08 +
    // read-only), in patch order.
    droppedKeys: [...extraction.droppedKeys, ...droppedTopLevelKeys, ...droppedFactFields],
  }
}
