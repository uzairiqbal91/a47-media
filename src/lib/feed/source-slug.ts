/**
 * The identity of a feed URL — ENG-551 (U2a).
 *
 * `feed_articles` is GLOBAL: one row per `source_url`, shared by every workspace. What tells a
 * workspace which of those rows are *its* candidates is `feed_articles.source`, and that is what
 * this module computes. So the rule is not negotiable:
 *
 *   THE SAME FEED URL MUST YIELD THE SAME SLUG IN EVERY WORKSPACE, FOREVER.
 *
 * If two workspaces added `https://gulfnews.com/stories.rss` and got two different slugs, the feed
 * would be fetched twice, the second insert would be swallowed by `ON CONFLICT (source_url) DO
 * NOTHING`, and exactly one of the two workspaces would ever see a Gulf News story — the other's
 * morning run would report an empty day with a healthy-looking feed list. Hence: pure function of
 * the URL, no workspace id, no counter, no timestamp, no randomness.
 *
 * ── Why a hash suffix exists ──
 *
 * The readable form (`khaleejtimes-com-rss`) is what an operator recognises in a log line, so it is
 * used whenever it is a faithful rendering of the URL. It stops being faithful in three cases, and
 * each of them is a COLLISION, not a cosmetic problem:
 *
 *   1. a query string — `…/rss/category/business/?outputType=xml` and `…/rss/category/business/`
 *      are different feeds that slugify identically;
 *   2. truncation at the 60-char cap — two long paths sharing a prefix collapse into one slug;
 *   3. a path that loses information when slugified — `/Feed` vs `/feed`, `/a_b` vs `/a-b`.
 *
 * In those cases the slug carries 8 hex characters of an FNV-1a hash of the NORMALISED url, which
 * restores uniqueness while keeping the leading text readable. FNV-1a rather than `node:crypto`
 * deliberately: this module must stay importable from anywhere, including a runtime with no Node
 * builtins (see `src/lib/agent/__tests__/workflow-safe-registry.test.ts`).
 */

/** Hard cap on a stored `source_slug` / `feed_articles.source` value. */
export const SOURCE_SLUG_MAX_CHARS = 60

/** Characters of FNV-1a hash appended when the readable form is not faithful. */
const SLUG_HASH_CHARS = 8

/** Readable budget when a hash is appended: cap − hash − the '-' joining them. */
const SLUG_READABLE_BUDGET = SOURCE_SLUG_MAX_CHARS - SLUG_HASH_CHARS - 1

/**
 * Query parameters that identify a CLICK, not a feed.
 *
 * Two operators pasting the same feed from two different newsletters must land on one slug, so the
 * campaign junk is stripped before the URL becomes an identity. Everything NOT listed here is kept
 * — `?outputType=xml` and `?format=rss` genuinely select a different document, and dropping them
 * would merge two distinct feeds into one.
 */
const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'yclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  '_ga',
  '_gl',
  'ref',
  'ref_src',
  'referrer',
  'source',
  'campaign',
  'spm',
  'vero_conv',
  'vero_id',
  'wickedid',
])

/** `utm_*` is an open-ended family, so it is matched by prefix rather than listed. */
function isTrackingParam(key: string): boolean {
  const k = key.toLowerCase()
  return k.startsWith('utm_') || TRACKING_PARAMS.has(k)
}

/**
 * The canonical string form of a feed URL — the dedupe key for a run and the input to the slug.
 *
 * Returns `null` for anything that is not a parseable http(s) URL. A total function that fell back
 * to the raw input would let `not a url` become a stored feed and a fetch target; refusing is the
 * whole point.
 *
 * Normalisation: lowercase scheme and host, drop a leading `www.`, drop a default port, drop the
 * fragment, drop trailing slashes, strip tracking params, sort the survivors. The path's CASE is
 * preserved — HTTP paths are case-sensitive, and folding `/Feed` into `/feed` would claim two
 * distinct documents are one. (The slug handles that case with a hash instead.)
 */
