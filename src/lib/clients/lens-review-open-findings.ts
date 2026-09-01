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
): Promise<boolean> {
  try {
    const runs = await listLensReviewRuns(client, workspaceId)
    const latest = runs[0]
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
