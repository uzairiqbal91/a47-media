/**
 * Feed sources — curated UAE/DFSA finance/business baseline (Phase C / U7).
 *
 * The baseline set is the A47 fallback for a fresh workspace with no configured
 * sources (R13). The feed-ingest cron pulls each source, parses it with the
 * dependency-free `parseFeed` (RSS <item> + Atom <entry>), and upserts into
 * feed_articles by source_url (ON CONFLICT DO NOTHING).
 *
 * `credibility` is a per-source prior (0..1) used as one factor of the U8
 * composite rank; established regulators/exchanges/wires score higher than
 * general business press.
 *
 * ENG-551 — the baseline is no longer the WHOLE source list. A run now fetches
 * the baseline UNION every enabled `workspace_feed_sources` row, planned by
 * {@link planFeedFetches}. The baseline is the shared spine every workspace gets
 * for free; the DB rows are what a client actually reads in the morning.
 */

import { normalizeFeedUrl } from './source-slug'

export interface FeedSource {
  /** Stable identifier stored on feed_articles.source. */
  id: string
  /** Human label. */
  name: string
  /** RSS or Atom feed URL. */
  url: string
  /** Jurisdiction tag stored on the article (v1.0: UAE). */
  jurisdiction: string
  /** Source-credibility prior, 0..1. */
  credibility: number
}

export interface ParsedFeedItem {
  title: string
  link: string
  summary: string
  /** ISO timestamp string, or null when the feed omits a date. */
  publishedAt: string | null
}

/**
 * Curated baseline Gulf finance + business feeds. Real, well-known outlets.
 *
 * EVERY URL HERE MUST BE RE-VERIFIED WHEN IT IS EDITED — a hand-curated list of
 * third-party endpoints rots. The original eight (Gulf News, Khaleej Times, The
 * National, Arabian Business, Zawya, Gulf Business, MEED, WAM) all died between
 * 2026-06-23 and 2026-08-29 and `feed_articles` never held a single row for two
 * months (ENG-305). Only The National and MEED still publish RSS at all, at the
 * corrected URLs below; the other six withdrew their feeds outright. AGBI and
 * Arab News were added 2026-08-29 (Andre's editorial call) to restore volume.
 *
 * Verify a candidate the way ingest does — fetch it and confirm the body really
 * parses as a feed, not that it merely answers 200:
 *   curl -sL -A 'A47-Media-Workbench-FeedIngest/1.0' '<url>' | grep -c '<item'
 * Three of the dead eight answered 200 with an HTML page, which is why the
 * ingest route now rejects a non-feed body instead of skipping it silently.
 *
 * `credibility` is a per-source prior (0..1) used as one factor of the U8
 * composite rank.
 *
 * Jurisdiction note: all four carry the 'UAE' tag because that is the tag the
 * UAE/DFSA feed reads by, not a claim that every story is UAE-domestic. AGBI and
 * Arab News are pan-Gulf/Saudi; the local-nexus heuristic in build.ts demotes a
 * story with no UAE hook rather than force-fitting one (R13).
 */
export const UAE_BASELINE_SOURCES: FeedSource[] = [
  {
    id: 'the-national-business',
    name: 'The National — Business',
    // Verified live 2026-08-29: 20 items. The old /business/rss/ path 404s; this
    // Arc outbound feed is the outlet's current endpoint.
    url: 'https://www.thenationalnews.com/arc/outboundfeeds/rss/category/business/?outputType=xml',
    jurisdiction: 'UAE',
    credibility: 0.75,
  },
  {
    id: 'meed-uae',
    name: 'MEED — UAE',
    // Verified live 2026-08-29: 10 items. The old /feed path answers 200 with
    // HTML. NOTE: MEED items carry NO <pubDate>, so every row lands with
    // published_at NULL — which is why build.ts windows on created_at.
    url: 'https://www.meed.com/countries/gcc/uae/rss/feed',
    jurisdiction: 'UAE',
    credibility: 0.7,
  },
  {
    id: 'agbi',
    name: 'AGBI — Arabian Gulf Business Insight',
    // Verified live 2026-08-29: 10 items.
    url: 'https://www.agbi.com/feed/',
    jurisdiction: 'UAE',
    credibility: 0.7,
  },
  {
    id: 'arab-news-business',
    name: 'Arab News — Business & Economy',
    // Verified live 2026-08-29: 10 items. cat/4 is the Business & Economy
    // section; the site-wide /rss.xml is general news and must not be used here.
    url: 'https://www.arabnews.com/cat/4/rss.xml',
    jurisdiction: 'UAE',
    credibility: 0.65,
  },
]

