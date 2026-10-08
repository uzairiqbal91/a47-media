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
import { fetchDatasetItems, hasApifyToken, runActorBounded, type BoundedRunResult } from '@/lib/ingest/apify'
import { monidRows, runMonidJson, socialVendorsConfigured } from '@/lib/ingest/monid-run'
import { recordApifyCost, type CostSink } from '@/lib/clip-reel/fetch-instagram-clip'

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
  /** Attached photos, in order (ENG-829: Studio uses the first as a reference picture). */
  photos: string[]
  /**
   * With `allowMediaOnly`, the post's picture when it has no photo of its own (ENG-829): its video's
   * or GIF's poster frame, else a quoted post's photo, else its large link-card picture. Always empty
   * when `photos` is not, and for callers that read the post as a source.
   */
  otherPictures: string[]
}

export type XPostResult =
  | { ok: true; post: XPost }
  /**
   * `unsupported_target` — a recognised X URL that is NOT a status (an `/i/article/…` long-form body,
   * a profile, a search). Its content is not publicly reachable, so refusing is the honest answer;
   * fetching it as a status would be wrong and reading its HTML shell would be worse.
   * `fetch_failed` — the endpoint refused, 404'd, or returned a shape without `text` (with
   * `allowMediaOnly`: without text and without any picture), and a backup vendor was configured.
   * `not_configured` — syndication missed and neither Apify nor Monid is configured. Not a crash.
   */
  | { ok: false; reason: 'unsupported_target' | 'fetch_failed' | 'not_configured' }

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
export async function fetchXPost(
  url: string,
  /**
   * `allowMediaOnly`: accept a post with a picture and no text, and fill `otherPictures` (Studio wants
   * the picture, not a source).
   */
  opts: { signal?: AbortSignal; allowMediaOnly?: boolean; sink?: CostSink } = {},
): Promise<XPostResult> {
  const id = xStatusId(url)
  if (!id) return { ok: false, reason: 'unsupported_target' }

  const viaSyndication = await fetchXPostFromSyndication(url, id, opts)
  if (viaSyndication.ok) return viaSyndication

  const viaApify = await fetchXPostViaApify(url, id, opts)
  if (viaApify?.ok) return viaApify

  const viaMonid = await fetchXPostViaMonid(id, opts)
  if (viaMonid?.ok) return viaMonid

  if (!socialVendorsConfigured()) return { ok: false, reason: 'not_configured' }
  return viaSyndication
}

async function fetchXPostFromSyndication(
  url: string,
  id: string,
  opts: { signal?: AbortSignal; allowMediaOnly?: boolean },
): Promise<XPostResult> {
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
  const photos = xPhotoUrls(d)
  const otherPictures = opts.allowMediaOnly && photos.length === 0 ? xOtherPictureUrls(d) : []
  if (!text && !(opts.allowMediaOnly && photos.length + otherPictures.length > 0)) return { ok: false, reason: 'fetch_failed' }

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
      photos,
      otherPictures,
    },
  }
}

/** Apify tweet-scraper or TikHub tweet row → the same XPost shape syndication yields. */
export function parseXPostFromUnknown(row: unknown, statusId: string, opts: { allowMediaOnly?: boolean } = {}): XPost | null {
  if (!row || typeof row !== 'object') return null
  let r = row as Record<string, unknown>
  for (const key of ['data', 'tweet', 'legacy', 'result'] as const) {
    const nested = r[key]
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) r = nested as Record<string, unknown>
  }
  const text = (
    typeof r.fullText === 'string' ? r.fullText
      : typeof r.full_text === 'string' ? r.full_text
        : typeof r.text === 'string' ? r.text
          : ''
  ).trim()
  const author = (r.author && typeof r.author === 'object' ? r.author
    : r.user && typeof r.user === 'object' ? r.user
      : {}) as Record<string, unknown>
  const rawHandle = typeof author.userName === 'string' ? author.userName
    : typeof author.screen_name === 'string' ? author.screen_name
      : typeof author.username === 'string' ? author.username
        : ''
  const handle = /^[A-Za-z0-9_]{1,15}$/.test(rawHandle) ? rawHandle : null
  const authorName =
    (typeof author.name === 'string' && author.name.trim().slice(0, MAX_AUTHOR_CHARS)) ||
    (handle ? `@${handle}` : 'X')
  const entities = (r.entities && typeof r.entities === 'object' ? r.entities : {}) as Record<string, unknown>
  const rawUrls = Array.isArray(entities.urls) ? entities.urls : []
  const outboundLinks: string[] = []
  for (const entry of rawUrls) {
    if (!entry || typeof entry !== 'object') continue
    const expanded = (entry as Record<string, unknown>).expanded_url
    if (typeof expanded !== 'string') continue
    try {
      const { protocol } = new URL(expanded)
      if (protocol === 'http:' || protocol === 'https:') outboundLinks.push(expanded)
    } catch { /* drop */ }
  }
  const photos: string[] = []
  const pushPhoto = (value: unknown) => {
    if (typeof value === 'string' && value.startsWith('https://') && /pbs\.twimg\.com/i.test(value) && !photos.includes(value)) {
      photos.push(value)
    }
  }
  for (const media of Array.isArray(r.media) ? r.media : []) {
    if (!media || typeof media !== 'object') continue
    const m = media as Record<string, unknown>
    pushPhoto(m.media_url_https ?? m.url)
  }
  const createdAt = typeof r.createdAt === 'string' ? r.createdAt : typeof r.created_at === 'string' ? r.created_at : null
  if (!text && !(opts.allowMediaOnly && photos.length > 0)) return null
  return {
    text,
    authorName,
    authorHandle: handle,
    createdAt,
    outboundLinks: Array.from(new Set(outboundLinks)),
    statusUrl: handle ? `https://x.com/${handle}/status/${statusId}` : `https://x.com/i/status/${statusId}`,
    photos,
    otherPictures: [],
  }
}

