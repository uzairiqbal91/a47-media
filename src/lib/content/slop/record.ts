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
 * The marker bounds OUR re-entry, not an adversary's. Nothing downstream may treat "carries a
 * marker" as "was filtered", and nothing may treat the record as evidence of anything.
 *
 * The durable boundary is NOT uniform, and an earlier version of this comment got it wrong in both
 * directions. Verified against the schema:
 *   - `runs.metadata` is SERVER-MANAGED. `runs_workspace_anchor_protect` (20260723) is a BEFORE
 *     UPDATE trigger raising 42501 on any non-service-role change to it. Not client-forgeable.
 *   - `content_outputs` IS client-writable under `content_outputs_update_own` with no column guard.
 *   - `story_scenes.slop_filter` is UPDATE-guarded by `story_studio_block_client_writes` but can be
 *     set at INSERT, because that guard is deliberately UPDATE-only (an INSERT arm would 42501 every
 *     storyboard generation).
 *
 * So a forged marker is reachable on two of the three, and its only effect there is a SKIPPED filter
 * pass on the forger's own content. That is an accepted degradation (KTD6). Do not use the
 * server-managed status of `runs.metadata` to argue the record may be trusted — R19 forbids reading
 * it as evidence regardless of who can write it.
 *
 * The Sources footnote is NOT the mechanism. It is appended on the text path alone, so five of the
 * six seams would otherwise carry no re-entry evidence at all — the structural-marker check is an
 * additional, text-seam-only belt.
 */

import type { PatternId, Surface } from './catalogue'
import type { GuardRefusal } from './guards'
import type { SeamId } from './seam-ceilings'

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
  /**
   * ENG-447 (KTD10) — words in the text that SHIPPED, and the tells still in it.
   *
   * WHY `fired` COULD NOT SERVE THE TILE.
   * ------------------------------------
   * `fired` counts the WRITER'S DRAFT — what the scan found before any repair. A post-generation
   * filter never lowers it, and cannot: the draft is the draft. A "tells per 1,000 words" tile built
   * on `fired` would therefore print the same number through a completely successful switch-on, and
   * the operator watching for the rate to fall would watch a flat line and conclude the feature did
   * nothing. `shippedFired` is a re-scan of the final text with the same resolved rule set, so it
   * measures what a reader actually meets.
   *
   * Both are OPTIONAL and `SLOP_RECORD_VERSION` does not change, because every record written before
   * ENG-447 is still a valid record — it simply predates the fields. Bumping the version would have
   * made `readRecord` return null for all of them, discarding the 30-day history the tile's own
   * baseline comes from. The tile's live-config filter is what partitions old from new, not a
   * version number.
   */
  readonly words?: number
  readonly shippedFired?: ReadonlyArray<{ readonly patternId: PatternId; readonly instances: number }>
  /**
   * ENG-448 — the text as the WRITER produced it, before the deterministic swaps touched it.
   *
   * Stored ONLY on the article seam's deterministic pass, and only when the swaps actually changed
   * something. It exists for one consumer: the ENG-272 voice test's PRE arm.
   *
   * WHY IT CANNOT BE RECONSTRUCTED INSTEAD, which was the first design and it failed on live data.
   * ---------------------------------------------------------------------------------------------
   * The record's `edits` carry offsets into the writer's text, so reverse-applying them looks like
   * it should recover it from a later copy. It does — but only from a copy that is still the string
   * the filter produced. The enforcement loop's `originalText` IS that string, so a loop-edited run
   * reconstructs perfectly.
   *
   * A SWAPS-ONLY run has no such copy. The only later text is the SHIPPED body, and between the
   * seam and storage the pipeline appends the Sources footnote, inserts inline images, and may run
   * the article-requirements repair — so the offsets point into different characters, or into an
   * image placeholder that did not exist when the record was written. Measured on the first 22
   * post-flip runs: 7 of them (32%) refused reconstruction, and every one was a swaps-only run.
   *
   * Refusing is the safe behaviour — a half-undone body is the one string it would be worst to judge
   * — but the pairs it discards are precisely the PURE ENG-447 effect, the ones where the swaps are
   * the only thing that changed. Excluding them would have biased R16 toward re-measuring the loop,
   * which ENG-272 already measured in August.
   *
   * The cost is one extra copy of an article body on runs the swaps changed. `originalText` on the
   * loop's record is the same trade for the same reason.
   */
  readonly preSwapText?: string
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
  words?: number
  shippedFired?: ReadonlyArray<{ readonly patternId: PatternId; readonly instances: number }>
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
    // Explicit zeroes, never absent. The tile divides by `words`; an undefined here would either
    // throw in the loader or coerce to a rate of zero, and a disabled workspace would read as a
    // clean one — the same confusion between "no tells" and "no measurement" that `emptyRecord`
    // itself exists to prevent.
    words: params.words ?? 0,
    shippedFired: params.shippedFired ?? [],
  }
}

// ── R18: the payload that has no text to filter ─────────────────────────────────────────────────

