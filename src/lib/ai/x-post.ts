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

/* ────────────────────────── ENG-776: the author's own follow-ups ────────────────────────── */

/**
 * The author's public timeline page. Free and unauthenticated like the tweet endpoint, and the one
 * free place that says WHICH tweet each tweet replies to (`in_reply_to_status_id_str`) — the
 * `tweet-result` endpoint carries no reply list, and the official conversation search is a paid
 * API tier this platform does not hold. The page embeds its data as Next.js `__NEXT_DATA__` JSON.
 *
 * Limitation, stated to the model too: the page lists the author's ~20 most recent tweets, so a
 * thread is rebuilt only while it is that recent. Anything older reads as the head tweet alone —
 * exactly what every X link read before ENG-776.
 */
const TIMELINE_ENDPOINT = 'https://syndication.twitter.com/srv/timeline-profile/screen-name'
/** The page is ~130 KB for a busy account; three times that is plenty, and bounded. */
const MAX_TIMELINE_BYTES = 1_500_000
/** A thread is the AUTHOR'S replies to their own previous tweet, in order. Bounded twice. */
export const MAX_THREAD_TWEETS = 25
/**
 * Keeps the head tweet first inside the source excerpt: `EXCERPT_MAX_CHARS` is 4,000 and the
 * excerpt selector scores windows against the author name, which for a 7,000-char thread would
 * keep an arbitrary window rather than the opening. Cutting here, whole tweets only, keeps "1/ …"
 * at the top and names how many were dropped.
 */
export const MAX_THREAD_CHARS = 3_800

export interface XThreadTweet {
  id: string
  text: string
  createdAt: string | null
  outboundLinks: string[]
}

/**
 * ENG-776 fix 2 — whether the follow-ups were actually looked for. `ok` means the author's timeline
 * was read (a single tweet then really is a single tweet, as far as that page shows); `throttled`
 * means X refused the page for this address (HTTP 429 — measured to last 10+ minutes); `failed`
 * is any other reason. A reader that only sees one tweet cannot tell these apart without it, and
 * the chat told the operator "it's a single tweet" about a thread that was merely unreachable.
 */
export type XThreadLookup = 'ok' | 'throttled' | 'failed' | 'not_attempted'

export interface XThread {
  /** The head tweet first, then the author's own replies in reply order. */
  tweets: XThreadTweet[]
  /** True when the chain was cut by {@link MAX_THREAD_TWEETS} or {@link MAX_THREAD_CHARS}. */
  truncated: boolean
  /** Reply tweets that exist on the timeline but were cut. Zero when nothing was dropped. */
  dropped: number
  /** See {@link XThreadLookup}. */
  lookup: XThreadLookup
}

/** The author's timeline as parsed: each tweet with what it replies to and who wrote it. */
export interface ParsedTimeline {
  tweets: XThreadTweet[]
  /** `in_reply_to_status_id_str` per tweet, index-aligned with `tweets`. */
  replyTo: (string | null)[]
  /** The author handle per tweet, index-aligned with `tweets`. */
  authors: (string | null)[]
}

/** Pure. Read every tweet the embedded timeline JSON carries; a bad page yields nothing. */
export function parseTimelineTweets(html: string): ParsedTimeline {
  const out: ParsedTimeline = { tweets: [], replyTo: [], authors: [] }
  const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/)
  if (!m) return out
  let data: unknown
  try {
    data = JSON.parse(m[1])
  } catch {
    return out
  }
  const entries = (((data as Record<string, unknown>)?.props as Record<string, unknown>)?.pageProps as Record<string, unknown>)?.timeline
  const list = entries && typeof entries === 'object' ? (entries as Record<string, unknown>).entries : null
  if (!Array.isArray(list)) return out
  for (const entry of list) {
    const tweet = (entry as Record<string, unknown>)?.content && typeof (entry as Record<string, unknown>).content === 'object'
      ? ((entry as Record<string, unknown>).content as Record<string, unknown>).tweet
      : null
    if (!tweet || typeof tweet !== 'object') continue
    const t = tweet as Record<string, unknown>
    const id = typeof t.id_str === 'string' && /^\d{1,25}$/.test(t.id_str) ? t.id_str : null
    const text = (typeof t.full_text === 'string' ? t.full_text : typeof t.text === 'string' ? t.text : '').trim()
    if (!id || !text) continue
    const user = (t.user && typeof t.user === 'object' ? t.user : {}) as Record<string, unknown>
    const handle = typeof user.screen_name === 'string' && /^[A-Za-z0-9_]{1,15}$/.test(user.screen_name) ? user.screen_name : null
    const entities = (t.entities && typeof t.entities === 'object' ? t.entities : {}) as Record<string, unknown>
    const urls = Array.isArray(entities.urls) ? entities.urls : []
    const outboundLinks: string[] = []
    for (const u of urls) {
      const expanded = u && typeof u === 'object' ? (u as Record<string, unknown>).expanded_url : null
      if (typeof expanded !== 'string') continue
      try {
        const { protocol } = new URL(expanded)
        if (protocol === 'http:' || protocol === 'https:') outboundLinks.push(expanded)
      } catch { /* not a URL */ }
    }
    out.tweets.push({ id, text, createdAt: typeof t.created_at === 'string' ? t.created_at : null, outboundLinks: Array.from(new Set(outboundLinks)) })
    out.replyTo.push(typeof t.in_reply_to_status_id_str === 'string' ? t.in_reply_to_status_id_str : null)
    out.authors.push(handle)
  }
  return out
}

