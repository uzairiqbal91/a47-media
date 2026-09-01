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
