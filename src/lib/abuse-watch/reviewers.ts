/**
 * ENG-1412: who can open Abuse watch. Named accounts only — being staff is NOT enough,
 * because the page shows other people's emails and prompts.
 */
export const ABUSE_WATCH_REVIEWER_EMAILS = [
  'ken@a47.ae',
  'haris@a47.ae',
  'andre@a47.ae',
  'andreteow01@gmail.com',
  'shiwei@a47.ae',
  'uzair@a47.ae',
] as const

export const ABUSE_WATCH_HREF = '/mission-control/abuse-watch'

/** A confirmed sign-in on one of the named emails. An unconfirmed copy of the address never counts. */
export function canOpenAbuseWatch(user: { email?: string | null; email_confirmed_at?: string | null } | null | undefined): boolean {
  if (!user?.email_confirmed_at || typeof user.email !== 'string') return false
  return (ABUSE_WATCH_REVIEWER_EMAILS as readonly string[]).includes(user.email.trim().toLowerCase())
}
