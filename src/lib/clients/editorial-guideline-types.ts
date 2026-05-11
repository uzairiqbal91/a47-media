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
 * StatusMarker is re-exported so consumers can import it from this module OR
 * from `src/types/database.ts` (where it originates). Both paths resolve to
 * the same union type.
 */
import type { StatusMarker } from '@/types/database'

export type { StatusMarker }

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
 * `docs/ops_interview_framework.md`. Block IDs are stable strings so the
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