/** Numeric-string order without BigInt (the build targets pre-ES2020): shorter is smaller, else lexical. */
function compareIds(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Pure. Walk the chain "a tweet by `authorHandle` that replies to the previous tweet" from the head,
 * in order. Other people's replies never count (the operator's definition of a thread). Bounded by
 * tweet count and by characters, whole tweets only, head always kept.
 */
export function assembleThread(
  head: XThreadTweet,
  authorHandle: string,
  timeline: ParsedTimeline,
): XThread {
  const tweets: XThreadTweet[] = [head]
  let chars = head.text.length
  let truncated = false
  let dropped = 0
  let current = head.id
  const seen = new Set([head.id])
  for (let hops = 0; hops < MAX_THREAD_TWEETS * 2; hops++) {
    let nextIndex = -1
    for (let i = 0; i < timeline.tweets.length; i++) {
      if (timeline.replyTo[i] === current && timeline.authors[i]?.toLowerCase() === authorHandle.toLowerCase() && !seen.has(timeline.tweets[i].id)) {
        // The EARLIEST reply by the author to this tweet is the thread's next post.
        if (nextIndex === -1 || compareIds(timeline.tweets[i].id, timeline.tweets[nextIndex].id) < 0) nextIndex = i
      }
    }
    if (nextIndex === -1) break
    const next = timeline.tweets[nextIndex]
    seen.add(next.id)
    current = next.id
    if (tweets.length >= MAX_THREAD_TWEETS || chars + next.text.length + 2 > MAX_THREAD_CHARS) {
      truncated = true
      dropped += 1
      continue // keep walking only to COUNT what was dropped
    }
    tweets.push(next)
    chars += next.text.length + 2
  }
  return { tweets, truncated, dropped, lookup: 'ok' }
}

/**
 * Fetch the author's timeline and rebuild the thread under `post`. Never throws; on any failure
 * the thread is the head tweet alone — the pre-ENG-776 read, not a refusal.
 */
export async function fetchXThread(post: XPost, opts: { signal?: AbortSignal } = {}): Promise<XThread> {
  const id = xStatusId(post.statusUrl)
  const head: XThreadTweet = { id: id ?? '', text: post.text, createdAt: post.createdAt, outboundLinks: post.outboundLinks }
  const single = (lookup: XThreadLookup): XThread => ({ tweets: [head], truncated: false, dropped: 0, lookup })
  if (!id || !post.authorHandle) return single('not_attempted')
  // Every fail-open path SAYS WHY (ENG-776 fix 1). The first staging run fell back to the single
  // tweet in silence; the cause — X throttling this page per source address with a 429 — was only
  // found by re-probing from a laptop. A fallback nobody can see is a fallback nobody can fix.
  const fallOpen = (why: string, lookup: XThreadLookup = 'failed'): XThread => {
    console.warn(`[x-thread] thread lookup for @${post.authorHandle} fell back to the single tweet: ${why}`)
    return single(lookup)
  }
  let res: Response
  try {
    res = await safeFetch(
      `${TIMELINE_ENDPOINT}/${encodeURIComponent(post.authorHandle)}`,
      {
        signal: opts.signal ?? AbortSignal.timeout(X_FETCH_TIMEOUT_MS),
        headers: { 'user-agent': X_UA, accept: 'text/html' },
      },
      { connectTimeIpCheck: true },
    )
  } catch (error) {
    return fallOpen(`fetch failed (${error instanceof Error ? error.message : String(error)})`)
  }
  if (!res.ok) {
    void res.body?.cancel().catch(() => {})
    return res.status === 429
      ? fallOpen('HTTP 429 — X is throttling the timeline page for this address', 'throttled')
      : fallOpen(`HTTP ${res.status}`)
  }
  let html = ''
  try {
    const reader = res.body?.getReader()
    if (!reader) return fallOpen('empty body')
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.length
      if (total > MAX_TIMELINE_BYTES) {
        await reader.cancel()
        return fallOpen(`page over ${MAX_TIMELINE_BYTES} bytes`)
      }
      chunks.push(value)
    }
    html = new TextDecoder().decode(Buffer.concat(chunks))
  } catch (error) {
    return fallOpen(`read failed (${error instanceof Error ? error.message : String(error)})`)
  }
  const timeline = parseTimelineTweets(html)
  if (timeline.tweets.length === 0) return fallOpen(`no timeline JSON in a ${html.length}-byte page`)
  const thread = assembleThread(head, post.authorHandle, timeline)
  if (thread.tweets.length === 1) {
    console.warn(`[x-thread] @${post.authorHandle} timeline (${timeline.tweets.length} tweets) has no self-reply to ${id}`)
  }
  return thread
}

/** "1/ … \n\n2/ …" — the thread as one source text, numbered so a writer can cite a position. */
export function threadText(thread: XThread): string {
  if (thread.tweets.length === 1) return thread.tweets[0].text
  return thread.tweets.map((t, i) => `${i + 1}/ ${t.text}`).join('\n\n')
}
