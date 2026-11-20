import type { FieldDescriptor } from './editorial-guideline-schema'
import {
  isConfirmedMarker,
  type EditorialGuidelinePayload,
  type EditorialGuidelineSectionValue,
  type StatusMarker,
} from './editorial-guideline-types'
import { rulesSpecForPayload } from './product-brand-rules'

/**
 * Effective-marker resolution + whole-guideline marker tallies.
 *
 * A field's marker is not simply "what's on the payload" — a field the seeder never wrote has no
 * marker at all, and the spec's `alwaysMarker` overrides whatever is stored. `resolveFieldMarker`
 * is that resolution, and it lives here rather than inside the editor because the approve dialog
 * has to count the SAME markers the editor renders as pills. Two independent counters would drift,
 * and the one place that matters is the dialog telling an approver what they're about to vouch
 * for — a tally that disagrees with the pills is worse than no tally.
 *
 * Counting straight off `json_payload` (as an ad-hoc SQL audit would) is exactly the drift this
 * prevents: it misses spec defaults for never-written fields and ignores `alwaysMarker`.
 */

/**
 * Resolve the effective marker for a field, in priority order:
 *   1. `alwaysMarker` (sticky, e.g. §13 NEEDS_TECH).
 *   2. Saved marker on the payload (per-field, from server).
 *   3. `defaultMarker` from the spec.
 *   4. Final fallback: `'INFERRED'`.
 */
export function resolveFieldMarker(
  field: FieldDescriptor,
  sectionValue: EditorialGuidelineSectionValue | undefined,
): StatusMarker {
  if (field.alwaysMarker) return field.alwaysMarker
  const fieldValue = sectionValue?.fields[field.key]
  if (fieldValue?.marker) return fieldValue.marker
  if (field.defaultMarker) return field.defaultMarker
  return 'INFERRED'
}

/**
 * Whole-guideline tally, grouped by what an approver actually has to decide about.
 *
 * `confirmed` deliberately merges both confirmation markers ('confirmed by AM' + 'confirmed by
 * interview') — the approver cares that a human vouched, not which route it came by.
 *
 * THE DENOMINATOR IS THE SPEC, AND ENG-241 CHANGED IT (2026-08-10)
 * ----------------------------------------------------------------
 * This walks `sections` — the spec — not the payload's own keys, so `total` is the number of fields
 * the guideline HAS TODAY (15), not the number the stored payload contains. When the spec was ~122
 * fields these were nearly the same number for a mature client; they are not any more.
 *
 * The consequence is worth stating because this tally is the approve dialog's one safeguard: a
 * legacy guideline whose operator hand-confirmed dozens of values across §1–§19 now reports only
 * the confirmations that fall inside the surviving 15. The count did not become wrong — it is the
 * honest answer to "how much of what I am about to publish did a human vouch for", which is the
 * question the dialog asks. But it is NOT a measure of the human effort in the stored document,
 * and a low `confirmed` on an old client means "the reduction cut fields they had confirmed", not
 * "nobody reviewed this". Do not reintroduce a payload-keyed denominator to make the number look
 * better: it would count fields the approver cannot see and is not publishing.
 */
export interface GuidelineMarkerSummary {
  /** A human vouched for it — by AM edit or interview. */
  confirmed: number
  /** AI guessed with low confidence. The field an approver most needs to look at. */
  needsValidation: number
  /** Honestly unknown until someone asks the client. Does NOT block approval. */
  needsInterview: number
  /** AI inferred from the client's own inputs. */
  inferred: number
  /** A standard A47 default was applied. */
  defaultApplied: number
  /** Handled offline by the technical team. */
  needsTech: number
  total: number
}

export function summarizeGuidelineMarkers(
  payload: EditorialGuidelinePayload,
  // ENG-2209: by default, the payload's own list (the product rules for a brand made in chat).
  sections: ReadonlyArray<{
    id: string
    fields: ReadonlyArray<FieldDescriptor>
  }> = rulesSpecForPayload(payload),
): GuidelineMarkerSummary {
  const summary: GuidelineMarkerSummary = {
    confirmed: 0,
    needsValidation: 0,
    needsInterview: 0,
    inferred: 0,
    defaultApplied: 0,
    needsTech: 0,
    total: 0,
  }

  for (const section of sections) {
    const sectionValue = payload?.sections?.[section.id]
    for (const field of section.fields) {
      const marker = resolveFieldMarker(field, sectionValue)
      summary.total += 1
      if (isConfirmedMarker(marker)) {
        summary.confirmed += 1
        continue
      }
      switch (marker) {
        case 'INFERRED_NEEDS_VALIDATION':
          summary.needsValidation += 1
          break
        case 'NEEDS_INTERVIEW':
          summary.needsInterview += 1
          break
        case 'INFERRED':
          summary.inferred += 1
          break
        case 'DEFAULT_APPLIED':
          summary.defaultApplied += 1
          break
        case 'NEEDS_TECH':
          summary.needsTech += 1
          break
      }
    }
  }

  return summary
}
