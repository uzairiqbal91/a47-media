/**
 * The OAuth callback routes under `/dashboard/settings`. They auto-redirect within a
 * couple of seconds and read as transient, so the persistent mobile chrome — the
 * bottom tab bar and the help bubble — stays off them (KTD9): a nav bar on a screen
 * the user is being carried straight off invites a tap that cancels the connection.
 */
const OAUTH_CALLBACK_PATTERN = /^\/dashboard\/settings\/[a-z0-9-]+-callback(\/|$)/

export function isOAuthCallbackRoute(pathname: string | null): boolean {
  if (!pathname) return false
  return OAUTH_CALLBACK_PATTERN.test(pathname)
}
