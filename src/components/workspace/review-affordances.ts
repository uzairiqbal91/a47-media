/**
 * Which review controls a viewer may be offered for a piece — the ONE place that decides.
 *
 * Extracted from `AttentionPanel` (ENG-439 U7) because the phone's pinned decision bar needs the
 * same answer, and two copies of a three-way predicate is how one surface offers an Approve button
 * the other knows is dead. Both call this; neither re-derives it.
 *
 * The two rules, unchanged from where they were written:
 *
 *  * #399 — the review endpoint 403s a regulated workspace by design, because an independent human
 *    approver decides through the compliance route. Offer the reason and the route, never a button
 *    that leads into a 403.
 *  * A piece already approved, rejected or published is not awaiting a decision, so re-offering one
 *    is a control that does nothing legible.
 */
export interface ReviewAffordances {
  /** The piece is still waiting on someone — the gate for showing any decision surface at all. */
  awaitingDecision: boolean
  canApprove: boolean
  canReject: boolean
}

export function reviewAffordances(detail: {
  reviewStatus: string
  regulated?: boolean
}): ReviewAffordances {
  const awaitingDecision = detail.reviewStatus === 'pending_review' || detail.reviewStatus === 'draft'
  return {
    awaitingDecision,
    canApprove: !detail.regulated && awaitingDecision,
    // Deliberately narrower than `canApprove`: a draft can be approved as OK, but there is nothing
    // to reject until it has actually been submitted for review.
    canReject: !detail.regulated && detail.reviewStatus === 'pending_review',
  }
}
