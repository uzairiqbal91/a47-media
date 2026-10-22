/**
 * The email an external-workspace allowlist entry may match for this user (ENG-925).
 *
 * Only a CONFIRMED email counts. Anyone can sign up with a client's address; until they prove they
 * own it, the allowlist grants them nothing. Returns the trimmed, lowercased email, or null when the
 * email is missing or unconfirmed.
 *
 * ENG-954: a confirmed address on a *business* domain also inherits workspaces mapped to any other
 * address on that same domain. Consumer inboxes (Gmail, Yahoo, …) never share that way.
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

/**
 * Domain after the last `@`, lowercased. Null when the address is not `local@host.tld`.
 */
export function allowlistEmailDomain(email: string): string | null {
  const trimmed = email.trim().toLowerCase()
  const at = trimmed.lastIndexOf('@')
  if (at <= 0 || at === trimmed.length - 1) return null
  const domain = trimmed.slice(at + 1)
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])$/.test(domain)) return null
  if (!domain.includes('.') || domain.includes('..')) return null
  return domain
}

/**
 * Lowercase, trimmed address stored on `external_workspace_allowlist`. Null when it is not
 * `local@host.tld` — including emails that have not signed up yet (ENG-1255).
 */
export function normalizeAllowlistAddress(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const email = raw.trim().toLowerCase()
  if (!email || allowlistEmailDomain(email) === null) return null
  return email
}

/**
 * Inboxes where one mapped address must not open Mission Control for every other account
 * on that domain (ENG-954). Includes IANA documentation domains so tests and sample.com-style
 * fixtures stay exact-email-only.
 */
const PUBLIC_ALLOWLIST_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'ymail.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'protonmail.com',
  'proton.me',
  'pm.me',
  'gmx.com',
  'gmx.net',
  'mail.com',
  'zoho.com',
  'yandex.com',
  'yandex.ru',
  'qq.com',
  '163.com',
  '126.com',
  'naver.com',
  'mail.ru',
  'inbox.com',
  'fastmail.com',
  'tutanota.com',
  'hey.com',
  'duck.com',
  'example.com',
  'example.org',
  'example.net',
])

export function isPublicAllowlistDomain(domain: string): boolean {
  return PUBLIC_ALLOWLIST_DOMAINS.has(domain.trim().toLowerCase())
}

/** True when this address may inherit another mapped address on the same domain. */
export function canShareAllowlistByDomain(email: string): boolean {
  const domain = allowlistEmailDomain(email)
  return domain !== null && !isPublicAllowlistDomain(domain)
}