/**
 * ENG-447 U4 (R18, KTD9) — the record for a run whose payload carries NO reader-facing text.
 *
 * WHY IT IS NOT A SEAM RECORD.
 * ---------------------------
 * Five completed video runs in the 30 days to 2026-08-29 wrote no filter record at all. One of the
 * two shapes behind that is the agent media bridge's: a payload that is a POINTER to a generated
 * media file (`kind`, `modality`, `source_generation_id`), created at the run insert and never
 * passing through any seam. There is nothing to filter and never will be.
 *
 * The obvious move — invent an `agent-media-pointer` seam so the record can be keyed like every
 * other — was tried and rejected. A seam id obliges a `SEAM_CEILINGS` row, and every row asserts a
 * positive time budget for filter work. This path does no filter work, so the row would have had to
 * state a budget that is a fiction, and `no seam has a negative or zero residual` would have been
 * satisfied by a number nobody could defend.
 *
 * So this is its own key. The coverage claim R18 makes is "every completed run carries a record of
 * one kind or the other", and a checker reads both keys; what it must never do is read an ABSENCE
 * as "no text", because absence is also what a missing field reader looks like. That ambiguity is
 * what cost the time.
 */
export const SLOP_NO_TEXT_KEY = 'slop_filter_no_text'

export interface SlopNoTextRecord {
  readonly version: typeof SLOP_RECORD_VERSION
  readonly at: string
  /** Why there was nothing to filter. A payload SHAPE, never a failure. */
  readonly reason: 'no-reader-facing-text'
  /** What the payload was, so the claim is checkable against the row rather than trusted. */
  readonly payloadKind: string
}

export function withNoReaderFacingTextRecord(
  metadata: unknown,
  params: { at?: string; payloadKind: string },
): Record<string, unknown> {
  return {
    ...objectOrEmpty(metadata),
    [SLOP_NO_TEXT_KEY]: {
      version: SLOP_RECORD_VERSION,
      at: params.at ?? new Date().toISOString(),
      reason: 'no-reader-facing-text',
      payloadKind: params.payloadKind,
    } satisfies SlopNoTextRecord,
  }
}