/**
 * Map a WORKSPACE jurisdiction code (compliance_workspace_config.jurisdiction —
 * e.g. 'AE-CMA', 'AE-DFSA') onto the jurisdiction TAG that feed_articles rows
 * actually carry (the sources above write 'UAE').
 *
 * These are two DIFFERENT vocabularies and nothing reconciled them: production's
 * only regulated workspace is 'AE-CMA', every ingested article is 'UAE', and
 * feed-build compared them with a bare `.eq('jurisdiction', …)`. So even a
 * perfectly working ingest would have produced zero idea cards (ENG-305). The
 * 'AE*' ⇒ UAE reading mirrors jurisdictionLabel() in localize.ts.
 *
 * Pass the ORIGINAL workspace code (not this tag) to the ruleset resolver and the
 * local-angle derivation — those want the regulator, not the feed tag.
 */
export function feedJurisdictionTag(workspaceJurisdiction: string): string {
  const j = (workspaceJurisdiction || '').trim().toUpperCase()
  if (!j) return 'UAE'
  if (j === 'UAE' || j.startsWith('AE')) return 'UAE'
  return j
}

export function getSourcesForWorkspace(_jurisdiction: string): FeedSource[] {
  // v1.0 has only the UAE baseline set, so every jurisdiction (and the unconfigured/fresh case)
  // degrades to it — ingest never errors on an unconfigured workspace (R13). Reintroduce
  // per-jurisdiction branching here when a second baseline exists.
  return UAE_BASELINE_SOURCES
}

// ── ENG-551: the baseline ∪ the clients' own feeds ─────────────────────────

/**
 * Editorial weight of a feed, NOT a credibility score.
 *
 * `tier1` are the papers of record a morning pick may lead with; `tier2` is lifestyle and listings
 * that colour a day but rarely carry it; `global` is the wire for the international slot. The
 * routine reads this when it balances a day's picks — it is the reason a What's On listing does not
 * become the 08:30 lead just because it happened to be the newest item.
 */
export const FEED_TIERS = ['tier1', 'tier2', 'global'] as const
export type FeedTier = (typeof FEED_TIERS)[number]

/** Type guard for an operator-supplied tier value. */
export function isFeedTier(value: unknown): value is FeedTier {
  return typeof value === 'string' && (FEED_TIERS as readonly string[]).includes(value)
}

/**
 * Sort weight of a tier: papers of record, then lifestyle, then the wires.
 *
 * `FEED_TIERS` is already declared in that order, so the index IS the rank and the two can never
 * drift apart. An unrecognised tier sorts last rather than first — a value we do not understand
 * must not be able to lead a list.
 *
 * Ordering feeds by the tier STRING instead would put `global` before `tier1` alphabetically, which
 * is precisely backwards: the wires would head a client's feed list and the UAE papers of record
 * would sit under them.
 */
export function feedTierRank(tier: string): number {
  const index = (FEED_TIERS as readonly string[]).indexOf(tier)
  return index === -1 ? FEED_TIERS.length : index
}

/**
 * The jurisdiction TAG written onto every article a feed produces (`feed_articles.jurisdiction`).
 *
 * ⚠ THIS IS A POOL BOUNDARY, NOT A LABEL. `buildFeedCardsForWorkspace` selects candidates with a
 * bare `.eq('jurisdiction', feedJurisdictionTag(workspaceJurisdiction))`, and every UAE workspace —
 * including the regulated ones — resolves to `'UAE'`. So tagging a global wire `'UAE'` does not
 * merely mis-describe it: it drops BBC World and Al Jazeera into the UAE idea-card pool of every
 * workspace on the platform, where a story with no UAE nexus and no relationship to the client's
 * regulator becomes a candidate that the compliance pre-screen was never designed to catch.
 *
 * `'GLOBAL'` matches no workspace's tag, which is the point: a global feed's articles are reachable
 * only through the routine's own reader, which selects by `source_slug` and never by jurisdiction.
 */
export const FEED_JURISDICTION_UAE = 'UAE'
export const FEED_JURISDICTION_GLOBAL = 'GLOBAL'

/**
 * ENG-642 — the pool tag for a feed a brand adds by hand, from the brand's region (U2).
 *
 * Two values on purpose. The only idea-card pool on the platform is a UAE one (`feed-build` runs
 * for regulated workspaces, and every regulated workspace is UAE), so a UAE brand's paper goes
 * into it and everyone else's stays out — `'GLOBAL'` matches no pool. A per-country vocabulary
 * ('UK', 'US', …) would have zero readers today and, because the tag is written per SOURCE from
 * the first row in tick order, two brands' rows disagreeing about one feed would flip its
 * articles' tag from tick to tick. THR's Hollywood trades were stored `'UAE'` by the server default
 * (the compliance code, unset → UAE) and sat in Daman Markets' pool; this is the answer that keeps
 * them out. The routine reads by `source_slug` and never sees the tag.
 */
