/**
 * ENG-126 U5–U9 — the one function every seam calls (R14, R17, R18, R19; KTD2, KTD6).
 *
 * Six generation seams, one rule module, and no compile-time link between them. Nothing stops a
 * seventh generation path being added later without the filter — the module-graph test bounds which
 * modules may IMPORT this one, but it cannot catch a new seam that imports nothing. This helper at
 * least means every seam that does wire in gets the same order of operations.
 *
 * WHAT THIS OWNS, IN ORDER
 * ------------------------
 *   1. R17's re-entry precondition, read off the filtered-at MARKER the filter itself writes — not
 *      off the Sources footnote, which exists on one seam of six.
 *   2. The workspace's declaration, from its current APPROVED editorial guideline (R11, R27).
 *   3. The seam's deadline, from the ceiling table, for the paths whose route declares none (R26).
 *   4. The filter.
 *   5. The marker and the change record, merged into the seam's own metadata (KTD6).
 *
 * A FILTER FAILURE MUST NOT FAIL GENERATION
 * -----------------------------------------
 * The unfiltered body is persisted and the failure is recorded. A piece that exists with a tell in
 * it is a smaller loss than a run that dies after paying for generation — and the failure is
 * visible in the record rather than silent.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import type { Surface } from './catalogue'
import { createFilterBudget, filterText, type FilterInput, type SlopFilterBudget } from './filter'

/**
 * Re-exported so a seam that loops (Story Studio's per-scene pass) can build ONE artifact budget
 * without importing `filter.ts` directly — the module-graph guard keeps that import inside this
 * module, and a seam reaching past `seam.ts` is exactly what it exists to stop.
 */
export { createFilterBudget, type SlopFilterBudget }
import { loadWorkspaceDeclaration, type SlopFilterDeclaration } from './lens-exemptions'
import { resolveSlopFilterConfig } from './live-switch'
import type { DerivedConstraints } from '../../lens/writer-constraints'
import {
  emptyRecord,
  hasFilteredMarker,
  mergeRecords,
  withFilterMetadata,
  withFilterRecordOnly,
  type SlopChangeRecord,
} from './record'
import { ceilingFor, type SeamId } from './seam-ceilings'

/**
 * ONE artifact budget for a seam that has to make several `filterFieldsAtSeam` calls (ENG-447 U4).
 *
 * `filterFieldsAtSeam` creates its own budget when a caller passes none, which is right for a seam
 * with one call. The pipeline video shape needs TWO calls — narration on the spoken surface,
 * on-screen text on the written one — and letting each mint its own would arm the rewrite cap and
 * the deadline twice against one 45s residual: exactly the defect the per-artifact budget exists to
 * prevent between fields, one level up.
 *
 * Exported from here rather than having the caller read `seam-ceilings.ts` itself, so the ceiling
 * table stays behind the seam helper (the module-graph guard's boundary) and there is one place
 * that turns a seam id into a clock.
 */
export function createSeamBudget(seam: SeamId): SlopFilterBudget {
  const ceiling = ceilingFor(seam)
  return createFilterBudget(ceiling.inFilterDeadline ? ceiling.residualBudgetMs : undefined)
}

export interface SeamContext {
  readonly seam: SeamId
  readonly surface: Surface
  /**
   * Server-owned. The run's or output's `client_workspace_id`, never a request field — a workspace
   * id appearing anywhere in request-shaped input is ignored.
   */
  readonly workspaceId: string | null
  readonly client: SupabaseClient
  /** The seam's existing metadata object, for the R17 marker check and the record write. */
  readonly metadata: unknown
  readonly disclaimerTexts: readonly string[]
  readonly outletNames: readonly string[]
  /**
   * ENG-447 (R14, KTD8) — the piece's resolved language, threaded to the filter. `'en'` edits;
   * anything else, `null` included, records and never edits.
   *
   * REQUIRED on purpose, and the plan's "optional" was overruled here. Six seams call this helper,
   * and an optional field means five of them can forget it — at which point the feature either
   * applies English rules to Malay prose or goes silently inert, with no way to tell which from the
   * outside. This repo has shipped the optional-field version of this mistake before
   * (`enforceConstraints`'s `workspaceId` and `articleText` carry the same note). A seam that
   * genuinely cannot resolve a language answers `null`, which is a real answer with a real
   * consequence.
   */
  readonly language: string | null
  /** ENG-447 U6 (KTD3) — forwarded to `filterText`. The article branch passes `'deterministic'`. */
  readonly stages?: 'deterministic' | 'both'
  readonly charCap?: number
  /**
   * Resolved once per ARTIFACT by `filterFieldsAtSeam` and passed down, rather than re-read per
   * field: the declaration is a property of the workspace, and `getCurrentApprovedVersion` is two
   * round-trips, so a 10-slide carousel was making 42 serialised queries for one constant value.
   */
  readonly declaration?: SlopFilterDeclaration
  /** One allowance for the whole artifact (R26). Absent, a single call gets its own. */
  readonly budget?: SlopFilterBudget
  /**
   * ENG-250 (KTD18) — the client's resolved writer constraints, threaded to the filter's four
   * lens rules. ONLY the pipeline text seam supplies this, from the one value already computed per
   * artifact (`resolveWriterConstraints(lensVersion).constraints` at `pipeline.ts`'s content
   * funnel); every other seam passes nothing and scans at house defaults, which is R44's boundary
   * expressed as data. Thresholds must come from `resolveWriterConstraints` — never from
   * `deriveConstraintsFromLens`, which the plan forbids for consumers in as many words.
   */
  readonly lensConstraints?: DerivedConstraints
  /** Injected for tests. Production passes nothing. */
  readonly filter?: typeof filterText
  readonly loadDeclaration?: typeof loadWorkspaceDeclaration
}

