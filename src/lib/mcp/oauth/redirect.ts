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

export function registeredRedirectMatches(registered: string[], requested: string): boolean {
  return registered.some((uri) => redirectUriMatches(uri, requested))
}