export function feedPoolTagForRegion(region: string | null | undefined): string {
  return region === 'UAE' ? FEED_JURISDICTION_UAE : FEED_JURISDICTION_GLOBAL
}

/**
 * Canonicalise an operator-supplied jurisdiction tag: trimmed, uppercased, or the UAE default when
 * absent. Deliberately NOT restricted to a closed set — `feedJurisdictionTag` already passes
 * unknown regulator codes through, and a second, stricter vocabulary here would reject a tag the
 * rest of the pipeline accepts.
 */
export function normalizeFeedJurisdiction(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim().toUpperCase() : ''
  return raw || FEED_JURISDICTION_UAE
}

/**
 * Does this body actually parse as a feed?
 *
 * THE LOAD-BEARING CHECK. `res.ok` is not evidence of a feed: three of the eight original sources
 * answered HTTP 200 with a full HTML page for two months, and because the ingest route only checked
 * `res.ok` it counted them as `fetched`, found zero items, and `continue`d WITHOUT recording an
 * error — so a total ingest failure logged as `fetched=3 parsed=0 inserted=0 errors=5`, which reads
 * as a partial success. Nobody noticed until `feed_articles` was found empty after two months
 * (ENG-305).
 *
 * Keyed on the BODY, not the content-type header: a handful of real feeds are served as text/html,
 * and a mislabelled-but-valid feed should still ingest. We look for a feed root element, which an
 * article page will never contain.
 *
 * Lifted out of the cron route by ENG-551 so the "add a feed" probe applies the SAME gate the cron
 * does. Two copies of this predicate would let a client save a URL that ingest silently refuses
 * every night — which is ENG-305 again, one layer up.
 */
export function looksLikeFeed(body: string): boolean {
  // <rss …>, <feed …> (Atom), or <rdf:RDF …> (RSS 1.0) — anywhere in the prolog.
  return /<(rss|feed|rdf:RDF)[\s>]/i.test(body)
}

/** Ceiling on a feed body read into memory, shared by the ingest cron and the add-a-feed probe. */
export const MAX_FEED_BODY_BYTES = 2 * 1024 * 1024

/**
 * Read at most `maxBytes` of a response body as text.
 *
 * A feed URL can be client-typed, so an unbounded `res.text()` lets a pasted link to a multi-gigabyte
 * file exhaust the function's memory. A prefix is enough for both questions we ask of the body —
 * `looksLikeFeed` reads the prolog, and one parsed item proves the feed is alive.
 *
 * Uses only web globals (no `Buffer`) so this module stays free of Node imports.
 */
export async function readFeedBody(
  res: Response,
  maxBytes: number = MAX_FEED_BODY_BYTES,
): Promise<string> {
  const reader = res.body?.getReader?.()
  if (!reader) {
    // No streaming body — a stubbed Response in a test, or a runtime without one.
    const text = await res.text().catch(() => '')
    return text.slice(0, maxBytes)
  }

  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      chunks.push(value)
      total += value.length
      if (total >= maxBytes) {
        await reader.cancel().catch(() => {})
        break
      }
    }
  } catch {
    // A body that dies mid-stream still tells us what it looked like up to that point.
  }

  const merged = new Uint8Array(Math.min(total, maxBytes))
  let offset = 0
  for (const chunk of chunks) {
    if (offset >= merged.length) break
    const slice = chunk.subarray(0, merged.length - offset)
    merged.set(slice, offset)
    offset += slice.length
  }
  return new TextDecoder().decode(merged)
}

/**
 * The columns of a `workspace_feed_sources` row that the ingest planner needs. Deliberately a
 * narrow structural type rather than the generated Row: the planner is pure and testable with a
 * literal, and it must not acquire a dependency on the whole database type surface.
 */
export interface WorkspaceFeedSourceForIngest {
  id: string
  feed_url: string
  source_slug: string
  jurisdiction: string | null
  credibility: number | null
  last_fetched_at: string | null
}

/** One distinct feed to fetch this tick, and every DB row that must be stamped with the outcome. */
export interface PlannedFeedFetch {
  /** What to fetch, and the `source` / `jurisdiction` / `credibility` its articles are stored with. */
  source: FeedSource
  /** `workspace_feed_sources.id`s sharing this normalised URL — empty for a baseline-only feed. */
  workspaceFeedIds: string[]
  /** True when this feed came from the static baseline list. */
  fromBaseline: boolean
}

