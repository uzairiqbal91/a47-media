/**
 * ENG-1242 — the two owners: Andre and Ken. Only they may open `/mission-control/spend` or call
 * anything it calls.
 *
 * New because: `ADMIN_USER_IDS` also gates Studio settings and templates, and `is_staff` is every
 * staff login. This list is deliberately short and hardcoded, so widening it is a code review.
 * The address must be confirmed: an unconfirmed sign-up that typed an owner's email is not the owner.
 */
export const OWNER_EMAILS: readonly string[] = ['andreteow01@gmail.com', 'ken@a47.ae']

export function isOwnerEmail(email: string | null | undefined): boolean {
  if (typeof email !== 'string') return false
  return OWNER_EMAILS.includes(email.trim().toLowerCase())
}

export function isOwner<T extends { email?: string | null; email_confirmed_at?: string | null }>(
  user: T | null | undefined,
): user is T {
  if (!user?.email_confirmed_at) return false
  return isOwnerEmail(user.email)
}
