/**
 * Who can open Showcase review and press Approve or Reject.
 * Staff keep access. The named accounts are included even when they are not marked staff.
 * Pending source clips stay on that page. Customer Home never receives them until they are published.
 */
export const SHOWCASE_REVIEWER_EMAILS = [
  'ken@a47.ae',
  'andre@a47.ae',
  'andreteow01@gmail.com',
  'haris@a47.ae',
  'a.zorays@a47.ae',
] as const

export const SHOWCASE_REVIEW_HREF = '/dashboard/showcase-review'

/** Named reviewers only. Staff who are not on this list use {@link canOpenShowcaseReview}. */
export function canReviewShowcase(email: string | null | undefined): boolean {
  return typeof email === 'string' && (SHOWCASE_REVIEWER_EMAILS as readonly string[]).includes(email.trim().toLowerCase())
}

export function canOpenShowcaseReview(actor: { email?: string | null; isStaff: boolean }): boolean {
  if (actor.isStaff) return true
  return canReviewShowcase(actor.email)
}
