/**
 * ENG-126 U9 — the change record, and the R17 re-entry marker beside it (R17, R19, KTD6).
 *
 * TWO KEYS, AND THEY ARE NOT THE SAME CONTROL
 * -------------------------------------------
 * `SLOP_FILTER_MARKER_KEY` is R17's re-entry precondition: the filter writes it onto the persisted
 * artifact and refuses to run on anything already carrying it. `SLOP_RECORD_KEY` is R19's advisory
 * telemetry: which patterns fired, which spans moved, which rewrites a guard refused, what the cap
 * left unfiltered.
 *
 * They are separate keys because R19 is explicit that the record "is never read as evidence by a
 * gate, a guard, or the R17 precondition". Folding the marker into the record would make one of
 * them read the other, which is precisely the coupling the requirement forbids.
 *
 * NEITHER IS TRUSTED ON READ (KTD6)
 * ---------------------------------
 * `content_outputs` and `runs` are both client-writable under their `*_update_own` RLS policies, so
 * a forged marker's only effect is a SKIPPED filter pass. That is an accepted degradation, not a
 * trusted control: the marker bounds OUR re-entry, not an adversary's. Nothing downstream may treat
 * "carries a marker" as "was filtered", and nothing may treat the record as evidence of anything.
 *
 * The Sources footnote is NOT the mechanism. It is appended on the text path alone, so five of the
 * six seams would otherwise carry no re-entry evidence at all — the structural-marker check is an
 * additional, text-seam-only belt.
 */

import type { PatternId, Surface } from './catalogue'
import type { GuardRefusal } from './guards'

export const SLOP_FILTER_MARKER_KEY = 'slop_filtered_at'
export const SLOP_RECORD_KEY = 'slop_filter_record'
export const SLOP_RECORD_VERSION = 1

export interface SlopEditRecord {
  readonly patternId: PatternId
  readonly start: number
  readonly end: number
  readonly before: string
  readonly after: string
  readonly subclass?: string
}

export interface SlopRefusalRecord {
  readonly patternId?: PatternId
  readonly guard: string
  readonly detail: string
}

export interface SlopUnfilteredRecord {
  readonly patternId: PatternId
  readonly start: number
  readonly end: number
  readonly match: string
  readonly reason: string
  /**
   * The per-instance sub-classification, where the rule has one.
   *
   * Load-bearing for em dashes and nothing else, but load-bearing THERE: they are ~half of all
   * flags, their repair class is decided per instance, and the whole cost argument for the
   * structural stage turns on how many are `appositive` (repairable for free) versus
   * `independent-clause` / `paired-*` / `colon-substitute` (a model call each, or nothing).
   *
   * It was computed and then dropped on the way into the record, so every logged em dash read as an
   * undifferentiated `—`. Anyone reading the log to decide whether to switch the filter on would
   * have been reading the one column that answers that question, blank.
   */
  readonly subclass?: string
}

export interface SlopChangeRecord {
  readonly version: typeof SLOP_RECORD_VERSION
  readonly filteredAt: string
  readonly configName: string
  readonly surface: Surface
  /** R27 — true when the workspace kill switch was on; nothing ran. */
  readonly disabled: boolean
  /** R11 — patterns this masthead declared as house style, exempted for this piece. */
  readonly declaredPatterns: readonly PatternId[]
  /** Which patterns fired, and how many instances each produced. */
  readonly fired: ReadonlyArray<{ readonly patternId: PatternId; readonly instances: number }>
  /** Which spans moved. */
  readonly edits: readonly SlopEditRecord[]
  /** Which rewrites a guard refused, and why. */
  readonly refusals: readonly SlopRefusalRecord[]
  /** What the R26 cap, a deadline, or an ambiguity left unfiltered. */
  readonly unfiltered: readonly SlopUnfilteredRecord[]
  readonly rewrites: {
    readonly attempted: number
    readonly applied: number
    readonly refused: number
    readonly failed: number
    readonly cappedOut: number
  }
  /** Observations that gated nothing — entity drift, non-Latin numerals (R8). */
  readonly observations: readonly SlopRefusalRecord[]
}

/**
 * An explicit empty result, distinguishable from the filter not having run at all.
 *
 * "No flags fired" and "no record exists" are different facts, and only one of them means the piece
 * went through the filter.
 */
export function emptyRecord(params: {
  filteredAt: string
  configName: string
  surface: Surface
  disabled?: boolean
  declaredPatterns?: readonly PatternId[]
}): SlopChangeRecord {
  return {
    version: SLOP_RECORD_VERSION,
    filteredAt: params.filteredAt,
    configName: params.configName,
    surface: params.surface,
    disabled: params.disabled ?? false,
    declaredPatterns: params.declaredPatterns ?? [],
    fired: [],
    edits: [],
    refusals: [],
    unfiltered: [],
    rewrites: { attempted: 0, applied: 0, refused: 0, failed: 0, cappedOut: 0 },
    observations: [],
  }
}

export function toRefusalRecords(
  refusals: readonly GuardRefusal[],
  patternId?: PatternId,
): SlopRefusalRecord[] {
  return refusals.map((r) => ({
    ...(patternId === undefined ? {} : { patternId }),
    guard: r.guard,
    detail: r.detail,
  }))
}

// ── R17: the marker ─────────────────────────────────────────────────────────────────────────────

export interface FilteredMarker {
  readonly filtered_at: string
  readonly version: typeof SLOP_RECORD_VERSION
}

/**
 * R17's precondition. Keyed on the marker the filter itself writes — NOT on the Sources footnote,
 * which exists on one seam of six.
 */
export function hasFilteredMarker(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== 'object') return false
  const marker = (metadata as Record<string, unknown>)[SLOP_FILTER_MARKER_KEY]
  if (!marker || typeof marker !== 'object') return false
  return typeof (marker as Partial<FilteredMarker>).filtered_at === 'string'
}

/**
 * Merge the marker and the record into an existing metadata object.
 *
 * Non-mutating, and it MERGES: a seam's metadata carries other keys that the pipeline already reads
 * back, and clobbering them would break work that has nothing to do with this feature.
 */
export function withFilterMetadata(
  metadata: unknown,
  record: SlopChangeRecord,
): Record<string, unknown> {
  const base = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? { ...(metadata as Record<string, unknown>) }
    : {}
  return {
    ...base,
    [SLOP_FILTER_MARKER_KEY]: { filtered_at: record.filteredAt, version: SLOP_RECORD_VERSION } satisfies FilteredMarker,
    [SLOP_RECORD_KEY]: record,
  }
}

/** Read a record back for debugging. Never for a decision — R19 forbids it. */
export function readRecord(metadata: unknown): SlopChangeRecord | null {
  if (!metadata || typeof metadata !== 'object') return null
  const raw = (metadata as Record<string, unknown>)[SLOP_RECORD_KEY]
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Partial<SlopChangeRecord>
  return record.version === SLOP_RECORD_VERSION ? (record as SlopChangeRecord) : null
}