async function fetchXPostViaApify(
  url: string,
  id: string,
  opts: { allowMediaOnly?: boolean; sink?: CostSink },
): Promise<XPostResult | null> {
  if (!hasApifyToken()) return null
  try {
    const run = await runActorBounded(
      X_THREAD_ACTOR,
      { startUrls: [url], maxItems: 1 },
      { timeoutSecs: X_THREAD_ACTOR_TIMEOUT_SECS, waitMs: X_THREAD_WAIT_MS, maxChargeUsd: X_THREAD_MAX_CHARGE_USD },
    )
    await recordApifyCost(opts.sink, run, 'x_post_fetch')
    if (run.indeterminate || run.status !== 'SUCCEEDED' || !run.datasetId) return null
    const items = await fetchDatasetItems(run.datasetId)
    const post = parseXPostFromUnknown(items[0], id, opts)
    return post ? { ok: true, post } : null
  } catch (err) {
    console.warn('[x-post] apify fallback failed', err instanceof Error ? err.message : String(err))
    return null
  }
}

async function fetchXPostViaMonid(
  id: string,
  opts: { allowMediaOnly?: boolean },
): Promise<XPostResult | null> {
  const output = await runMonidJson({
    provider: 'tikhub',
    endpoint: '/api/v1/twitter/web/fetch_tweet_detail',
    input: { query: { tweet_id: id } },
    waitMs: 45_000,
    label: 'x',
  })
  if (!output) return null
  for (const row of monidRows(output)) {
    const post = parseXPostFromUnknown(row, id, opts)
    if (post) return { ok: true, post }
  }
  const post = parseXPostFromUnknown(output, id, opts)
  return post ? { ok: true, post } : null
}

/** `mediaDetails[]` picture addresses of the given types (a video's `media_url_https` is its poster). */
function mediaUrls(d: Record<string, unknown>, types: readonly string[]): string[] {
  const urls: string[] = []
  for (const media of Array.isArray(d.mediaDetails) ? d.mediaDetails : []) {
    const m = media && typeof media === 'object' ? (media as Record<string, unknown>) : {}
    if (typeof m.type === 'string' && types.includes(m.type) && typeof m.media_url_https === 'string' && m.media_url_https.startsWith('https://')) {
      urls.push(m.media_url_https)
    }
  }
  return urls
}

/** Photo URLs from the syndication payload: `photos[].url`, else `mediaDetails[]` of type photo. */
function xPhotoUrls(d: Record<string, unknown>): string[] {
  const urls: string[] = []
  for (const photo of Array.isArray(d.photos) ? d.photos : []) {
    const url = photo && typeof photo === 'object' ? (photo as Record<string, unknown>).url : null
    if (typeof url === 'string' && url.startsWith('https://')) urls.push(url)
  }
  return urls.length > 0 ? urls : mediaUrls(d, ['photo'])
}

/**
 * Picture fields of the cards that show one large picture, largest first; each holds
 * `{ image_value: { url } }` (recorded from a live Reuters post, 2026-09-26). A small `summary` card's
 * square thumbnail is left out: it is usually the site's logo, which is never the item.
 */
const CARD_IMAGE_FIELDS: Record<string, readonly string[]> = {
  summary_large_image: ['photo_image_full_size_original', 'summary_photo_image_original', 'thumbnail_image_original', 'photo_image_full_size_large', 'summary_photo_image_large'],
  player: ['player_image_original', 'player_image_large'],
}

