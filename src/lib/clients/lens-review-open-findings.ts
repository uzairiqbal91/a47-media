import type { SupabaseClient } from '@supabase/supabase-js'

import { listLensReviewRuns } from './lens-review-reader'

/**
 * ENG-477 — does this client's voice guide have a review nobody has finished?
 *
 * The voice-guide screen will not release while this is true. Andre, on the seven-screen flow:
 * *"If the user chooses to edit any part here within the house lens, then the lens review section
 * would come up for them to correct the lens section"* — and the review must be cleared before
 * anything downstream is built from that guide.
 *
 * ─── Only the NEWEST run counts ───
 *
 * A review is a snapshot of one lens version. An older run's undecided findings are advice about
 * wording that has since been edited away, and holding the flow on them would be unclearable: the
 * operator cannot act on a passage that no longer exists. So the gate reads the latest run only.
 *
 * ─── A RUNNING review also holds the door ───
 *
 * Not just undecided findings. A review still executing has findings nobody has SEEN, and letting
 * the guideline be generated from a guide whose check is mid-flight is the same defect one beat
 * earlier. It reads as "still working" on screen rather than as a block.
 *
 * ─── Fails OPEN ───
 *
 * A read that throws answers `false`. This gate exists to stop an operator moving past unfinished
 * work, not to strand them behind a Supabase hiccup — and a review whose findings we cannot read is
 * one an operator cannot clear either, so blocking on it would produce a dead end with no exit.
 */
export async function hasOpenLensReviewFindings(
  client: SupabaseClient,
  workspaceId: string,
  /**
   * The version the operator is looking at. When given, an EDITED lens with no review of that
   * version counts as open.
   *
   * ENG-477, from the third run-through: *"since the lens is in review or something has changed, I
   * shouldn't have been able to proceed over to the editorial guidelines, but in this case I can
   * still go over."* The gate only asked whether a review had findings — so an edit that never got
   * reviewed at all sailed through, which is precisely the case the gate exists for. A lens the
   * generator wrote is already checked (`master-lens-coherence.ts`); a lens a HUMAN edited is not
   * checked by anything until someone runs the review.
   */
  currentVersion?: { versionId: string; versionNumber: number } | null,
): Promise<boolean> {
  try {
    const runs = await listLensReviewRuns(client, workspaceId)
    const latest = runs[0]

    /**
     * Edited and never reviewed.
     *
     * Version 1 is what the chain generated. Anything above it exists because someone saved — there
     * is no provenance column, and this is the honest derivation from what the rows do record.
     * A completed review OF THAT VERSION is what clears it; a review of an earlier version is advice
     * about wording that has since been edited away.
     */
    if (currentVersion && currentVersion.versionNumber > 1) {
      const reviewed = runs.some(
        (run) => run.lensVersionId === currentVersion.versionId && run.status === 'completed',
      )
      if (!reviewed) return true
    }

    if (!latest) return false

    // Mid-flight: findings exist that nobody has seen yet.
    if (latest.status === 'running') return true

    // A failed review has nothing to clear — and holding the flow on one would be unclearable,
    // since the operator's only recourse is to run it again, which they may not want to.
    if (latest.status === 'failed') return false

    return latest.findings.some((finding) => finding.outcome === null)
  } catch {
    return false
  }
}
