const CLAUDE_CALLBACKS = new Set([
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
])

const CHATGPT_STABLE_CALLBACK = 'https://chatgpt.com/connector_platform_oauth_redirect'

/** Cursor sends all three during dynamic registration. Desktop loopback is covered separately. */
const CURSOR_CALLBACKS = new Set([
  'cursor://anysphere.cursor-mcp/oauth/callback',
  'https://www.cursor.com/agents/mcp/oauth/callback',
])

function loopbackUrl(value: string): URL | null {
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:') return null
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return null
    if (url.username || url.password || url.search || url.hash) return null
    if (!url.pathname.startsWith('/callback')) return null
    return url
  } catch {
    return null
  }
}

function chatgptCallback(value: string): boolean {
  if (value === CHATGPT_STABLE_CALLBACK) return true
  try {
    const url = new URL(value)
    return url.protocol === 'https:'
      && url.hostname === 'chatgpt.com'
      && url.pathname.startsWith('/connector/oauth/')
      && url.pathname.length > '/connector/oauth/'.length
      && !url.search && !url.hash && !url.username && !url.password
  } catch {
    return false
  }
}

/**
 * DCR and authorize accept Claude, ChatGPT, Cursor, and RFC 8252 loopback callbacks.
 * Cursor desktop uses `http://localhost:8787/callback`, which the loopback rule already allows.
 */
export function isAllowedRedirectUri(value: string): boolean {
  if (CLAUDE_CALLBACKS.has(value) || CURSOR_CALLBACKS.has(value) || chatgptCallback(value)) return true
  return loopbackUrl(value) !== null
}

/**
 * Exact match, except loopback ports are ignored (RFC 8252). Claude Code and Codex pick an
 * ephemeral port per session.
 */
export function redirectUriMatches(registered: string, requested: string): boolean {
  if (registered === requested) return true
  const left = loopbackUrl(registered)
  const right = loopbackUrl(requested)
  if (!left || !right) return false
  return left.hostname === right.hostname && left.pathname === right.pathname
}

/**
 * ENG-1986: who an app really is, from where it sends people back. An app chooses its own name at
 * registration (anyone can call itself "A47 Support"), but it cannot choose a Claude or ChatGPT
 * return address it doesn't own. This is what the approval screen and Connected apps show.
 */
export function redirectAppLabel(redirectUri: string): string {
  if (CLAUDE_CALLBACKS.has(redirectUri)) return 'Claude'
  if (chatgptCallback(redirectUri)) return 'ChatGPT'
  if (CURSOR_CALLBACKS.has(redirectUri)) return 'Cursor'
  if (loopbackUrl(redirectUri)) return 'An app on your computer'
  return 'An unknown app'
}

/**
 * The label for a registered app. Its return addresses must agree. The one allowed mix is Cursor,
 * which registers its own addresses plus a loopback one for the desktop app. Any other mix (say a
 * Claude address plus a loopback one, under the name "Claude") could be either, so it is unknown.
 */
export function registeredAppLabel(redirectUris: string[]): string {
  const labels = new Set(redirectUris.map(redirectAppLabel))
  const hosted = [...labels].filter((label) => label !== 'An app on your computer')
  if (labels.has('An unknown app') || hosted.length > 1) return 'An unknown app'
  if (hosted.length === 0) return labels.size === 1 ? 'An app on your computer' : 'An unknown app'
  const [only] = hosted
  if (labels.has('An app on your computer') && only !== 'Cursor') return 'An unknown app'
  return only
}

/**
 * ENG-1986: the approval screen's names. `label` comes from the return address. `claimedName` is the
 * app's own registered name, trimmed and capped, shown only when it says something the label doesn't.
 */
export function approvalAppNames(redirectUri: string, clientName: string | null | undefined): { label: string; claimedName: string | null } {
  const label = redirectAppLabel(redirectUri)
  const claimed = (clientName ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
  const sameAsLabel = claimed.toLowerCase() === label.toLowerCase()
  return { label, claimedName: claimed && !sameAsLabel ? claimed : null }
}

/**
 * ENG-2113: a label inside a sentence ("Allow an app on your computer to …"). The generic labels
 * ("An app on your computer", "An unknown app") start lower-case; named hosts keep their capitals.
 */
export function labelInSentence(label: string): string {
  return /^An? /.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label
}

export function registeredRedirectMatches(registered: string[], requested: string): boolean {
  return registered.some((uri) => redirectUriMatches(uri, requested))
}
