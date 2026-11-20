/**
 * Editorial Guideline detail types (U2).
 *
 * This module declares the rich detail TypeScript types layered on top of the
 * loose row-types in `src/types/database.ts` (U1). The DB-row module fixes
 * only the top-level JSONB shape (sections-as-Record, question_set-as-unknown,
 * etc.) so it has zero dependencies on this module. The detail types here are
 * imported by the validator (U3), the saver (U3), the orchestrators (U4), the
 * API routes (U5), and the structured-editor UI (U6).
 *
 * Section + field structure is declared by EDITORIAL_GUIDELINE_SECTION_SPEC in
 * `./editorial-guideline-schema.ts`. The payload here is a runtime instance of
 * that spec — each section descriptor maps to a SectionValue; each field
 * descriptor maps to a FieldValueWithMarker.
 *
 * ─── StatusMarker canonical source (M7) ──────────────────────────────
 * This module is the canonical source for `StatusMarker`. The DB-row
 * module (`src/types/database.ts`) re-exports it for backward
 * compatibility so older imports keep compiling. Prefer importing from
 * `@/lib/clients/editorial-guideline-types` in new code.
 */

/**
 * The seven status markers governing how each editorial-guideline field
 * was populated and whether it has been confirmed. The full transition
 * table lives in `editorial-guideline-schema.ts`. This is the single
 * source of truth — `src/types/database.ts` re-exports this union.
 */
export type StatusMarker =
  | 'INFERRED'
  | 'INFERRED_NEEDS_VALIDATION'
  | 'DEFAULT_APPLIED'
  | 'NEEDS_INTERVIEW'
  | 'NEEDS_TECH'
  | 'confirmed by interview'
  | 'confirmed by AM'
  /**
   * ENG-2209 (Andre, 20 Nov) — a product brand's claims or offers list, confirmed because its owner
   * or staff checked that exact rules version in chat (`my_brand` checkRules). Set only by that
   * check, only on `PRODUCT_CONFIRMED_ONLY_FIELD_KEYS`. A Rules-editor save keeps it only while the
   * list's content is unchanged (a change takes the editor's normal marker); a rebuild resets it.
   */
  | 'confirmed by chat check'

/**
 * The markers that mean a PERSON vouched for a field. The one list every reader uses.
 *
 * Listed rather than derived by excluding the machine markers: a marker added to the union in future
 * defaults to NOT confirmed, so a new state cannot start counting as a person's agreement by itself.
 */
const CONFIRMED_STATUS_MARKERS: ReadonlySet<StatusMarker> = new Set<StatusMarker>([
  'confirmed by AM',
  'confirmed by interview',
  'confirmed by chat check',
])

/** Did a person confirm this field (an edit, an interview, or a chat check of the rules)? */
export function isConfirmedMarker(marker: unknown): boolean {
  return typeof marker === 'string' && CONFIRMED_STATUS_MARKERS.has(marker as StatusMarker)
}

/**
 * Top-level payload shape stored in `editorial_guideline_versions.json_payload`.
 *
 * Narrower variant of `EditorialGuidelinePayload` declared in
 * `src/types/database.ts` — sections and question_set are typed strongly here.
 * The validator in U3 narrows from the loose row-type to this shape at the DB
 * read boundary.
 */
export interface EditorialGuidelinePayload {
  schema_version: 1
  /**
   * ENG-2209 — `'product'` on the rules of a brand made in chat (`product-brand-rules.ts`), which
   * use the product section list. Absent on newsroom rules and on every rulebook built before it.
   * Written only by the rebuild; the saver's top-level allowlist does not accept it from a patch.
   */
  rules_template?: 'product'
  /** Keyed by SectionDescriptor.id (e.g. 'section_3', 'appendix_a'). */
  sections: Record<string, EditorialGuidelineSectionValue>
  /** Populated by the Question Generator (U4). Null on freshly-seeded guidelines. */
  question_set: OperationalQuestionSet | null
  /** Debounced auto-saved transcript paste; null when no transcript is pasted. */
  transcript_draft: string | null
  /** ISO timestamp of the last successful extractor run; null on a never-extracted guideline. */
  last_extraction_at: string | null
  /**
   * Last question-generator attempt outcome (B4 / rel-007). Recorded on
   * both success and failure so the AM has a trace when the AI errors —
   * without this, the UI would render "no question set" on reload with no
   * clue why. Cleared on the next successful question set persist (the
   * generator route overwrites `question_set` plus this field together).
   *
   * Optional + nullable because pre-rel-007 drafts may not have it.
   */
  last_question_set_attempt?: QuestionSetAttempt | null
  /**
   * ENG-126 — the anti-slop filter's per-workspace controls (R11, R27, KTD7).
   *
   * It lives on the guideline version rather than on the lens payload because this surface already
   * carries an approval workflow, which makes declaring a house style an APPROVED act. A draft's
   * declaration counts for nothing: the filter's loader only ever reads the current approved row.
   *
   * `declared_patterns` names catalogue pattern ids and never a rate — the declared-style decision
   * was taken over an unconditional ban AND over a rate cap.
   *
   * Optional + nullable: every guideline predating ENG-126 lacks it, and its absence means the full
   * ruleset at full strength (R12).
   */
  slop_filter?: {
    /** R27 — kill switch: disable every rule for this workspace on the next generation. */
    disabled?: boolean
    /** R11 — catalogue pattern ids this masthead declares as its own house style. */
    declared_patterns?: string[]
  } | null
}