export interface SeamResult {
  readonly text: string
  readonly changed: boolean
  /** The seam's metadata with the marker and record merged in. Unchanged when the filter skipped. */
  readonly metadata: Record<string, unknown> | unknown
  readonly record: SlopChangeRecord | null
  readonly skipped: 're-entry' | 'no-text' | null
}

export async function filterAtSeam(text: string, context: SeamContext): Promise<SeamResult> {
  const unchanged = (skipped: SeamResult['skipped']): SeamResult => ({
    text,
    changed: false,
    metadata: context.metadata,
    record: null,
    skipped,
  })

  if (!text || !text.trim()) return unchanged('no-text')

  // R17 — refuse to run on anything already filtered, scoped to THIS seam. Proved by the marker.
  if (hasFilteredMarker(context.metadata, context.seam)) return unchanged('re-entry')

  const filteredAt = new Date().toISOString()
  const runFilter = context.filter ?? filterText
  const loader = context.loadDeclaration ?? loadWorkspaceDeclaration
  // ENG-447 (KTD2) — resolved ONCE at seam entry, from the server-owned workspace id, and used for
  // both the filter call and every record this function can write. A fallback record that hard-codes
  // a config name tells whoever reads it the piece went down a path it did not: the record is the
  // operator's only trace when a client complains, and the tile keeps only live-config records, so a
  // failure stamped `shipped` under the live switch disappears from the "left in" count as well.
  const config = resolveSlopFilterConfig(context.workspaceId)

  // A failure here must be recorded WITHOUT the marker, so a retry can still enter. Stamping it
  // turned a transient Supabase blip into a permanent exemption for that artifact.
  const recordFailure = (guard: string, detail: string): SeamResult => ({
    text,
    changed: false,
    metadata: withFilterRecordOnly(
      context.metadata,
      {
        ...emptyRecord({ filteredAt, configName: config.name, surface: context.surface }),
        refusals: [{ guard, detail }],
      },
      context.seam,
    ),
    record: null,
    skipped: null,
  })

  let declaration: SlopFilterDeclaration = context.declaration ?? {}
  if (context.declaration === undefined && context.workspaceId) {
    try {
      declaration = await loader(context.client, context.workspaceId)
    } catch (e) {
      // A guideline that cannot be read must not silently become "declares nothing" — but it also
      // must not fail generation. Fail SAFE for the client: skip the filter for this piece rather
      // than apply a ruleset their guideline may have exempted.
      return recordFailure('declaration-load-failed', (e as Error).message ?? 'unknown')
    }
  }

  try {
    // Inside the guard: `ceilingFor` THROWS for a seam with no table row, and outside the try that
    // throw propagated out of the one module whose header promises a filter failure never fails
    // generation — after the run had already paid for the generation call.
    const ceiling = ceilingFor(context.seam)
    const filterInput: FilterInput = {
      text,
      surface: context.surface,
      config,
      language: context.language,
      ...(context.stages === undefined ? {} : { stages: context.stages }),
      declaration,
      disclaimerTexts: context.disclaimerTexts,
      outletNames: context.outletNames,
      ...(context.charCap === undefined ? {} : { charCap: context.charCap }),
      ...(context.budget === undefined ? {} : { budget: context.budget }),
      ...(context.lensConstraints === undefined ? {} : { lensConstraints: context.lensConstraints }),
      // Only the seams with no declared route ceiling take an in-filter deadline; the rest are
      // bounded by their route and adding a second clock would just be a tighter, undocumented one.
      // When the artifact supplies a budget its deadline already governs, so this is skipped.
      ...(ceiling.inFilterDeadline && context.budget === undefined
        ? { deadlineMs: ceiling.residualBudgetMs }
        : {}),
    }

    const result = await runFilter(filterInput)
    return {
      text: result.text,
      changed: result.changed,
      // R27: a kill-switched pass scanned nothing and edited nothing, so it must NOT claim the
      // artifact was filtered. Stamping the marker here meant that flipping the switch on,
      // regenerating, then flipping it off left those artifacts permanently unfilterable — with the
      // row asserting the opposite. Same reasoning as the failure paths above.
      metadata: result.record.disabled
        ? withFilterRecordOnly(context.metadata, result.record, context.seam)
        : withFilterMetadata(context.metadata, result.record, context.seam),
      record: result.record,
      skipped: null,
    }
  } catch (e) {
    // R: filter failure does not fail generation. The unfiltered body persists, and the failure is
    // recorded rather than swallowed.
    return recordFailure('filter-failed', (e as Error).message ?? 'unknown')
  }
}

