/**
 * X post adapter (ENG-176 U2).
 *
 * An `x.com/…/status/…` URL served to a server-side fetcher is a 246 KB JavaScript shell with no post
 * text in it — which is why the measured failure on 2026-07-25 was `read_image_url` returning
 * `not_an_image` against that shell and the agent giving up. The PUBLIC SYNDICATION endpoint (the one
 * that backs embedded tweets) returns the post's text, author, timestamp and outbound links as JSON,
 * unauthenticated and with no API key. Verified 2026-07-25 against status `2080710971228918066`,
 * whose response is pinned as this module's test fixture.
 *
 * ── The seam (KTD11) ──
 * The endpoint is UNDOCUMENTED and can change without notice. Three things keep that survivable:
 * it is one module behind one function, a shape change is a clean typed refusal rather than a crash,
 * and no other host depends on it. The first fallback is NOT a new vendor — this platform already
 * owns an X OAuth app (`X_CLIENT_ID` / `X_CLIENT_SECRET`, used by `src/app/api/x/post/route.ts`), so
 * a syndication break is answered by minting an app-only token against credentials we already hold,
 * subject to whether the app's API tier entitles tweet lookup. Confirm the tier before relying on it.
 *
 * ── What this module must never do ──
 * A missing, 404, or shape-changed response is a typed refusal. Never a fallback to the generic HTML
 * path (that reads the JavaScript shell and "succeeds" with chrome), and never a fallback to a model
 * (`extractSocialViaGemini` answers from Gemini's memory of a brand's social presence — for a post
 * that is fabrication, R19/KTD23).
 */

import { safeFetch } from '@/lib/net/safe-fetch'

/** Hosts whose `/status/<id>` URLs this adapter recognises. Suffix-matched, mirroring `isSocialHost`,
 *  so `mobile.x.com` is covered and `x.com.evil.example` is not. */
const X_HOST_SUFFIXES = ['x.com', 'twitter.com'] as const

const SYNDICATION_ENDPOINT = 'https://cdn.syndication.twimg.com/tweet-result'

/** Bound the syndication call. A bare `fetch` inherits no timeout and this runs under a route budget. */
const X_FETCH_TIMEOUT_MS = 8_000

/** Author display name cap — parity with `MAX_HEADLINE_CHARS` on the HTML extraction path. */
const MAX_AUTHOR_CHARS = 300

/** Cap on the JSON we will buffer. A post is a couple of KB; anything near this is not a post. */
const MAX_SYNDICATION_BYTES = 512_000

const X_UA = 'Mozilla/5.0 (compatible; A47-SourceReader/1.0; +https://a47media.com/bot)'

export interface XPost {
  /** The post text, with the trailing `t.co` link left in place exactly as X returns it. */
  text: string
  /** Display name of the author — becomes the outlet label on the pinned source. */
  authorName: string
  /** `@handle`, when present. */
  authorHandle: string | null
  /** ISO 8601 timestamp — becomes the source's published date. */
  createdAt: string | null
  /** Un-shortened outbound links from `entities.urls[].expanded_url`, for the one-hop follow (U3). */
  outboundLinks: string[]
  /** The canonical status URL. */
  statusUrl: string
}

export type XPostResult =
  | { ok: true; post: XPost }
  /**
   * `unsupported_target` — a recognised X URL that is NOT a status (an `/i/article/…` long-form body,
   * a profile, a search). Its content is not publicly reachable, so refusing is the honest answer;
   * fetching it as a status would be wrong and reading its HTML shell would be worse.
   * `fetch_failed` — the endpoint refused, 404'd, or returned a shape without `text`.
   */
  | { ok: false; reason: 'unsupported_target' | 'fetch_failed' }

/**
 * True for an X ARTICLE — X's own long-form format, `x.com/i/article/<id>`.
 *
 * Not publicly readable by anyone without the app, and NOT a status: its trailing digits are an
 * article id, so parsing them as a status id would fetch a different, unrelated post and cite it as
 * the operator's source. Recognised explicitly so it earns its own message (ENG-176 A4) instead of
 * the generic "that social platform does not let us read posts", which tells an operator whose post
 * we DID read nothing useful about what to do next.
 */
export function isXArticle(url: string): boolean {
  if (!isXHost(url)) return false
  try {
    return /^\/i\/article\//.test(new URL(url).pathname)
  } catch {
    return false
  }
}

/** True for any URL on an X host, whether or not it is a status. */
export function isXHost(url: string): boolean {
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return false
  }
  return X_HOST_SUFFIXES.some((s) => host === s || host.endsWith('.' + s))
}

/**
 * The numeric status id in an X URL, or null.
 *
 * Deliberately strict: the id must be all digits and follow a `/status/` (or `/statuses/`) segment.
 * An `x.com/i/article/<digits>` URL also ends in digits and is NOT a status — reading its id as one
 * would fetch a different, unrelated post, which is the worst possible outcome for a source reader.
 */
export function xStatusId(url: string): string | null {
  if (!isXHost(url)) return null
  let path: string
  try {
    path = new URL(url).pathname
  } catch {
    return null
  }
  const m = path.match(/\/status(?:es)?\/(\d{1,25})(?:\/|$)/)
  return m ? m[1] : null
}