/** A post's picture when it has no photo: its video's or GIF's poster, a quoted post's photo, its large card. */
function xOtherPictureUrls(d: Record<string, unknown>): string[] {
  const posters = mediaUrls(d, ['video', 'animated_gif'])
  if (posters.length > 0) return posters
  const quoted = d.quoted_tweet && typeof d.quoted_tweet === 'object' ? xPhotoUrls(d.quoted_tweet as Record<string, unknown>) : []
  if (quoted.length > 0) return quoted
  const card = d.card && typeof d.card === 'object' ? (d.card as Record<string, unknown>) : {}
  const fields = typeof card.name === 'string' ? (CARD_IMAGE_FIELDS[card.name] ?? []) : []
  const values = card.binding_values && typeof card.binding_values === 'object' ? (card.binding_values as Record<string, unknown>) : {}
  const urls: string[] = []
  for (const field of fields) {
    const entry = values[field] as { image_value?: { url?: unknown } } | undefined
    const url = entry?.image_value?.url
    if (typeof url === 'string' && url.startsWith('https://') && !urls.includes(url)) urls.push(url)
  }
  return urls
}

/* ────────────────────────── ENG-776: the author's own follow-ups ────────────────────────── */

/**
 * ENG-776 — the conversation is read through an Apify actor (Andre's decision 2026-09-21). The
 * free syndication timeline page worked from a laptop and was throttled per source address from
 * Vercel (HTTP 429 for 15+ min), so staging only ever read the head tweet. The actor answers a
 * `conversationIds` search with every reply in the conversation (never the head — that is what the
 * syndication read already holds); measured 30 rows in 9 s for $0.012 ($0.0004 per row).
 */
export const X_THREAD_ACTOR = 'apidojo/tweet-scraper'
/** Rows asked for. Other people's replies are in the same list, so this is well above the 25 kept. */
const X_THREAD_MAX_ITEMS = 60
const X_THREAD_ACTOR_TIMEOUT_SECS = 60
const X_THREAD_WAIT_MS = 45_000
/** Hard cap per lookup; at $0.0004 a row this is ~125 rows, twice the ask. */
export const X_THREAD_MAX_CHARGE_USD = 0.05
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
 * ENG-776 fix 2 — whether the follow-ups were actually looked for. `ok` means the conversation was
 * read (a single tweet then really is a single tweet); `failed` is any actor failure, named in the
 * log; `not_attempted` means no id, no handle or no Apify token. `throttled` was the syndication
 * page's HTTP 429 and is no longer produced now the actor does the lookup; it stays in the type so
 * the tool contract that lists it is unchanged. A reader that only sees one tweet cannot tell these
 * apart without it, and the chat once told the operator "it's a single tweet" about a thread that
 * was merely unreachable.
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

/** The conversation as parsed: each tweet with what it replies to and who wrote it. */
export interface ParsedTimeline {
  tweets: XThreadTweet[]
  /** `in_reply_to_status_id_str` per tweet, index-aligned with `tweets`. */
  replyTo: (string | null)[]
  /** The author handle per tweet, index-aligned with `tweets`. */
  authors: (string | null)[]
}

