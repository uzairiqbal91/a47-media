/**
 * ENG-559 — find a publication's feed from the page a human would paste.
 *
 * ── Why this exists ──
 *
 * `POST /api/w/[workspaceId]/feeds` has always accepted a custom feed, and the setup interview has
 * always had the box. Both require the ACTUAL feed address. Nobody knows that Khaleej Times' is
 * `https://www.khaleejtimes.com/api/v1/collections/uae.rss` — a client pastes `khaleejtimes.com`,
 * gets "that address is a web page, not a feed", and stops. The instruction the old message gave
 * ("look for an RSS or feed link on the site") is a research task handed to the person least
 * equipped to do it, about a `<link>` tag that is invisible in a browser.
 *
 * So when the pasted URL is a page rather than a feed, we read its own advertisement of where its
 * feed lives, and probe that instead.
 *
 * ── PURE, and it parses only what it must ──
 *
 * A regex over HTML is the wrong tool for almost everything, and right here: the target is a
 * self-closing `<link>` in `<head>` whose attributes we need three of, the input is a 2 MB prefix
 * of an untrusted document, and pulling a DOM parser into a Node route to read one tag would cost
 * more than it explains. Nothing here is rendered — a discovered href is a URL to FETCH, and it is
 * fetched through the same `safeFetch` and the same feed gate as a pasted one.
 *
 * ── One hop, never a chain ──
 *
 * The caller follows a discovered URL exactly once. A page whose advertised feed is another page
 * ends the attempt, rather than walking a site.
 */

/** `rel="alternate"` types that mean "this is my feed". */
const FEED_TYPES = [
  'application/rss+xml',
  'application/atom+xml',
  'application/rdf+xml',
  'application/feed+json',
  'text/xml',
  'application/xml',
]

/**
 * Read one attribute out of a single tag's source. Quoted or bare, any order, any case.
 *
 * ⚠ THE LEFT BOUNDARY IS LOad-BEARING. Without it `href` also matches `data-href` and
 * `xlink:href`, and `exec` returns the FIRST occurrence in the tag — so
 * `<link data-href="https://attacker.example/x" rel="alternate" type="application/rss+xml"
 * href="/real-feed">` yields the attacker's URL and the real `href` is never read. A CMS emitting a
 * `data-href` mirror does it by accident; a page that wants to steer our probe does it on purpose.
 *
 * `(?:^|[\s"'/])` requires the name to start an attribute rather than end one. The discovered URL
 * still goes through `safeFetch` with its private-address check, so this is not the only thing
 * standing between a hostile page and an outbound request — it is the thing standing between a
 * hostile page and CHOOSING that request's target.
 */
function attr(tag: string, name: string): string | null {
  const boundary = `(?:^|[\\s"'/])${name}`
  const quoted = new RegExp(`${boundary}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, 'i').exec(tag)
  if (quoted) return quoted[2].trim()
  const bare = new RegExp(`${boundary}\\s*=\\s*([^\\s"'>]+)`, 'i').exec(tag)
  return bare ? bare[1].trim() : null
}

/**
 * Decode the entities an href can carry. `&amp;` is the one that matters and it is common —
 * `?outputType=xml&amp;section=uae` fetched literally is a different URL.
 */
/**
 * Decode the entities an href can carry — in ONE pass.
 *
 * Sequential `.replace` calls decode their own output: `&amp;#38;` (a literal `&#38;` the page
 * meant to show) became `&#38;` after the first pass and then `&` after the second, producing a
 * different URL than the page advertised. Hex references (`&#x26;`, which some CMSes emit) were not
 * handled at all and were fetched literally.
 *
 * One regex, one callback, no re-entry.
 */
const NAMED_ENTITIES: Readonly<Record<string, string>> = Object.freeze({
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
})

function decodeEntities(value: string): string {
  return value.replace(/&(?:#(x[0-9a-f]+|[0-9]+)|([a-z]+));/gi, (whole, numeric, named) => {
    if (numeric) {
      const code = numeric[0].toLowerCase() === 'x'
        ? Number.parseInt(numeric.slice(1), 16)
        : Number.parseInt(numeric, 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole
    }
    return NAMED_ENTITIES[String(named).toLowerCase()] ?? whole
  })
}

export interface DiscoveredFeed {
  /** Absolute, resolved against the page it was found on. */
  url: string
  /** The `title` attribute, if the page gave one. Never trusted as the feed's name. */
  title: string | null
}

/**
 * Every feed the page advertises, in document order.
 *
 * Order is the page's, deliberately: a publication lists its main feed first far more often than
 * not, and inventing a ranking would mean guessing which of "Comments Feed" and "Posts Feed" a
 * client meant. The caller takes the first that actually probes as a feed.
 *
 * WordPress advertises a comments feed alongside the posts feed on every page, so that one case is
 * worth demoting rather than guessing at in general — a comments feed is never what anyone wants.
 */
export function discoverFeedUrls(html: string, pageUrl: string): DiscoveredFeed[] {
  const found: DiscoveredFeed[] = []
  const seen = new Set<string>()

  // `<link ...>` only — not `<a href>`. A link a page renders is a page; `rel="alternate"` in the
  // head is the machine-readable claim, and it is the one the browsers and readers use.
  // Comments and scripts stripped FIRST. A migrated WordPress theme commonly carries a commented-out
  // legacy `<link rel="alternate">` above its live one, and `discoverFeedUrl` takes the first
  // match — so the dead feed won. `<script>` can carry the same markup as a string.
  const scannable = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')

  for (const match of scannable.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0]

    const rel = attr(tag, 'rel')?.toLowerCase()
    if (!rel || !rel.split(/\s+/).includes('alternate')) continue

    const type = attr(tag, 'type')?.toLowerCase()
    if (!type || !FEED_TYPES.includes(type)) continue

    const href = attr(tag, 'href')
    if (!href) continue

    let absolute: string
    try {
      absolute = new URL(decodeEntities(href), pageUrl).toString()
    } catch {
      // A malformed href is skipped rather than guessed at. Discovery is a convenience; a wrong URL
      // that happens to resolve is worse than no discovery.
      continue
    }

    if (!/^https?:$/i.test(new URL(absolute).protocol)) continue
    if (seen.has(absolute)) continue
    seen.add(absolute)

    found.push({ url: absolute, title: attr(tag, 'title') })
  }

  // Stable partition, so a page that advertises only a comments feed still offers it.
  const isComments = (entry: DiscoveredFeed) =>
    /comments?[-_/]?feed|\/comments\/feed/i.test(entry.url) ||
    /comments/i.test(entry.title ?? '')

  return [...found.filter((e) => !isComments(e)), ...found.filter(isComments)]
}

/** The first feed a page advertises, or null. */
export function discoverFeedUrl(html: string, pageUrl: string): string | null {
  return discoverFeedUrls(html, pageUrl)[0]?.url ?? null
}