/**
 * Turn the static baseline plus every enabled client feed into the bounded list of DISTINCT feeds to
 * fetch this tick.
 *
 * ── Dedupe by normalised URL, and why the baseline wins the identity ──
 *
 * Ten clients adding Khaleej Times must cost ONE fetch, not ten, and must produce ONE
 * `feed_articles.source` value — `feed_articles` is unique on `source_url`, so a second slug for the
 * same feed would insert nothing and leave that workspace reading an empty list forever. When a
 * client's URL collides with a baseline URL the baseline's `id` governs, because articles from that
 * URL are already stored under it; `addWorkspaceFeed` computes the row's `source_slug` through
 * {@link baselineSourceForFeedUrl} for exactly this reason, so the two agree rather than race.
 *
 * Among colliding client rows the FIRST in tick order governs `jurisdiction`/`credibility`. Those
 * are properties of the feed, not of the workspace, so any disagreement between two clients about
 * the same URL is a difference we cannot honour anyway — one row per `source_url` exists.
 *
 * ── The per-tick bound ──
 *
 * `maxFeeds` caps DISTINCT feeds, not rows: the cron runs every 30 minutes with a 300 s ceiling and
 * a 10 s per-fetch timeout, so an unbounded list would be cut off mid-run by the platform — which
 * looks exactly like the feeds at the end of the list being dead. Ordering is oldest
 * `last_fetched_at` first with `NULL` first, so a newly added feed is fetched on the very next tick
 * and the rest rotate fairly. Baseline sources carry no `last_fetched_at` at all (they are static,
 * with no row to stamp), so they sort into the NULL group and are effectively always fetched — with
 * four of them against a cap of twenty that is the intent, not an accident.
 */
export function planFeedFetches(
  baseline: FeedSource[],
  workspaceRows: WorkspaceFeedSourceForIngest[],
  maxFeeds: number,
): PlannedFeedFetch[] {
  const planned = new Map<string, PlannedFeedFetch>()

  // Baseline first so it owns the identity on a collision, and so it lands in the NULL-first group.
  for (const source of baseline) {
    const key = normalizeFeedUrl(source.url)
    if (!key) continue
    if (!planned.has(key)) {
      planned.set(key, { source, workspaceFeedIds: [], fromBaseline: true })
    }
  }

  // NULL (never fetched) first, then oldest first, then `id` so the order is total and a test can
  // state it. `localeCompare` is avoided — ids are ASCII uuids and byte order is enough.
  const ordered = [...workspaceRows].sort((a, b) => {
    const at = a.last_fetched_at
    const bt = b.last_fetched_at
    if (at === null && bt !== null) return -1
    if (at !== null && bt === null) return 1
    if (at !== null && bt !== null && at !== bt) return at < bt ? -1 : 1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })

  for (const row of ordered) {
    const key = normalizeFeedUrl(row.feed_url)
    // A row whose URL no longer parses cannot be fetched. It is skipped rather than guessed at; the
    // row is still visible in the workspace's feed list with whatever status it last carried.
    if (!key) continue

    const existing = planned.get(key)
    if (existing) {
      existing.workspaceFeedIds.push(row.id)
      continue
    }
    planned.set(key, {
      source: {
        id: row.source_slug,
        name: row.source_slug,
        url: row.feed_url,
        jurisdiction: row.jurisdiction ?? 'UAE',
        credibility: typeof row.credibility === 'number' ? row.credibility : 0.8,
      },
      workspaceFeedIds: [row.id],
      fromBaseline: false,
    })
  }

  // Insertion order already is the tick order (baseline, then rows oldest-first), so the cap simply
  // takes the head. A feed dropped by the cap keeps its old `last_fetched_at` and therefore sorts
  // earlier next tick — the bound delays a feed, it never starves one.
  return [...planned.values()].slice(0, Math.max(0, maxFeeds))
}

/**
 * The baseline source whose URL is the same feed as `feedUrl`, or `null`.
 *
 * Used when a client adds a feed we already ingest under a hand-written id: the row must store THAT
 * id as its `source_slug`, or the workspace would filter `feed_articles` by a slug no row carries.
 */
export function baselineSourceForFeedUrl(feedUrl: string): FeedSource | null {
  const key = normalizeFeedUrl(feedUrl)
  if (!key) return null
  return UAE_BASELINE_SOURCES.find((source) => normalizeFeedUrl(source.url) === key) ?? null
}

