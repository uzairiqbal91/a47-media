/**
 * The email an external-workspace allowlist entry may match for this user (ENG-925).
 *
 * Only a CONFIRMED email counts. Anyone can sign up with a client's address; until they prove they
 * own it, the allowlist grants them nothing. Returns the trimmed, lowercased email, or null when the
 * email is missing or unconfirmed.
 *
 * Pure: no `next/server`, safe for every caller (`mc-capabilities`, `resolveWorkspaceActor`,
 * `listStaffClientWorkspaces`).
 */
export function allowlistEmail(
  user: { email?: string | null; email_confirmed_at?: string | null } | null | undefined,
): string | null {
  if (!user?.email_confirmed_at) return null
  const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : ''
  return email || null
}