export function normalizeFeedUrl(feedUrl: string): string | null {
  const raw = typeof feedUrl === 'string' ? feedUrl.trim() : ''
  if (!raw) return null

  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return null
  }

  const protocol = parsed.protocol.toLowerCase()
  if (protocol !== 'http:' && protocol !== 'https:') return null

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
  if (!host) return null

  const isDefaultPort =
    !parsed.port ||
    (protocol === 'http:' && parsed.port === '80') ||
    (protocol === 'https:' && parsed.port === '443')
  const port = isDefaultPort ? '' : `:${parsed.port}`

  // Trailing slashes carry no meaning for a feed endpoint, and a paste from a browser bar routinely
  // adds one. `/` (bare root) collapses to ''.
  const path = parsed.pathname.replace(/\/+$/, '')

  const params = [...parsed.searchParams.entries()]
    .filter(([key]) => !isTrackingParam(key))
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1))
  const query = params.length
    ? `?${params.map(([key, value]) => `${key}=${value}`).join('&')}`
    : ''

  return `${protocol}//${host}${port}${path}${query}`
}

/** Lowercase, collapse every non-alphanumeric run to a single '-', trim the ends. */
function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/**
 * 32-bit FNV-1a as 8 lowercase hex characters.
 *
 * Not a security primitive and never used as one — it disambiguates two feed URLs that slugify the
 * same. Chosen over `node:crypto` so this module carries no Node dependency.
 */
function fnv1a32Hex(input: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    // ×16777619 in 32-bit arithmetic, via shifts so the result stays inside Number's safe range.
    hash = (hash + ((hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24))) >>> 0
  }
  return hash.toString(16).padStart(SLUG_HASH_CHARS, '0')
}

/**
 * True when `readable` is a faithful, reversible rendering of `source`: already lowercase, and every
 * separator is a single character we map one-for-one onto '-'. Anything else (an underscore, an
 * uppercase letter, a doubled slash, a percent-escape) loses information in the slug, so the slug
 * alone can no longer stand as an identity.
 */
function isFaithful(source: string): boolean {
  return source === source.toLowerCase() && /^[a-z0-9]+(?:[./-][a-z0-9]+)*$/.test(source)
}

/**
 * The deterministic `feed_articles.source` value for a feed URL.
 *
 * `https://www.khaleejtimes.com/rss` → `khaleejtimes-com-rss`
 * `https://gulfnews.com/stories.rss/` → `gulfnews-com-stories-rss`
 * `https://www.thenationalnews.com/…/uae/?outputType=xml` → `thenationalnews-com-…-<8 hex>`
 *
 * @throws when the input is not a parseable http(s) URL. Callers that accept operator-typed text
 *   validate first (`normalizeFeedUrl` returns `null`); throwing here keeps a bad URL from becoming
 *   a stored slug through some caller's forgotten branch.
 */
export function sourceSlugForFeedUrl(feedUrl: string): string {
  const normalized = normalizeFeedUrl(feedUrl)
  if (!normalized) {
    throw new Error('sourceSlugForFeedUrl: not a usable http(s) feed URL')
  }

  // The readable half is host+path only. The query never appears in the text — it is exactly the
  // case the hash exists for.
  const withoutScheme = normalized.replace(/^https?:\/\//, '')
  const hasQuery = withoutScheme.includes('?')
  const hostAndPath = hasQuery ? withoutScheme.slice(0, withoutScheme.indexOf('?')) : withoutScheme

  const readable = slugify(hostAndPath)
  if (!hasQuery && isFaithful(hostAndPath) && readable.length <= SOURCE_SLUG_MAX_CHARS) {
    return readable
  }

  const head = readable.slice(0, SLUG_READABLE_BUDGET).replace(/-+$/, '')
  return `${head}-${fnv1a32Hex(normalized)}`
}
