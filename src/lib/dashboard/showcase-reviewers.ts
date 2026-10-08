/**
 * Who can open Showcase review and press Approve or Reject.
 * Staff keep access. The named accounts are included even when they are not marked staff.
 * Pending source clips stay on that page. Customer Home never receives them.
 */
export const SHOWCASE_REVIEWER_EMAILS = [
  'ken@a47.ae',
  'andre@a47.ae',
  'andreteow01@gmail.com',
  'haris@a47.ae',
  'a.zorays@a47.ae',
] as const

export function canOpenShowcaseReview(actor: { email?: string | null; isStaff: boolean }): boolean {
  if (actor.isStaff) return true
  const email = actor.email?.trim().toLowerCase()
  if (!email) return false
  return (SHOWCASE_REVIEWER_EMAILS as readonly string[]).includes(email)
}