// ── Dependency-free feed parser ────────────────────────────────────────────
// Handles BOTH RSS (<item>) and Atom (<entry>) via string/regex extraction.
// Deliberately tolerant: real-world feeds are messy, so we never throw on a
// malformed item — we skip it. No external XML dependency (Vercel cold-start +
// the project's "fewer deps" posture).

/** Decode the handful of XML entities that show up in feed text. */
function decodeEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/** Strip tags, decode entities, collapse whitespace. */
function cleanText(input: string | null | undefined): string {
  if (!input) return ''
  return decodeEntities(input)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Extract the inner text of the first <tag>…</tag> within a block. */
function extractTag(block: string, tag: string): string | null {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i')
  const match = re.exec(block)
  return match ? match[1] : null
}

/**
 * Extract an Atom <link …/> href. Atom links are attribute-based; prefer the
 * alternate rel (or no rel) over self/edit.
 */
function extractAtomLink(block: string): string | null {
  const linkRe = /<link\b([^>]*)\/?>/gi
  let fallback: string | null = null
  let match: RegExpExecArray | null
  while ((match = linkRe.exec(block)) !== null) {
    const attrs = match[1]
    const hrefMatch = /href\s*=\s*["']([^"']+)["']/i.exec(attrs)
    if (!hrefMatch) continue
    const href = hrefMatch[1]
    const relMatch = /rel\s*=\s*["']([^"']+)["']/i.exec(attrs)
    const rel = relMatch ? relMatch[1].toLowerCase() : 'alternate'
    if (rel === 'alternate') return href
    if (fallback === null) fallback = href
  }
  return fallback
}

/** Parse a date string to an ISO timestamp, or null if unparseable. */
function parseDate(input: string | null): string | null {
  if (!input) return null
  const trimmed = input.trim()
  if (!trimmed) return null
  const ms = Date.parse(trimmed)
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

/**
 * Parse RSS or Atom XML into a flat list of items. Tolerant: malformed or
 * link-less entries are skipped, never thrown. Items without a usable link are
 * dropped (source_url is the idempotency key and must be present).
 */
export function parseFeed(xml: string): ParsedFeedItem[] {
  if (!xml || typeof xml !== 'string') return []

  const items: ParsedFeedItem[] = []

  // RSS <item> blocks.
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi
  let m: RegExpExecArray | null
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1]
    const link = cleanText(extractTag(block, 'link'))
    if (!link) continue
    const title = cleanText(extractTag(block, 'title'))
    const summary =
      cleanText(extractTag(block, 'description')) ||
      cleanText(extractTag(block, 'content:encoded'))
    const publishedAt =
      parseDate(extractTag(block, 'pubDate')) ||
      parseDate(extractTag(block, 'dc:date'))
    items.push({ title, link, summary, publishedAt })
  }

  // Atom <entry> blocks.
  const entryRe = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi
  while ((m = entryRe.exec(xml)) !== null) {
    const block = m[1]
    const link = extractAtomLink(block)
    if (!link) continue
    const title = cleanText(extractTag(block, 'title'))
    const summary =
      cleanText(extractTag(block, 'summary')) ||
      cleanText(extractTag(block, 'content'))
    const publishedAt =
      parseDate(extractTag(block, 'published')) ||
      parseDate(extractTag(block, 'updated'))
    items.push({ title, link, summary, publishedAt })
  }

  return items
}

/** One feed item's full article body, as the publisher's own feed carries it. */
export interface FeedArticleBody {
  title: string
  link: string
  /** The `content:encoded` (RSS) or `<content>` (Atom) HTML, entities decoded. Paragraph markup kept. */
  html: string
}

/**
 * ENG-1131 — the full article bodies a feed carries, for items that carry one.
 *
 * Separate from {@link parseFeed} on purpose: ingest stores a short summary and never needs the
 * body, while the article reader needs the body with its paragraphs intact (`cleanText` flattens
 * them). An item with only a `description` has no body and is left out — a teaser is not the article.
 */
export function parseFeedArticleBodies(xml: string): FeedArticleBody[] {
  if (!xml || typeof xml !== 'string') return []
  const bodies: FeedArticleBody[] = []
  const blockRe = /<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi
  let m: RegExpExecArray | null
  while ((m = blockRe.exec(xml)) !== null) {
    const [, kind, block] = m
    const link = kind.toLowerCase() === 'item' ? cleanText(extractTag(block, 'link')) : extractAtomLink(block)
    const raw = kind.toLowerCase() === 'item' ? extractTag(block, 'content:encoded') : extractTag(block, 'content')
    if (!link || !raw) continue
    bodies.push({ title: cleanText(extractTag(block, 'title')), link, html: decodeEntities(raw).trim() })
  }
  return bodies
}
