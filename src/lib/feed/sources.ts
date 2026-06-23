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
 */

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
 * Curated baseline UAE/DFSA finance + business feeds. Real, well-known Gulf
 * outlets and regulators. v1.0 is UAE/DFSA-only; new jurisdictions are added as
 * new entries (KTD4-style dimension growth), not code branches.
 */
export const UAE_BASELINE_SOURCES: FeedSource[] = [
  {
    id: 'gulf-news-business',
    name: 'Gulf News — Business',
    url: 'https://gulfnews.com/rss?generatorName=business',
    jurisdiction: 'UAE',
    credibility: 0.7,
  },
  {
    id: 'khaleej-times-business',
    name: 'Khaleej Times — Business',
    url: 'https://www.khaleejtimes.com/rss/business',
    jurisdiction: 'UAE',
    credibility: 0.7,
  },
  {
    id: 'the-national-business',
    name: 'The National — Business',
    url: 'https://www.thenationalnews.com/business/rss/',
    jurisdiction: 'UAE',
    credibility: 0.75,
  },
  {
    id: 'arabian-business',
    name: 'Arabian Business',
    url: 'https://www.arabianbusiness.com/feed',
    jurisdiction: 'UAE',
    credibility: 0.65,
  },
  {
    id: 'zawya',
    name: 'Zawya (LSEG) — Middle East Markets',
    url: 'https://www.zawya.com/en/rss',
    jurisdiction: 'UAE',
    credibility: 0.8,
  },
  {
    id: 'gulf-business',
    name: 'Gulf Business',
    url: 'https://gulfbusiness.com/feed/',
    jurisdiction: 'UAE',
    credibility: 0.65,
  },
  {
    id: 'meed',
    name: 'MEED — Middle East Business',
    url: 'https://www.meed.com/feed',
    jurisdiction: 'UAE',
    credibility: 0.7,
  },
  {
    id: 'wam-business',
    name: 'WAM (Emirates News Agency) — Business',
    url: 'https://www.wam.ae/en/feeds/business',
    jurisdiction: 'UAE',
    credibility: 0.85,
  },
]

/**
 * Sources to ingest for a workspace's jurisdiction. v1.0 returns the curated
 * baseline set for the jurisdiction (fresh-workspace fallback, R13) — per-
 * workspace source overrides are a later axis. Unknown jurisdictions fall back
 * to the UAE baseline so ingest never errors on an unconfigured workspace.
 */
export function getSourcesForWorkspace(_jurisdiction: string): FeedSource[] {
  // v1.0 has only the UAE baseline set, so every jurisdiction (and the unconfigured/fresh case)
  // degrades to it — ingest never errors on an unconfigured workspace (R13). Reintroduce
  // per-jurisdiction branching here when a second baseline exists.
  return UAE_BASELINE_SOURCES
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