/**
 * Filter several independent fields under one seam, each with its own character cap.
 *
 * Carousel slides and storyboard copy are separate reader-facing strings, not one document: a tell
 * in slide 3 must not alter slide 1, and each field has its own hard ceiling that a rewrite must be
 * refused against rather than truncated into.
 *
 * The R17 marker is checked ONCE for the whole artifact and written once, because the artifact is
 * what gets persisted and re-entry is a property of the artifact rather than of a field.
 */
export async function filterFieldsAtSeam(
  fields: ReadonlyArray<{ readonly value: string; readonly charCap?: number }>,
  context: SeamContext,
): Promise<{ values: string[]; metadata: unknown; records: SlopChangeRecord[]; skipped: SeamResult['skipped'] }> {
  if (hasFilteredMarker(context.metadata, context.seam)) {
    return { values: fields.map((f) => f.value), metadata: context.metadata, records: [], skipped: 're-entry' }
  }

  const filteredAt = new Date().toISOString()
  // One resolution for the artifact, for the reason the declaration is resolved once: the answer is
  // a property of the workspace, and a per-field read could straddle a deploy and write one record
  // under each config name for a single carousel.
  const config = resolveSlopFilterConfig(context.workspaceId)

  // Fail safe for the WHOLE artifact rather than half of it, and WITHOUT the marker so a retry
  // re-enters. Shared by the ceiling lookup and the declaration load.
  const bail = (guard: string, detail: string) => ({
    values: fields.map((f) => f.value),
    metadata: withFilterRecordOnly(
      context.metadata,
      {
        ...emptyRecord({ filteredAt, configName: config.name, surface: context.surface }),
        refusals: [{ guard, detail }],
      },
      context.seam,
    ),
    records: [] as SlopChangeRecord[],
    skipped: null,
  })

  // `ceilingFor` THROWS for a seam with no table row, and this is the entry point for every
  // multi-field seam (the full roster lives in `SeamId` / `ALL_SEAMS` — no count here to rot). It
  // was guarded inside `filterAtSeam` and left bare here — so a missing row degraded the
  // single-field seams and killed a run on the multi-field ones, after generation was paid for.
  let ceiling
  try {
    ceiling = ceilingFor(context.seam)
  } catch (e) {
    return bail('filter-failed', (e as Error).message ?? 'unknown')
  }

  // ONE allowance for the artifact, and ONE declaration read for it.
  const budget = context.budget ?? createFilterBudget(ceiling.inFilterDeadline ? ceiling.residualBudgetMs : undefined)

  let declaration = context.declaration
  if (declaration === undefined && context.workspaceId) {
    const loader = context.loadDeclaration ?? loadWorkspaceDeclaration
    try {
      declaration = await loader(context.client, context.workspaceId)
    } catch (e) {
      return bail('declaration-load-failed', (e as Error).message ?? 'unknown')
    }
  }

  const values: string[] = []
  const records: SlopChangeRecord[] = []
  for (const field of fields) {
    // Pass the ORIGINAL metadata to each field so one field's marker write cannot make the next
    // field look already-filtered.
    const result = await filterAtSeam(field.value, {
      ...context,
      metadata: context.metadata,
      declaration: declaration ?? {},
      budget,
      ...(field.charCap === undefined ? {} : { charCap: field.charCap }),
    })
    values.push(result.text)
    if (result.record) records.push(result.record)
  }

  // ONE record for the artifact, merged from every field, written ONCE at the end.
  //
  // Assigning each field's metadata in turn kept only the last field's record — and worse, a field
  // that is empty returns the metadata untouched, so a carousel whose caption was blank persisted
  // no marker at all after filtering ten slides.
  const merged = mergeRecords(records, emptyRecord({ filteredAt, configName: config.name, surface: context.surface }))
  // R27, same as the single-field path: a kill-switched pass must not claim the artifact was filtered.
  const metadata = merged.disabled
    ? withFilterRecordOnly(context.metadata, merged, context.seam)
    : withFilterMetadata(context.metadata, merged, context.seam)
  return { values, metadata, records, skipped: null }
}
