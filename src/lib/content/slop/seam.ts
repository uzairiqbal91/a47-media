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
import { filterText, type FilterInput } from './filter'
import { loadWorkspaceDeclaration, type SlopFilterDeclaration } from './lens-exemptions'
import { emptyRecord, hasFilteredMarker, withFilterMetadata, type SlopChangeRecord } from './record'
import { ceilingFor, type SeamId } from './seam-ceilings'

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
  readonly charCap?: number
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

  // R17 — refuse to run on anything already filtered. Proved by the marker, at every seam.
  if (hasFilteredMarker(context.metadata)) return unchanged('re-entry')

  const filteredAt = new Date().toISOString()
  const runFilter = context.filter ?? filterText
  const loader = context.loadDeclaration ?? loadWorkspaceDeclaration

  let declaration: SlopFilterDeclaration = {}
  if (context.workspaceId) {
    try {
      declaration = await loader(context.client, context.workspaceId)
    } catch (e) {
      // A guideline that cannot be read must not silently become "declares nothing" — but it also
      // must not fail generation. Fail SAFE for the client: skip the filter for this piece rather
      // than apply a ruleset their guideline may have exempted.
      return {
        text,
        changed: false,
        metadata: withFilterMetadata(context.metadata, {
          ...emptyRecord({ filteredAt, configName: 'shipped', surface: context.surface }),
          refusals: [{ guard: 'declaration-load-failed', detail: (e as Error).message ?? 'unknown' }],
        }),
        record: null,
        skipped: null,
      }
    }
  }

  const ceiling = ceilingFor(context.seam)
  const filterInput: FilterInput = {
    text,
    surface: context.surface,
    declaration,
    disclaimerTexts: context.disclaimerTexts,
    outletNames: context.outletNames,
    ...(context.charCap === undefined ? {} : { charCap: context.charCap }),
    // Only the seams with no declared route ceiling take an in-filter deadline; the rest are
    // bounded by their route and adding a second clock would just be a tighter, undocumented one.
    ...(ceiling.inFilterDeadline ? { deadlineMs: ceiling.residualBudgetMs } : {}),
  }

  try {
    const result = await runFilter(filterInput)
    return {
      text: result.text,
      changed: result.changed,
      metadata: withFilterMetadata(context.metadata, result.record),
      record: result.record,
      skipped: null,
    }
  } catch (e) {
    // R: filter failure does not fail generation. The unfiltered body persists, and the failure is
    // recorded rather than swallowed.
    return {
      text,
      changed: false,
      metadata: withFilterMetadata(context.metadata, {
        ...emptyRecord({ filteredAt, configName: 'shipped', surface: context.surface }),
        refusals: [{ guard: 'filter-failed', detail: (e as Error).message ?? 'unknown' }],
      }),
      record: null,
      skipped: null,
    }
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
  if (hasFilteredMarker(context.metadata)) {
    return { values: fields.map((f) => f.value), metadata: context.metadata, records: [], skipped: 're-entry' }
  }

  const values: string[] = []
  const records: SlopChangeRecord[] = []
  let metadata = context.metadata
  for (const field of fields) {
    // Pass the ORIGINAL metadata to each field so one field's marker write cannot make the next
    // field look already-filtered.
    const result = await filterAtSeam(field.value, {
      ...context,
      metadata: context.metadata,
      ...(field.charCap === undefined ? {} : { charCap: field.charCap }),
    })
    values.push(result.text)
    if (result.record) records.push(result.record)
    metadata = result.metadata
  }
  return { values, metadata, records, skipped: null }
}