/**
 * Outcome record for the Operational Question Generator. Written by the
 * `[guidelineId]/generate-questions` route on both success and failure
 * so the AM's UI can surface "last attempt at X — succeeded / failed
 * because Y". Cleared on the next successful question-set persist.
 */
export interface QuestionSetAttempt {
  /** ISO timestamp the attempt finished. */
  at: string
  status: 'ok' | 'ai_error' | 'parse_error'
  /** Error detail when status != 'ok'. Bounded to ~500 chars by the route. */
  error?: string | null
}

/** Per-section payload — fields keyed by FieldDescriptor.key. */
export interface EditorialGuidelineSectionValue {
  fields: Record<string, EditorialGuidelineFieldValueWithMarker>
}

/**
 * Per-field payload. `value` shape conforms to the field's control type — see
 * EDITORIAL_GUIDELINE_SECTION_SPEC for the per-field control kind. The runtime
 * validator (U3) enforces value-shape vs control kind.
 *
 * `marker_history` is optional and used by the "Edits since approval"
 * indicator (R18) to detect post-approval edits without scanning the full
 * version log.
 */
export interface EditorialGuidelineFieldValueWithMarker {
  value: unknown
  marker: StatusMarker
  marker_history?: Array<{ marker: StatusMarker; at: string }>
}

/**
 * Operational question set produced by the Question Generator (U4).
 *
 * Six fixed blocks corresponding to the six interview categories in
 * `src/lib/clients/editorial-guideline-types.ts`. Block IDs are stable strings so the
 * extractor (U4) and the merge UI (U6/U7) can reason about block-to-section
 * mapping without depending on positional ordering.
 */
export interface OperationalQuestionSet {
  generated_at: string
  blocks: ReadonlyArray<OperationalQuestionBlock>
}

export interface OperationalQuestionBlock {
  block_id: '1' | '2' | '3' | '4' | '5' | '6'
  block_title: string
  probes: ReadonlyArray<OperationalQuestionProbe>
}

export interface OperationalQuestionProbe {
  /** Field keys this probe targets (e.g. ['section_3.banned_beats']). */
  targets: string[]
  question: string
  rationale?: string
}

/**
 * Single per-field override emitted by the Operational Transcript Extractor (U4).
 *
 * The extractor returns an array of these; the merge dialog (U7) lets the AM
 * accept / edit / reject each one. Accepted overrides flow through
 * `transitionMarkerOnEdit(currentMarker, 'extractor')` before being persisted.
 */
export interface FieldOverride {
  field_key: string
  proposed_value: unknown
  evidence_snippet: string
  confidence?: 'high' | 'medium' | 'low'
}

/**
 * Patch shape consumed by `POST /api/clients/[workspaceId]/editorial-
 * guideline/[guidelineId]/save`. Mirrors
 * `Partial<EditorialGuidelinePayload>.sections` so the saver can apply it
 * verbatim. Field keys are FULL dot-notation (e.g.,
 * `section_3.primary_beats`) to match the spec, the seeder's
 * OUTPUT_OVERRIDE contract, and the saver's §13 NEEDS_TECH lookup (which
 * keys by `FieldDescriptor.key`).
 *
 * M6 (B6 review): the type lives here — next to `EditorialGuidelinePayload`
 * — rather than in `EditorialGuidelineEditor.tsx` (a 'use client' file) so
 * route handlers, server helpers, and tests can import it without pulling
 * a client-only module into the server graph.
 */
export type EditorialGuidelineSectionsPatch = Record<
  string,
  { fields: Record<string, { value: unknown }> }
>

/**
 * Edit-source enum stamped on every save → audit row. `am_inline` is the
 * AM typing in the editor; `extractor_apply` is the merge-dialog
 * "Apply" handler. The saver's audit row writes this verbatim so we can
 * reconstruct who/what touched a field later.
 */
export type EditorialGuidelineEditSource = 'am_inline' | 'extractor_apply'

/**
 * U16 (ENG-258 · R47): why the saver discarded a patch key. Lives here — next to the patch shape —
 * so the saver (server), the save route, and the editor (client) all speak one vocabulary without
 * the client graph importing the saver module.
 *
 *   - `unknown`    the key exists nowhere in the spec (forged, stale, or a schema-evolution key
 *                  that needs a code change to land) — the alarming class.
 *   - `misplaced`  a spec-known field key submitted under the WRONG section id. Persisting it
 *                  would create a junk section that renders nowhere; dropped + reported instead.
 *   - `malformed`  a section entry whose shape could not be parsed at all (non-object section,
 *                  missing/non-object `fields`). Reported as `<sectionId>.*` because the
 *                  individual keys inside are unrecoverable.
 *   - `read_only`  a recognized key that is deliberately not writable via patch
 *                  (`schema_version`). Echoed for completeness, but it is not data loss and the
 *                  editor must not present it as such.
 */
export type DroppedKeyReason = 'unknown' | 'misplaced' | 'malformed' | 'read_only'

export interface DroppedPatchKey {
  key: string
  reason: DroppedKeyReason
}
