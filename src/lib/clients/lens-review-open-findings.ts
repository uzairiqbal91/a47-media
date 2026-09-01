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
 * ─── ONE implementation, two shapes ───
 *
 * {@link lensReviewGateState} answers WHICH of the four states, and
 * {@link hasOpenLensReviewFindings} is a thin `!== 'clear'` over it. Written as two independent
 * readers they would drift — and the drift would show up as a screen whose explanation disagrees
 * with the gate that produced it.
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
 * A read that throws answers `clear`. This gate exists to stop an operator moving past unfinished
 * work, not to strand them behind a Supabase hiccup — and a review whose findings we cannot read is
 * one an operator cannot clear either, so blocking on it would produce a dead end with no exit.
 */

/**
 * WHY the voice guide is not cleared — which of four states it is in.
 *
 * ENG-477, fifth run-through. The gate said *"Clear the review findings on their voice guide
 * first"* to an operator whose edit had no review at all yet, so the instruction named work that
 * did not exist. These are different asks and each wants a different sentence:
 *
 *   `clear`        nothing owing
 *   `needs_review` you edited it; nobody has checked that edit — press Review now
 *   `running`      a review is in flight; it takes a few minutes
 *   `undecided`    findings are on screen, waiting for a decision on each
 */
export type LensReviewGateState = 'clear' | 'needs_review' | 'running' | 'undecided'

export async function lensReviewGateState(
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
): Promise<LensReviewGateState> {
  try {
    const runs = await listLensReviewRuns(client, workspaceId)
    const latest = runs[0]

    /**
     * Edited and never reviewed.
     *
     * Version 1 is what the chain generated. Anything above it exists because someone saved — there
     * is no provenance column, and this is the honest derivation from what the rows do record.
     *
     * ─── TWO ways a version counts as reviewed ───
     *
     *   1. a completed run OF that version — someone asked, and it came back
     *   2. a completed run that PRODUCED that version — `applied_lens_version_id`
     *
     * The second is not a convenience. Without it this gate is an infinite loop, and it shipped as
     * one (ENG-477, fifth run-through): accepting a review's findings writes a NEW lens version
     * carrying the rewrites, that version has no review of its own, so the gate reports open
     * findings again and offers another review — which produces another version, and so on. Andre
     * hit exactly that: *"I could click Review Now once again on the lens review, although I've
     * already reviewed something before this"*, with the way forward refused each time.
     *
     * A version an apply produced is the most reviewed text in the system: every line of it is
     * either untouched or a rewrite a person read and accepted, one card at a time. Asking for a
     * review of it is asking whether the operator agreed with what they just agreed to.
     *
     * A review of an EARLIER version still does not clear this — that is advice about wording which
     * has since been edited away.
     */
    if (currentVersion && currentVersion.versionNumber > 1) {
      const reviewed = runs.some(
        (run) =>
          run.status === 'completed' &&
          (run.lensVersionId === currentVersion.versionId ||
            run.appliedLensVersionId === currentVersion.versionId),
      )
      // A review running RIGHT NOW is the more useful thing to say — the same block, but the
      // operator's next move is to wait rather than to press a button.
      if (!reviewed) return latest?.status === 'running' ? 'running' : 'needs_review'
    }

    if (!latest) return 'clear'

    // Mid-flight: findings exist that nobody has seen yet.
    if (latest.status === 'running') return 'running'

    // A failed review has nothing to clear — and holding the flow on one would be unclearable,
    // since the operator's only recourse is to run it again, which they may not want to.
    if (latest.status === 'failed') return 'clear'

    /**
     * A finished walk-through clears the run, whatever its cards say.
     *
     * `outcome === null` means "nobody has decided about this card". Once the walk-through is
     * finished, `applyLensReview` refuses every further decision on it (409 `already_applied`) and
     * the card renders locked — so an undecided card on a finished run is not work anyone can do,
     * and holding the flow on one would be a block with no action that clears it.
     *
     * The apply path already refuses to finish a walk-through while cards are undecided, so this
     * cannot be used to skip past real work.
     */
    if (latest.walkthroughFinishedAt) return 'clear'

    return latest.findings.some((finding) => finding.outcome === null) ? 'undecided' : 'clear'
  } catch {
    return 'clear'
  }
}

/** The gate itself. See {@link lensReviewGateState} — this is that answer, collapsed to a boolean. */
export async function hasOpenLensReviewFindings(
  client: SupabaseClient,
  workspaceId: string,
  currentVersion?: { versionId: string; versionNumber: number } | null,
): Promise<boolean> {
  return (await lensReviewGateState(client, workspaceId, currentVersion)) !== 'clear'
}
