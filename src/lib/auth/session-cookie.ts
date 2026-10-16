import { stringFromBase64URL } from '@supabase/ssr'

/** `sb-<project>-auth-token`, or one chunk of it (`….0`, `….1`, …). Never the `-code-verifier` or `-user` cookie. */
const AUTH_COOKIE = /^(sb-[^.]+-auth-token)(?:\.(0|[1-9]\d*))?$/
const BASE64_PREFIX = 'base64-'

type Cookie = { name: string; value: string }

/** The same test auth-js applies (`_isValidSession`) to what it reads from storage. */
function isUsableSession(stored: string): boolean {
  try {
    const text = stored.startsWith(BASE64_PREFIX) ? stringFromBase64URL(stored.slice(BASE64_PREFIX.length)) : stored
    const session: unknown = JSON.parse(text)
    return (
      typeof session === 'object' &&
      session !== null &&
      'access_token' in session &&
      'refresh_token' in session &&
      'expires_at' in session
    )
  } catch {
    return false
  }
}

/**
 * ENG-1355 — the Supabase session cookies that should be cleared from this browser.
 *
 * A half-saved session (ENG-1352) leaves cookies Supabase cannot read: a lone `….1` chunk, a
 * value that is a bare string or token, or a value with another cookie glued in. auth-js turns
 * such a value into a string and crashes ("Cannot create property 'user' on string"), the user
 * reads as signed out on the server, and the browser keeps the cookie, so every visit loops.
 *
 * When the session's cookies hold a usable session, only the cookies around it (stale chunks, a
 * damaged whole cookie) are returned; otherwise every cookie of that session is, so the user
 * simply signs in again.
 */
export function unusableAuthCookieNames(cookies: readonly Cookie[]): string[] {
  const sessions = new Map<string, { whole?: string; chunks: Map<number, string>; names: string[] }>()
  for (const { name, value } of cookies) {
    const match = AUTH_COOKIE.exec(name)
    if (!match) continue
    const key = match[1]
    let session = sessions.get(key)
    if (!session) {
      session = { chunks: new Map(), names: [] }
      sessions.set(key, session)
    }
    session.names.push(name)
    if (match[2] === undefined) session.whole = value
    else session.chunks.set(Number(match[2]), value)
  }

  const unusable: string[] = []
  for (const [key, session] of sessions) {
    // @supabase/ssr reads the whole cookie when it is set, else the chunks `.0`, `.1`, … up to the
    // first gap. Keep the first of those that holds a usable session (a damaged whole cookie beside
    // good chunks loses only itself: with it gone, ssr reads the chunks).
    const chunkNames: string[] = []
    let chunked = ''
    for (let i = 0; session.chunks.get(i); i++) {
      chunked += session.chunks.get(i)
      chunkNames.push(`${key}.${i}`)
    }
    const keep =
      session.whole && isUsableSession(session.whole)
        ? [key]
        : chunked && isUsableSession(chunked)
          ? chunkNames
          : []
    unusable.push(...session.names.filter((name) => !keep.includes(name)))
  }
  return unusable
}