/** True when this run was explicitly recorded as having no reader-facing text. Never inferred. */
export function hasNoReaderFacingTextRecord(metadata: unknown): boolean {
  const raw = objectOrEmpty(metadata)[SLOP_NO_TEXT_KEY]
  if (!raw || typeof raw !== 'object') return false
  return (raw as Partial<SlopNoTextRecord>).reason === 'no-reader-facing-text'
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
 * R17's precondition, SCOPED TO THE SEAM.
 *
 * The marker is a property of the artifact a seam filtered, and several seams persist onto ONE row.
 * `runs.metadata` is written by the graphic-storyboard seam and then read by the carousel and
 * text/audio seams in the same run, so an unscoped marker meant the first seam to run disarmed
 * every later one — the reader-facing carousel copy was skipped as 're-entry' having never been
 * scanned. Keyed per seam, each artifact's re-entry bound is its own.
 */
export function hasFilteredMarker(metadata: unknown, seam: SeamId): boolean {
  const bag = markerBag(metadata)
  if (!bag) return false
  // Rows written before the marker was scoped carry a flat `{ filtered_at, version }`. Treated as
  // "already filtered" for EVERY seam — the conservative reading.
  //
  // Reachable two ways, not one: a genuine pre-scoping row, OR a forged value on the surfaces that
  // accept one (`content_outputs` via its update policy, `story_scenes.slop_filter` at INSERT). On
  // `runs.metadata` the 20260723 trigger makes it server-managed. In every case the effect is a
  // skipped pass on the forger's own content, which KTD6 accepts.
  if (typeof (bag as Partial<FilteredMarker>).filtered_at === 'string') return true
  const entry = bag[seam]
  return !!entry && typeof entry === 'object' && typeof (entry as Partial<FilteredMarker>).filtered_at === 'string'
}

function markerBag(metadata: unknown): Record<string, unknown> | null {
  if (!metadata || typeof metadata !== 'object') return null
  const bag = (metadata as Record<string, unknown>)[SLOP_FILTER_MARKER_KEY]
  if (!bag || typeof bag !== 'object' || Array.isArray(bag)) return null
  return bag as Record<string, unknown>
}

function objectOrEmpty(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {}
}

/**
 * The RECORD half of the legacy-shape rule, which the marker half already had.
 *
 * A flat record (`{version: 1, filteredAt, edits, …}`) is not a per-seam bag. Spreading it as a base
 * left `version: 1` sitting beside the seam keys, and `readRecord`'s legacy branch — which tests the
 * top level first — then returned the FLAT object for every seam, permanently shadowing the record
 * that was just written. The marker path drops a legacy flat value for exactly this reason; this is
 * the same rule, applied to the sibling key.
 */
function perSeamRecordBag(value: unknown): Record<string, unknown> {
  const bag = objectOrEmpty(value)
  return (bag as Partial<SlopChangeRecord>).version === SLOP_RECORD_VERSION ? {} : bag
}

/**
 * Merge a seam's record into an existing metadata object WITHOUT writing the R17 marker.
 *
 * The failure paths use this. Stamping the marker on a declaration-load failure or a filter crash
 * converted a transient fault into a permanent, silent exemption: the retry read the marker, said
 * 're-entry', and that artifact was never filterable again.
 */
export function withFilterRecordOnly(
  metadata: unknown,
  record: SlopChangeRecord,
  seam: SeamId,
): Record<string, unknown> {
  const base = objectOrEmpty(metadata)
  return {
    ...base,
    [SLOP_RECORD_KEY]: { ...perSeamRecordBag(base[SLOP_RECORD_KEY]), [seam]: record },
  }
}

/**
 * Merge the marker and the record into an existing metadata object, under this seam's key.
 *
 * Non-mutating, and it MERGES at both levels: a seam's metadata carries other keys the pipeline
 * reads back, and a sibling seam's marker and record on the same row must survive this write.
 */
export function withFilterMetadata(
  metadata: unknown,
  record: SlopChangeRecord,
  seam: SeamId,
): Record<string, unknown> {
  const base = objectOrEmpty(metadata)
  const priorMarkers = markerBag(metadata)
  // A legacy flat marker is not a per-seam bag; drop it rather than nesting it under a seam name.
  const markers = priorMarkers && typeof (priorMarkers as Partial<FilteredMarker>).filtered_at !== 'string'
    ? { ...priorMarkers }
    : {}
  return {
    ...base,
    [SLOP_FILTER_MARKER_KEY]: {
      ...markers,
      [seam]: { filtered_at: record.filteredAt, version: SLOP_RECORD_VERSION } satisfies FilteredMarker,
    },
    [SLOP_RECORD_KEY]: { ...perSeamRecordBag(base[SLOP_RECORD_KEY]), [seam]: record },
  }
}

/**
 * Fold several fields' records into ONE record for the artifact.
 *
 * A multi-field seam produces a record per field. Assigning them in turn kept only the last, so a
 * 10-slide carousel persisted the caption's (usually empty) result and 20 fields' findings were
 * computed, serialised and dropped — on exactly the seams where the cost concentrates.
 */
export function mergeRecords(records: readonly SlopChangeRecord[], fallback: SlopChangeRecord): SlopChangeRecord {
  if (records.length === 0) return fallback
  if (records.length === 1) return records[0]!
  const fired = new Map<PatternId, number>()
  const shippedFired = new Map<PatternId, number>()
  for (const r of records) {
    for (const f of r.fired) fired.set(f.patternId, (fired.get(f.patternId) ?? 0) + f.instances)
    // ENG-447 — the artifact's rate is over its whole reader-facing text, so a 10-slide carousel's
    // words and residual tells sum across slides exactly as `fired` already does. A per-field
    // rate would divide each slide's tells by that slide's handful of words and produce a number
    // an order of magnitude off the article seam's.
    for (const f of r.shippedFired ?? []) {
      shippedFired.set(f.patternId, (shippedFired.get(f.patternId) ?? 0) + f.instances)
    }
  }
  const head = records[0]!
  return {
    ...head,
    words: records.reduce((n, r) => n + (r.words ?? 0), 0),
    shippedFired: Array.from(shippedFired.entries()).map(([patternId, instances]) => ({ patternId, instances })),
    fired: Array.from(fired.entries()).map(([patternId, instances]) => ({ patternId, instances })),
    edits: records.flatMap((r) => r.edits),
    refusals: records.flatMap((r) => r.refusals),
    unfiltered: records.flatMap((r) => r.unfiltered),
    observations: records.flatMap((r) => r.observations),
    rewrites: records.reduce(
      (acc, r) => ({
        attempted: acc.attempted + r.rewrites.attempted,
        applied: acc.applied + r.rewrites.applied,
        refused: acc.refused + r.rewrites.refused,
        failed: acc.failed + r.rewrites.failed,
        cappedOut: acc.cappedOut + r.rewrites.cappedOut,
      }),
      { attempted: 0, applied: 0, refused: 0, failed: 0, cappedOut: 0 },
    ),
  }
}

/** Read a seam's record back for debugging. Never for a decision — R19 forbids it. */
export function readRecord(metadata: unknown, seam: SeamId): SlopChangeRecord | null {
  if (!metadata || typeof metadata !== 'object') return null
  const bag = (metadata as Record<string, unknown>)[SLOP_RECORD_KEY]
  if (!bag || typeof bag !== 'object') return null
  // Legacy flat record, written before records were scoped per seam.
  const raw = (bag as Partial<SlopChangeRecord>).version === SLOP_RECORD_VERSION
    ? bag
    : (bag as Record<string, unknown>)[seam]
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Partial<SlopChangeRecord>
  return record.version === SLOP_RECORD_VERSION ? (record as SlopChangeRecord) : null
}
