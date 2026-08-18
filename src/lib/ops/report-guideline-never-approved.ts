/**
 * ENG-316 — "the client's editorial guideline was drafted but never approved, and generation ran
 * anyway".
 *
 * ─── Why this is its OWN kind ───
 *
 * The sibling reporter next to it, {@link reportBrandVoiceFailure}, means the guideline read
 * FAILED. This one means the read WORKED and found a fully drafted guideline sitting one click
 * from live, with `is_approved = false` — a state, not an error. Folding it into
 * `brand_voice_failure` would make an operator triaging a Mission Control row unable to tell an
 * outage from a missing click, and would let either one suppress the other's dedupe row.
 *
 * `south asian desk` is why it exists: a live client ran eight days with 21,053 characters of its
 * own policy — social footer, opposing-outlet cross-referencing, no-side-picking — never reaching
 * its writer, and was found only by reading the table. The guideline loader returned the same
 * silent `none` it returns for a client who never had a guideline at all.
 *
 * Dedupe is per WORKSPACE, not per run or per read: the loader fires several times per generation
 * (agent prompt, pipeline prepare, each per-format render) and nothing caches it, so a broken
 * workspace must be ONE Mission Control row whose `occurrence_count` climbs — never a stream.
 *
 * Best-effort like every reporter here: never throws, never changes the caller's behavior. Raised
 * only from generation-path reads (KTD1) — viewing the Brand tab or an operator page must not
 * assert that generation ran.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { reportOpsAlert } from './report-ops-alert'

export const GUIDELINE_NEVER_APPROVED_KIND = 'guideline_never_approved'

/** Workspace-scoped, and distinct from the read-failure key so an outage and a missing approval
 *  never collapse into one row even if the kinds were ever merged by a future reader. */
export const guidelineNeverApprovedDedupeKey = (workspaceId: string) =>
  `${workspaceId}:editorial-guideline-never-approved`

export interface GuidelineNeverApprovedReport {
  workspaceId: string
  /** Structured context: whatever helps the operator find the draft and approve it. */
  context?: Record<string, unknown>
}

export async function reportGuidelineNeverApproved(
  serviceClient: SupabaseClient,
  report: GuidelineNeverApprovedReport,
): Promise<void> {
  await reportOpsAlert(serviceClient, {
    kind: GUIDELINE_NEVER_APPROVED_KIND,
    dedupeKey: guidelineNeverApprovedDedupeKey(report.workspaceId),
    message:
      'The current guideline draft is not approved — the agent is generating without this client’s editorial guideline',
    context: { workspaceId: report.workspaceId, ...report.context },
  })
}