/** Pure. Map the actor's dataset rows into the reply graph; a row missing its id or text is skipped. */
export function parseConversationItems(items: unknown[]): ParsedTimeline {
  const out: ParsedTimeline = { tweets: [], replyTo: [], authors: [] }
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const t = item as Record<string, unknown>
    const id = typeof t.id === 'string' && /^\d{1,25}$/.test(t.id) ? t.id : null
    const text = (typeof t.fullText === 'string' ? t.fullText : typeof t.text === 'string' ? t.text : '').trim()
    if (!id || !text) continue
    const author = (t.author && typeof t.author === 'object' ? t.author : {}) as Record<string, unknown>
    const handle = typeof author.userName === 'string' && /^[A-Za-z0-9_]{1,15}$/.test(author.userName) ? author.userName : null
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
    out.tweets.push({ id, text, createdAt: typeof t.createdAt === 'string' ? t.createdAt : null, outboundLinks: Array.from(new Set(outboundLinks)) })
    out.replyTo.push(typeof t.inReplyToId === 'string' ? t.inReplyToId : null)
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
 * ENG-792 — threads already read THIS TURN, keyed on the head tweet id.
 *
 * "Make me a carousel based on this thread" has the model call `read_social_post` first (free)
 * and then `research_topic` with the same URL pinned, whose operator read calls {@link fetchXThread}
 * again: two identical actor runs, ~$0.024 and ~10 s each, for one thread. The cache lives on the
 * turn's persisted URL state (`TurnUrlState.xThreads`), which every tool step loads and saves, so
 * the second read reuses the first's rows whichever runtime served it. Only a lookup that READ the
 * conversation is kept; a failed one is retried. Bounded at {@link X_THREAD_CACHE_MAX} entries.
 */
export type XThreadCache = Record<string, XThread>
export const X_THREAD_CACHE_MAX = 5

/** The turn's thread cache, created on first use; `undefined` for a caller with no turn state. */
export function threadCacheFor(holder: { xThreads?: XThreadCache } | null | undefined): XThreadCache | undefined {
  if (!holder) return undefined
  holder.xThreads ??= {}
  return holder.xThreads
}

function rememberThread(cache: XThreadCache, id: string, thread: XThread): void {
  const keys = Object.keys(cache)
  for (let i = 0; keys.length - i >= X_THREAD_CACHE_MAX; i++) delete cache[keys[i]]
  cache[id] = thread
}

/**
 * Read the conversation under `post` through the Apify actor and rebuild the author's thread.
 * Never throws; on any failure the thread is the head tweet alone — the pre-ENG-776 read, not a
 * refusal. `sink` records the run's cost on the workspace ledger when the caller has one. `cache`
 * (ENG-792) is the turn's {@link XThreadCache}: a thread read earlier this turn is returned from it
 * without a second actor run.
 */
export async function fetchXThread(
  post: XPost,
  opts: { signal?: AbortSignal; sink?: CostSink; cache?: XThreadCache } = {},
): Promise<XThread> {
  const id = xStatusId(post.statusUrl)
  const head: XThreadTweet = { id: id ?? '', text: post.text, createdAt: post.createdAt, outboundLinks: post.outboundLinks }
  const single = (lookup: XThreadLookup): XThread => ({ tweets: [head], truncated: false, dropped: 0, lookup })
  if (!id || !post.authorHandle) return single('not_attempted')
  const cached = id && opts.cache ? opts.cache[id] : undefined
  if (cached) {
    console.info(`[x-thread] @${post.authorHandle} conversation ${id} reused from this turn's cache (${cached.tweets.length} tweets)`)
    return cached
  }
  if (!hasApifyToken()) return single('not_attempted')
  // Every fail-open path SAYS WHY (ENG-776 fix 1). The first staging run fell back to the single
  // tweet in silence; the cause was only found by re-probing from a laptop. A fallback nobody can
  // see is a fallback nobody can fix.
  const fallOpen = (why: string): XThread => {
    console.warn(`[x-thread] thread lookup for @${post.authorHandle} fell back to the single tweet: ${why}`)
    return single('failed')
  }
  let run: BoundedRunResult
  try {
    run = await runActorBounded(
      X_THREAD_ACTOR,
      { conversationIds: [id], maxItems: X_THREAD_MAX_ITEMS },
      { timeoutSecs: X_THREAD_ACTOR_TIMEOUT_SECS, waitMs: X_THREAD_WAIT_MS, maxChargeUsd: X_THREAD_MAX_CHARGE_USD },
    )
  } catch (error) {
    return fallOpen(`actor start failed (${error instanceof Error ? error.message : String(error)})`)
  }
  await recordApifyCost(opts.sink, run, 'x_thread_lookup')
  if (run.indeterminate) return fallOpen(`actor run ${run.runId} did not settle (${run.status})`)
  if (run.status !== 'SUCCEEDED' || !run.datasetId) return fallOpen(`actor run ${run.runId} ended ${run.status}`)
  let items: unknown[]
  try {
    items = await fetchDatasetItems(run.datasetId)
  } catch (error) {
    return fallOpen(`dataset read failed (${error instanceof Error ? error.message : String(error)})`)
  }
  const conversation = parseConversationItems(items)
  if (conversation.tweets.length === 0) {
    console.warn(`[x-thread] @${post.authorHandle} conversation ${id} came back empty (${items.length} rows, $${run.costUsd ?? '?'})`)
    const empty = single('ok')
    if (opts.cache) rememberThread(opts.cache, id, empty)
    return empty
  }
  const thread = assembleThread(head, post.authorHandle, conversation)
  if (thread.tweets.length === 1) {
    console.warn(`[x-thread] @${post.authorHandle} conversation (${conversation.tweets.length} rows) has no self-reply to ${id}`)
  }
  if (opts.cache) rememberThread(opts.cache, id, thread)
  return thread
}

/** "1/ … \n\n2/ …" — the thread as one source text, numbered so a writer can cite a position. */
export function threadText(thread: XThread): string {
  if (thread.tweets.length === 1) return thread.tweets[0].text
  return thread.tweets.map((t, i) => `${i + 1}/ ${t.text}`).join('\n\n')
}