/**
 * The syndication `token` parameter. The endpoint requires the key to be PRESENT; it is a cache-buster
 * derived from the id rather than a credential, so any stable derivation works and none of it is
 * secret. Derived from the id so the same post always requests the same URL.
 */
function syndicationToken(id: string): string {
  const n = Number(id) / 1e15
  return (n * Math.PI).toString(36).replace(/(0+|\.)/g, '')
}

/** Read a JSON body with a hard byte cap, without buffering an unbounded response first. */
async function readCappedJson(res: Response): Promise<unknown | null> {
  // The WHOLE read is guarded, not just the JSON.parse. `getReader()` throws outright on an already
  // locked or disturbed stream, and this module's contract is that every failure is one of the two
  // typed refusals — a throw escaping here would become an unhandled rejection in the reader's pool.
  try {
    const reader = res.body?.getReader()
    if (!reader) return null
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.length
      if (total > MAX_SYNDICATION_BYTES) {
        await reader.cancel()
        return null
      }
      chunks.push(value)
    }
    return JSON.parse(new TextDecoder().decode(Buffer.concat(chunks)))
  } catch {
    return null
  }
}

/**
 * Fetch one X post. Never throws — every failure is one of the two typed refusals.
 *
 * Field-by-field revalidation of the parsed blob rather than a cast: the response is untrusted and
 * undocumented, so a shape change must degrade to `fetch_failed` and not to a survivor with an empty
 * body (which would be an "excerpt" of nothing, cited as though we had read the post).
 */
export async function fetchXPost(url: string, opts: { signal?: AbortSignal } = {}): Promise<XPostResult> {
  const id = xStatusId(url)
  if (!id) return { ok: false, reason: 'unsupported_target' }

  const endpoint = `${SYNDICATION_ENDPOINT}?id=${encodeURIComponent(id)}&token=${encodeURIComponent(syndicationToken(id))}&lang=en`

  let res: Response
  try {
    res = await safeFetch(
      endpoint,
      {
        signal: opts.signal ?? AbortSignal.timeout(X_FETCH_TIMEOUT_MS),
        headers: { 'user-agent': X_UA, accept: 'application/json' },
      },
      { connectTimeIpCheck: true },
    )
  } catch {
    return { ok: false, reason: 'fetch_failed' }
  }
  if (!res.ok) {
    // `.catch()`, not `try/catch`. `ReadableStream.cancel()` throws SYNCHRONOUSLY in some states and
    // returns a REJECTING promise in others, so a `try/catch` around a `void`-ed call catches only
    // half the cases — the other half becomes a process-level unhandled rejection, surfacing far from
    // the request that caused it. `cancelBody` in verify-sources.ts was fixed for exactly this in the
    // same PR that added this file; the pattern has to be the same in both places.
    void res.body?.cancel().catch(() => {})
    return { ok: false, reason: 'fetch_failed' }
  }

  const data = await readCappedJson(res)
  if (!data || typeof data !== 'object') return { ok: false, reason: 'fetch_failed' }
  const d = data as Record<string, unknown>

  const text = typeof d.text === 'string' ? d.text.trim() : ''
  if (!text) return { ok: false, reason: 'fetch_failed' }

  const user = (d.user && typeof d.user === 'object' ? d.user : {}) as Record<string, unknown>
  // Author fields are ATTACKER-CONTROLLED (anyone can set an X display name) and they ride out to the
  // tool-calling model in the citation projection as `source_name`/`title`. Every other source path
  // caps that at MAX_HEADLINE_CHARS during extraction; this adapter skips extraction entirely, so the
  // cap has to be applied here or an unbounded display name reaches the model context. The handle is
  // additionally validated against X's own charset because it is interpolated into `statusUrl`.
  const rawHandle = typeof user.screen_name === 'string' ? user.screen_name : ''
  const handle = /^[A-Za-z0-9_]{1,15}$/.test(rawHandle) ? rawHandle : null
  const authorName =
    (typeof user.name === 'string' && user.name.trim().slice(0, MAX_AUTHOR_CHARS)) ||
    (handle ? `@${handle}` : 'X')

  const entities = (d.entities && typeof d.entities === 'object' ? d.entities : {}) as Record<string, unknown>
  const rawUrls = Array.isArray(entities.urls) ? entities.urls : []
  const outboundLinks: string[] = []
  for (const entry of rawUrls) {
    if (!entry || typeof entry !== 'object') continue
    const expanded = (entry as Record<string, unknown>).expanded_url
    if (typeof expanded !== 'string') continue
    try {
      const { protocol } = new URL(expanded)
      if (protocol === 'http:' || protocol === 'https:') outboundLinks.push(expanded)
    } catch {
      /* not a URL — drop it rather than hand a caller something unfetchable */
    }
  }

  return {
    ok: true,
    post: {
      text,
      authorName,
      authorHandle: handle,
      createdAt: typeof d.created_at === 'string' ? d.created_at : null,
      outboundLinks: Array.from(new Set(outboundLinks)),
      statusUrl: handle ? `https://x.com/${handle}/status/${id}` : `https://x.com/i/status/${id}`,
    },
  }
}
