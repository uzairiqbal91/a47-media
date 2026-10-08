/**
 * ENG-640 (U1) — the known-publisher catalogue: paste a publication's homepage and it just works.
 *
 * ── Why this exists ──
 *
 * `feed-discovery.ts` reads only a page's own `<link rel="alternate">` tags. It knows no publishers
 * and tries no paths, so on 2026-09-14 Andre pasted `wsj.com` and read "the site answered 401", and
 * pasted `finance.yahoo.com` and read "that is the web page, not the feed". Both have public feeds;
 * both homepages hide them (a bot wall; no link tag). A client cannot be asked to know that Yahoo
 * Finance's lives at `/news/rssindex`. This table knows.
 *
 * ── Every entry is VERIFIED, and says how ──
 *
 * The module's rule, from `routine-feed-suggestions.ts` and ENG-305 (three of the original eight
 * feeds died silently for two months): every URL here was fetched with the ingest User-Agent
 * (`A47-Media-Workbench-FeedIngest/1.0`), put through `looksLikeFeed` and `parseFeed`, and its item
 * count and newest item's age recorded in `verified`. And the rule added on 2026-09-14 from the
 * live run: **a feed that parses is not a feed that works.** WSJ Markets answered HTTP 200 with
 * 20 items whose newest was dated January 2025 — Dow Jones froze its public feeds — and
 * contributed nothing to a morning. So an entry needs its newest item within
 * {@link CATALOGUE_MAX_NEWEST_AGE_DAYS} of the verification date, or it is listed under
 * `unavailable` with the reason, never as a feed.
 *
 * Feeds whose items carry no parseable date (Wamda writes "EEST"; Mint's `<pubDate>` is empty;
 * Sky Sports and Nikkei publish none) cannot meet the rule and are left out — the ingest still
 * reads them fine through `created_at`, they just cannot be RECOMMENDED sight unseen.
 *
 * ── One feed per publication ──
 *
 * `feeds[0]` is the default: what a pasted homepage resolves to. Section feeds repeat stories under
 * different slugs and fill a three-pick cap with one story, so a section is only offered when the
 * beat asks for it (U3, ENG-610) — the `topics` tags are for that.
 *
 * ── Every URL is the FINAL address ──
 *
 * `addWorkspaceFeed` stores the address a feed answers from AFTER redirects and derives the row's
 * `source_slug` from it; the setup screen matches a suggestion to a row by that slug. So a URL
 * written here as `feeds.bloomberg.com/…` — which answers 301 to `www.bloomberg.com/feeds/…` —
 * was stored under a slug the suggestion never matched, and Fintech Futures' step 2 showed
 * "Bloomberg (Markets)" unticked beside a ticked "Bloomberg" it had added from that very entry
 * (found on production 2026-09-14). Seven entries redirected; every URL here is now where the
 * chain ends. Check with `curl -sIL -A 'A47-Media-Workbench-FeedIngest/1.0' <url>` before adding one.
 *
 * Re-probe before touching an entry: a publisher that withdrew a feed can restore one, and one
 * that had one can wall it (AGBI answered HTTP 405 from 2026-09-11; see `unavailable`).
 */

export const CATALOGUE_MAX_NEWEST_AGE_DAYS = 7

export type PublisherTopic =
  | 'fintech' | 'banking' | 'markets' | 'business' | 'economics' | 'startups' | 'crypto' | 'tech'
  | 'world' | 'politics' | 'uk' | 'us' | 'australia' | 'uae' | 'gcc' | 'mena' | 'asia' | 'india'
  | 'pakistan' | 'malaysia' | 'singapore' | 'hong-kong'
  | 'sport' | 'football' | 'cricket'
  | 'entertainment' | 'film' | 'tv'
  | 'lifestyle' | 'property' | 'listings'

export type PublisherRegion = 'global' | 'UK' | 'US' | 'UAE' | 'GCC' | 'AU' | 'SG' | 'MY' | 'IN' | 'PK' | 'HK'

export interface KnownFeed {
  url: string
  /** "Markets", "Premier League", "Business" — shown after the publisher's name. Null for the main feed. */
  section: string | null
  topics: PublisherTopic[]
  regions: PublisherRegion[]
  /** How and when this URL was checked with the ingest User-Agent. */
  verified: { on: string; items: number; newestAgeDays: number }
}

export interface KnownPublisher {
  /** Hostnames, without `www.`, that a client might paste. The first is canonical. */
  hosts: string[]
  name: string
  homepage: string
  /** Live feeds, default first. Empty when `unavailable` says why. */
  feeds: KnownFeed[]
  /** The plain sentence a client reads when this publisher cannot be read. */
  unavailable?: string
  /**
   * ENG-999 — its ARTICLE pages cannot be read by our source reader, even when its feed can.
   *
   * A feed and an article are different doors. The FT's RSS answers our ingest every half hour,
   * so its headlines reach the morning pack; its articles answer the reader with HTTP 403 and the
   * subscribe page. A scheduled piece pins EXACTLY the planned source URLs, and a pinned read that
   * fails is terminal (`pinned_read_failed`), so a morning that picked an FT story planned a piece
   * that could only die at 11:00 (andre-trungphan, 2026-10-01). The morning pack leaves these
   * stories out instead; the same story from a publication we CAN read stays pickable.
   *
   * `paywall`: the article is behind a subscription. `blocked`: the site refuses automated
   * readers. Both are verified the same way, and BOTH readers must fail: the direct reader, and
   * the ENG-998 second reader (Apify) a 401/403/429 falls through to. A publisher the second
   * reader opens (Bloomberg, NDTV, Dawn, Malay Mail, ESPNcricinfo, SCMP on 2026-10-02) is NOT
   * listed — its pieces are made through that reader. A second reader that comes back with a
   * subscribe page, scrambled text or a cookie wall counts as a failure: the writer cannot write
   * from it.
   *
   * The chat's pasted-link reader refuses a listed publisher's article without paying for the
   * second read (ENG-998 fix-up), so `readOperatorUrl` cannot re-probe one. Re-probe before removing
   * it: `readPageThroughProxy(<a current article>)`, then `pageFromProxiedHtml` + `barrierPageKind`.
   */
  articlesUnreadable?: { why: 'paywall' | 'blocked'; checked: string }
}

const ON = '2026-09-14'
/** The Malaysian entries' verification date. */
const ON_MY = '2026-10-06'
/** ENG-999 — the day the article-page probe in {@link KnownPublisher.articlesUnreadable} ran. */
const ARTICLES_CHECKED = '2026-10-02'

export const KNOWN_PUBLISHERS: readonly KnownPublisher[] = [
  // ── Finance and fintech ──────────────────────────────────────────────────────────────────────
  {
    hosts: ['wsj.com', 'feeds.a.dj.com'],
    name: 'The Wall Street Journal',
    homepage: 'https://www.wsj.com',
    // HTTP 401 to both readers.
    articlesUnreadable: { why: 'paywall', checked: ARTICLES_CHECKED },
    feeds: [],
    unavailable:
      "The Wall Street Journal's public feeds stopped updating in January 2025 (Dow Jones froze them), "
      + 'so there is nothing current to read. MarketWatch, its sister title, still publishes a live feed — try that.',
  },
  {
    hosts: ['marketwatch.com', 'feeds.content.dowjones.io'],
    name: 'MarketWatch',
    homepage: 'https://www.marketwatch.com',
    // HTTP 401 to both readers.
    articlesUnreadable: { why: 'paywall', checked: ARTICLES_CHECKED },
    feeds: [
      { url: 'https://feeds.content.dowjones.io/public/rss/mw_topstories', section: 'Top stories', topics: ['markets', 'business', 'us'], regions: ['US', 'global'], verified: { on: ON, items: 10, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['finance.yahoo.com', 'yahoo.com'],
    name: 'Yahoo Finance',
    homepage: 'https://finance.yahoo.com',
    feeds: [
      { url: 'https://finance.yahoo.com/news/rssindex', section: null, topics: ['markets', 'business', 'us'], regions: ['US', 'global'], verified: { on: ON, items: 50, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['ft.com'],
    name: 'Financial Times',
    homepage: 'https://www.ft.com',
    // HTTP 403; the second reader gets only the subscribe page.
    articlesUnreadable: { why: 'paywall', checked: ARTICLES_CHECKED },
    feeds: [
      { url: 'https://www.ft.com/rss/home/international', section: null, topics: ['business', 'markets', 'economics', 'world', 'uk'], regions: ['UK', 'global'], verified: { on: ON, items: 11, newestAgeDays: 0 } },
      { url: 'https://www.ft.com/companies?format=rss', section: 'Companies', topics: ['business'], regions: ['UK', 'global'], verified: { on: ON, items: 25, newestAgeDays: 0 } },
      { url: 'https://www.ft.com/markets?format=rss', section: 'Markets', topics: ['markets'], regions: ['UK', 'global'], verified: { on: ON, items: 25, newestAgeDays: 0 } },
      { url: 'https://www.ft.com/technology?format=rss', section: 'Technology', topics: ['tech'], regions: ['UK', 'global'], verified: { on: ON, items: 25, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['bloomberg.com', 'feeds.bloomberg.com'],
    name: 'Bloomberg',
    homepage: 'https://www.bloomberg.com',
    feeds: [
      { url: 'https://www.bloomberg.com/feeds/markets/news.rss', section: 'Markets', topics: ['markets', 'business', 'economics'], regions: ['global', 'US'], verified: { on: ON, items: 20, newestAgeDays: 0 } },
      { url: 'https://www.bloomberg.com/feeds/technology/news.rss', section: 'Technology', topics: ['tech'], regions: ['global', 'US'], verified: { on: ON, items: 20, newestAgeDays: 0 } },
      { url: 'https://www.bloomberg.com/feeds/politics/news.rss', section: 'Politics', topics: ['politics'], regions: ['global', 'US'], verified: { on: ON, items: 20, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['finextra.com'],
    name: 'Finextra',
    homepage: 'https://www.finextra.com',
    // HTTP 403 to both readers.
    articlesUnreadable: { why: 'blocked', checked: ARTICLES_CHECKED },
    feeds: [
      { url: 'https://www.finextra.com/rss/headlines.aspx', section: null, topics: ['fintech', 'banking'], regions: ['UK', 'global'], verified: { on: ON, items: 54, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['americanbanker.com'],
    name: 'American Banker',
    homepage: 'https://www.americanbanker.com',
    feeds: [
      { url: 'https://www.americanbanker.com/feed.rss', section: null, topics: ['banking', 'fintech', 'us'], regions: ['US'], verified: { on: ON, items: 10, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['thebanker.com'],
    name: 'The Banker',
    homepage: 'https://www.thebanker.com',
    feeds: [],
    unavailable: 'The Banker blocks automated readers (HTTP 403 on its feed), so we cannot read it. Finextra or American Banker cover similar ground.',
  },
  {
    hosts: ['thefintechtimes.com'],
    name: 'The Fintech Times',
    homepage: 'https://thefintechtimes.com',
    feeds: [
      { url: 'https://thefintechtimes.com/feed/', section: null, topics: ['fintech'], regions: ['UK', 'global'], verified: { on: ON, items: 10, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['fintechfutures.com'],
    name: 'FinTech Futures',
    homepage: 'https://www.fintechfutures.com',
    feeds: [],
    unavailable: 'fintechfutures.com blocks automated readers (HTTP 403 on the site and its feed), so we cannot read it. Finextra or The Fintech Times cover similar ground.',
  },
  {
    hosts: ['pymnts.com'],
    name: 'PYMNTS',
    homepage: 'https://www.pymnts.com',
    feeds: [
      { url: 'https://www.pymnts.com/feed/', section: null, topics: ['fintech', 'banking'], regions: ['US', 'global'], verified: { on: ON, items: 10, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['sifted.eu'],
    name: 'Sifted',
    homepage: 'https://sifted.eu',
    // HTTP 403; the second reader gets scrambled paywall text.
    articlesUnreadable: { why: 'paywall', checked: ARTICLES_CHECKED },
    feeds: [
      { url: 'https://sifted.eu/feed', section: null, topics: ['startups', 'fintech', 'tech'], regions: ['UK', 'global'], verified: { on: ON, items: 24, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['coindesk.com'],
    name: 'CoinDesk',
    homepage: 'https://www.coindesk.com',
    feeds: [
      { url: 'https://www.coindesk.com/arc/outboundfeeds/rss', section: null, topics: ['crypto', 'markets'], regions: ['global', 'US'], verified: { on: ON, items: 25, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['cnbc.com'],
    name: 'CNBC',
    homepage: 'https://www.cnbc.com',
    feeds: [
      { url: 'https://www.cnbc.com/id/100003114/device/rss/rss.html', section: 'Top news', topics: ['business', 'markets', 'us', 'world'], regions: ['US', 'global'], verified: { on: ON, items: 30, newestAgeDays: 0 } },
      { url: 'https://www.cnbc.com/id/10000664/device/rss/rss.html', section: 'Finance', topics: ['markets', 'banking'], regions: ['US', 'global'], verified: { on: ON, items: 30, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['economist.com'],
    name: 'The Economist',
    homepage: 'https://www.economist.com',
    // HTTP 403 to both readers.
    articlesUnreadable: { why: 'paywall', checked: ARTICLES_CHECKED },
    feeds: [
      { url: 'https://www.economist.com/finance-and-economics/rss.xml', section: 'Finance & economics', topics: ['economics', 'markets', 'business'], regions: ['global', 'UK'], verified: { on: ON, items: 300, newestAgeDays: 2 } },
      { url: 'https://www.economist.com/the-world-this-week/rss.xml', section: 'The world this week', topics: ['world', 'politics'], regions: ['global', 'UK'], verified: { on: ON, items: 300, newestAgeDays: 4 } },
    ],
  },
  {
    hosts: ['cityam.com'],
    name: 'City A.M.',
    homepage: 'https://www.cityam.com',
    feeds: [
      { url: 'https://www.cityam.com/feed/', section: null, topics: ['business', 'markets', 'uk'], regions: ['UK'], verified: { on: ON, items: 30, newestAgeDays: 0 } },
    ],
  },

  // ── Tech ─────────────────────────────────────────────────────────────────────────────────────
  {
    hosts: ['techcrunch.com'],
    name: 'TechCrunch',
    homepage: 'https://techcrunch.com',
    feeds: [
      { url: 'https://techcrunch.com/feed/', section: null, topics: ['tech', 'startups'], regions: ['US', 'global'], verified: { on: ON, items: 20, newestAgeDays: 1 } },
      { url: 'https://techcrunch.com/category/fintech/feed/', section: 'Fintech', topics: ['fintech', 'startups'], regions: ['US', 'global'], verified: { on: ON, items: 18, newestAgeDays: 2 } },
    ],
  },
  {
    hosts: ['theverge.com'],
    name: 'The Verge',
    homepage: 'https://www.theverge.com',
    feeds: [
      { url: 'https://www.theverge.com/rss/index.xml', section: null, topics: ['tech'], regions: ['US', 'global'], verified: { on: ON, items: 10, newestAgeDays: 1 } },
    ],
  },
  {
    hosts: ['arstechnica.com', 'feeds.arstechnica.com'],
    name: 'Ars Technica',
    homepage: 'https://arstechnica.com',
    // HTTP 405, which the second reader is not tried for.
    articlesUnreadable: { why: 'blocked', checked: ARTICLES_CHECKED },
    feeds: [
      { url: 'https://feeds.arstechnica.com/arstechnica/index', section: null, topics: ['tech'], regions: ['US', 'global'], verified: { on: ON, items: 20, newestAgeDays: 1 } },
    ],
  },
  {
    hosts: ['wired.com'],
    name: 'Wired',
    homepage: 'https://www.wired.com',
    feeds: [
      { url: 'https://www.wired.com/feed/rss', section: null, topics: ['tech'], regions: ['US', 'global'], verified: { on: ON, items: 50, newestAgeDays: 0 } },
    ],
  },

  // ── UK and world news ────────────────────────────────────────────────────────────────────────
  {
    hosts: ['theguardian.com', 'guardian.co.uk'],
    name: 'The Guardian',
    homepage: 'https://www.theguardian.com',
    feeds: [
      { url: 'https://www.theguardian.com/world/rss', section: 'World', topics: ['world'], regions: ['UK', 'global'], verified: { on: ON, items: 45, newestAgeDays: 0 } },
      { url: 'https://www.theguardian.com/uk-news/rss', section: 'UK news', topics: ['uk'], regions: ['UK'], verified: { on: ON, items: 45, newestAgeDays: 0 } },
      { url: 'https://www.theguardian.com/uk/business/rss', section: 'Business', topics: ['business', 'economics', 'markets'], regions: ['UK', 'global'], verified: { on: ON, items: 38, newestAgeDays: 0 } },
      { url: 'https://www.theguardian.com/uk/technology/rss', section: 'Technology', topics: ['tech'], regions: ['UK', 'global'], verified: { on: ON, items: 27, newestAgeDays: 0 } },
      { url: 'https://www.theguardian.com/uk/sport/rss', section: 'Sport', topics: ['sport'], regions: ['UK', 'global'], verified: { on: ON, items: 49, newestAgeDays: 0 } },
      { url: 'https://www.theguardian.com/football/premierleague/rss', section: 'Premier League', topics: ['football', 'sport'], regions: ['UK', 'global'], verified: { on: ON, items: 20, newestAgeDays: 1 } },
      { url: 'https://www.theguardian.com/us-news/rss', section: 'US news', topics: ['us'], regions: ['US'], verified: { on: ON, items: 33, newestAgeDays: 0 } },
      { url: 'https://www.theguardian.com/australia-news/rss', section: 'Australia news', topics: ['australia'], regions: ['AU'], verified: { on: ON, items: 20, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['bbc.co.uk', 'bbc.com', 'feeds.bbci.co.uk'],
    name: 'BBC News',
    homepage: 'https://www.bbc.co.uk/news',
    feeds: [
      { url: 'https://feeds.bbci.co.uk/news/world/rss.xml', section: 'World', topics: ['world'], regions: ['global', 'UK'], verified: { on: ON, items: 24, newestAgeDays: 0 } },
      { url: 'https://feeds.bbci.co.uk/news/uk/rss.xml', section: 'UK', topics: ['uk'], regions: ['UK'], verified: { on: ON, items: 26, newestAgeDays: 0 } },
      { url: 'https://feeds.bbci.co.uk/news/business/rss.xml', section: 'Business', topics: ['business', 'economics', 'markets'], regions: ['UK', 'global'], verified: { on: ON, items: 57, newestAgeDays: 0 } },
      { url: 'https://feeds.bbci.co.uk/news/technology/rss.xml', section: 'Technology', topics: ['tech'], regions: ['UK', 'global'], verified: { on: ON, items: 21, newestAgeDays: 1 } },
      { url: 'https://feeds.bbci.co.uk/sport/football/rss.xml', section: 'Football', topics: ['football', 'sport'], regions: ['UK', 'global'], verified: { on: ON, items: 69, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['telegraph.co.uk'],
    name: 'The Telegraph',
    homepage: 'https://www.telegraph.co.uk',
    // HTTP 402 (payment required).
    articlesUnreadable: { why: 'paywall', checked: ARTICLES_CHECKED },
    feeds: [
      { url: 'https://www.telegraph.co.uk/rss.xml', section: null, topics: ['uk', 'world', 'politics'], regions: ['UK'], verified: { on: ON, items: 120, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['independent.co.uk'],
    name: 'The Independent',
    homepage: 'https://www.independent.co.uk',
    feeds: [
      { url: 'https://www.independent.co.uk/rss', section: null, topics: ['uk', 'world'], regions: ['UK'], verified: { on: ON, items: 100, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['news.sky.com', 'sky.com', 'feeds.skynews.com'],
    name: 'Sky News',
    homepage: 'https://news.sky.com',
    // HTTP 403; the second reader gets only a cookie wall.
    articlesUnreadable: { why: 'blocked', checked: ARTICLES_CHECKED },
    feeds: [
      { url: 'https://feeds.skynews.com/feeds/rss/world.xml', section: 'World', topics: ['world'], regions: ['UK', 'global'], verified: { on: ON, items: 10, newestAgeDays: 0 } },
      { url: 'https://feeds.skynews.com/feeds/rss/business.xml', section: 'Business', topics: ['business'], regions: ['UK'], verified: { on: ON, items: 10, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['aljazeera.com'],
    name: 'Al Jazeera English',
    homepage: 'https://www.aljazeera.com',
    feeds: [
      { url: 'https://www.aljazeera.com/xml/rss/all.xml', section: null, topics: ['world', 'mena', 'politics'], regions: ['global', 'GCC'], verified: { on: ON, items: 25, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['reuters.com'],
    name: 'Reuters',
    homepage: 'https://www.reuters.com',
    feeds: [],
    unavailable: 'Reuters no longer publishes public feeds (its feed addresses answer HTTP 401; syndication is a paid licence). Al Jazeera English or BBC World cover the global slot.',
  },
  {
    hosts: ['apnews.com'],
    name: 'Associated Press',
    homepage: 'https://apnews.com',
    feeds: [],
    unavailable: 'AP News blocks automated readers (HTTP 403) and publishes no public feed. Al Jazeera English or BBC World cover the global slot.',
  },

  // ── US news ──────────────────────────────────────────────────────────────────────────────────
  {
    hosts: ['nytimes.com', 'rss.nytimes.com'],
    name: 'The New York Times',
    homepage: 'https://www.nytimes.com',
    // HTTP 403 to both readers.
    articlesUnreadable: { why: 'paywall', checked: ARTICLES_CHECKED },
    feeds: [
      { url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml', section: 'World', topics: ['world'], regions: ['US', 'global'], verified: { on: ON, items: 55, newestAgeDays: 0 } },
      { url: 'https://rss.nytimes.com/services/xml/rss/nyt/Business.xml', section: 'Business', topics: ['business', 'economics'], regions: ['US', 'global'], verified: { on: ON, items: 49, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['washingtonpost.com', 'feeds.washingtonpost.com'],
    name: 'The Washington Post',
    homepage: 'https://www.washingtonpost.com',
    feeds: [
      { url: 'https://feeds.washingtonpost.com/rss/world', section: 'World', topics: ['world', 'politics'], regions: ['US', 'global'], verified: { on: ON, items: 7, newestAgeDays: 1 } },
      { url: 'https://feeds.washingtonpost.com/rss/business', section: 'Business', topics: ['business'], regions: ['US'], verified: { on: ON, items: 2, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['npr.org', 'feeds.npr.org'],
    name: 'NPR',
    homepage: 'https://www.npr.org',
    feeds: [
      { url: 'https://feeds.npr.org/1001/rss.xml', section: 'News', topics: ['us', 'world'], regions: ['US'], verified: { on: ON, items: 10, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['politico.com', 'rss.politico.com'],
    name: 'Politico',
    homepage: 'https://www.politico.com',
    // HTTP 403 to both readers.
    articlesUnreadable: { why: 'blocked', checked: ARTICLES_CHECKED },
    feeds: [
      { url: 'https://rss.politico.com/politics-news.xml', section: 'Politics', topics: ['politics', 'us'], regions: ['US'], verified: { on: ON, items: 30, newestAgeDays: 1 } },
    ],
  },
  {
    hosts: ['cnn.com', 'edition.cnn.com', 'rss.cnn.com'],
    name: 'CNN',
    homepage: 'https://edition.cnn.com',
    feeds: [],
    unavailable: "CNN's public feeds stopped updating years ago (the newest items are from 2023), so there is nothing current to read. BBC World or NPR cover similar ground.",
  },

  // ── Australia ────────────────────────────────────────────────────────────────────────────────
  {
    hosts: ['abc.net.au'],
    name: 'ABC News (Australia)',
    homepage: 'https://www.abc.net.au/news',
    feeds: [
      { url: 'https://www.abc.net.au/news/feed/51120/rss.xml', section: 'Top stories', topics: ['australia', 'world'], regions: ['AU'], verified: { on: ON, items: 25, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['smh.com.au'],
    name: 'The Sydney Morning Herald',
    homepage: 'https://www.smh.com.au',
    feeds: [
      { url: 'https://www.smh.com.au/rss/feed.xml', section: null, topics: ['australia'], regions: ['AU'], verified: { on: ON, items: 20, newestAgeDays: 0 } },
      { url: 'https://www.smh.com.au/rss/business.xml', section: 'Business', topics: ['business', 'australia'], regions: ['AU'], verified: { on: ON, items: 20, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['afr.com'],
    name: 'The Australian Financial Review',
    homepage: 'https://www.afr.com',
    feeds: [
      { url: 'https://www.afr.com/rss/feed.xml', section: null, topics: ['business', 'markets', 'australia'], regions: ['AU'], verified: { on: ON, items: 20, newestAgeDays: 0 } },
    ],
  },

  // ── Asia ─────────────────────────────────────────────────────────────────────────────────────
  {
    hosts: ['scmp.com'],
    name: 'South China Morning Post',
    homepage: 'https://www.scmp.com',
    feeds: [
      { url: 'https://www.scmp.com/rss/91/feed/', section: 'News', topics: ['asia', 'hong-kong', 'world'], regions: ['HK', 'global'], verified: { on: ON, items: 50, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['straitstimes.com'],
    name: 'The Straits Times',
    homepage: 'https://www.straitstimes.com',
    feeds: [
      { url: 'https://www.straitstimes.com/news/business/rss.xml', section: 'Business', topics: ['business', 'singapore', 'asia'], regions: ['SG'], verified: { on: ON, items: 15, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['channelnewsasia.com', 'cna.asia'],
    name: 'CNA',
    homepage: 'https://www.channelnewsasia.com',
    feeds: [
      { url: 'https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=6936', section: 'Business', topics: ['business', 'singapore', 'asia'], regions: ['SG'], verified: { on: ON, items: 20, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['malaymail.com'],
    name: 'Malay Mail',
    homepage: 'https://www.malaymail.com',
    feeds: [
      { url: 'https://www.malaymail.com/feed/rss/malaysia', section: 'Malaysia', topics: ['malaysia', 'asia'], regions: ['MY'], verified: { on: ON, items: 50, newestAgeDays: 0 } },
    ],
  },
  // ── Malaysia (6 Oct 2026). berita ks's region is MY, and Malay Mail was the only Malaysian outlet
  // here, so its setup offered world wires instead. Each URL verified with the ingest User-Agent
  // (looksLikeFeed + items > 0) on ON_MY. Malay-language dailies included: the brand writes in Malay.
  // The tabloids (Harian Metro, Kosmo) are deliberately NOT here: a catalogue outlet is a MAJOR outlet
  // to the social-first outlet check and carries a story alone. A client may still add them by hand.
  {
    hosts: ['malaysiakini.com'],
    name: 'Malaysiakini',
    homepage: 'https://www.malaysiakini.com',
    feeds: [
      { url: 'https://www.malaysiakini.com/rss/en/news.rss', section: null, topics: ['malaysia', 'politics', 'asia'], regions: ['MY'], verified: { on: ON_MY, items: 10, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['freemalaysiatoday.com'],
    name: 'Free Malaysia Today',
    homepage: 'https://www.freemalaysiatoday.com',
    feeds: [
      { url: 'https://www.freemalaysiatoday.com/category/nation/feed/', section: 'Nation', topics: ['malaysia', 'politics', 'asia'], regions: ['MY'], verified: { on: ON_MY, items: 50, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['nst.com.my'],
    name: 'New Straits Times',
    homepage: 'https://www.nst.com.my',
    feeds: [
      { url: 'https://www.nst.com.my/feed', section: null, topics: ['malaysia', 'asia'], regions: ['MY'], verified: { on: ON_MY, items: 50, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['bharian.com.my'],
    name: 'Berita Harian',
    homepage: 'https://www.bharian.com.my',
    feeds: [
      { url: 'https://www.bharian.com.my/feed', section: null, topics: ['malaysia', 'asia'], regions: ['MY'], verified: { on: ON_MY, items: 50, newestAgeDays: 0 } },
    ],
  },
  {
    // ENG-1131 — blocks every reader like Berita Harian (same publisher); its feed carries each
    // article in full, which is how its stories are read.
    hosts: ['hmetro.com.my'],
    name: 'Harian Metro',
    homepage: 'https://www.hmetro.com.my',
    feeds: [
      { url: 'https://www.hmetro.com.my/feed', section: null, topics: ['malaysia', 'asia'], regions: ['MY'], verified: { on: ON_MY, items: 51, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['utusan.com.my'],
    name: 'Utusan Malaysia',
    homepage: 'https://www.utusan.com.my',
    feeds: [
      { url: 'https://www.utusan.com.my/feed/', section: null, topics: ['malaysia', 'asia'], regions: ['MY'], verified: { on: ON_MY, items: 10, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['sinarharian.com.my'],
    name: 'Sinar Harian',
    homepage: 'https://www.sinarharian.com.my',
    feeds: [
      { url: 'https://www.sinarharian.com.my/rssFeed/211', section: null, topics: ['malaysia', 'politics', 'asia'], regions: ['MY'], verified: { on: ON_MY, items: 50, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['astroawani.com'],
    name: 'Astro Awani',
    homepage: 'https://www.astroawani.com',
    feeds: [
      { url: 'https://www.astroawani.com/rss/latest/public', section: 'Terkini', topics: ['malaysia', 'asia'], regions: ['MY'], verified: { on: ON_MY, items: 25, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['economictimes.indiatimes.com', 'indiatimes.com'],
    name: 'The Economic Times',
    homepage: 'https://economictimes.indiatimes.com',
    feeds: [
      { url: 'https://economictimes.indiatimes.com/rssfeedstopstories.cms', section: 'Top stories', topics: ['business', 'markets', 'india'], regions: ['IN'], verified: { on: ON, items: 51, newestAgeDays: 0 } },
    ],
  },
  {
    // ENG-998 — ndtv.com answers 403 to every server (its homepage and `/rss` alike, any User-Agent),
    // so a pasted NDTV address was refused three times on 2026-10-01. Its live feeds are published on
    // FeedBurner, which the ingest reads fine. `feeds.feedburner.com` is NOT listed as a host: it
    // serves many publishers, and claiming it would make every FeedBurner link "NDTV".
    hosts: ['ndtv.com'],
    name: 'NDTV',
    homepage: 'https://www.ndtv.com',
    feeds: [
      { url: 'https://feeds.feedburner.com/ndtvnews-top-stories', section: null, topics: ['india', 'world', 'politics'], regions: ['IN'], verified: { on: '2026-10-02', items: 20, newestAgeDays: 0 } },
      { url: 'https://feeds.feedburner.com/ndtvnews-world-news', section: 'World', topics: ['world'], regions: ['IN', 'global'], verified: { on: '2026-10-02', items: 20, newestAgeDays: 0 } },
      { url: 'https://feeds.feedburner.com/ndtvprofit-latest', section: 'Profit', topics: ['business', 'markets', 'india'], regions: ['IN'], verified: { on: '2026-10-02', items: 20, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['dawn.com'],
    name: 'Dawn',
    homepage: 'https://www.dawn.com',
    feeds: [
      { url: 'https://www.dawn.com/feeds/home', section: null, topics: ['pakistan', 'asia', 'world'], regions: ['PK'], verified: { on: ON, items: 23, newestAgeDays: 0 } },
    ],
  },

  // ── Sport ────────────────────────────────────────────────────────────────────────────────────
  {
    hosts: ['espncricinfo.com', 'cricinfo.com'],
    name: 'ESPNcricinfo',
    homepage: 'https://www.espncricinfo.com',
    feeds: [
      { url: 'https://www.cricinfo.com/rss/content/story/feeds/0.xml', section: null, topics: ['cricket', 'sport'], regions: ['global', 'IN', 'PK'], verified: { on: ON, items: 100, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['espn.com', 'espn.co.uk'],
    name: 'ESPN',
    homepage: 'https://www.espn.com',
    feeds: [],
    unavailable: 'ESPN answers our reader with an empty page (HTTP 202) instead of its feed, so we cannot read it. BBC Sport or The Guardian Sport cover similar ground.',
  },
  {
    hosts: ['skysports.com'],
    name: 'Sky Sports',
    homepage: 'https://www.skysports.com',
    feeds: [],
    unavailable: "Sky Sports' feeds carry no dates, so we cannot tell today's stories from last month's. BBC Sport or The Guardian Sport cover similar ground.",
  },

  // ── Entertainment ────────────────────────────────────────────────────────────────────────────
  {
    hosts: ['variety.com'],
    name: 'Variety',
    homepage: 'https://variety.com',
    feeds: [
      { url: 'https://variety.com/feed/', section: null, topics: ['entertainment', 'film', 'tv'], regions: ['US', 'global'], verified: { on: ON, items: 10, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['deadline.com'],
    name: 'Deadline',
    homepage: 'https://deadline.com',
    feeds: [
      { url: 'https://deadline.com/feed/', section: null, topics: ['entertainment', 'film', 'tv'], regions: ['US', 'global'], verified: { on: ON, items: 12, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['hollywoodreporter.com'],
    name: 'The Hollywood Reporter',
    homepage: 'https://www.hollywoodreporter.com',
    feeds: [
      { url: 'https://www.hollywoodreporter.com/feed/', section: null, topics: ['entertainment', 'film', 'tv'], regions: ['US', 'global'], verified: { on: ON, items: 10, newestAgeDays: 0 } },
    ],
  },

  // ── UAE and Gulf (the shipped suggestion list, re-verified under the recency rule) ──────────
  {
    hosts: ['khaleejtimes.com'],
    name: 'Khaleej Times',
    homepage: 'https://www.khaleejtimes.com',
    feeds: [
      { url: 'https://www.khaleejtimes.com/api/v1/collections/uae.rss', section: 'UAE', topics: ['uae', 'gcc'], regions: ['UAE'], verified: { on: ON, items: 40, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['gulfnews.com'],
    name: 'Gulf News',
    homepage: 'https://gulfnews.com',
    feeds: [
      { url: 'https://gulfnews.com/stories.rss', section: null, topics: ['uae', 'gcc', 'business'], regions: ['UAE'], verified: { on: ON, items: 51, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['thenationalnews.com'],
    name: 'The National',
    homepage: 'https://www.thenationalnews.com',
    feeds: [
      { url: 'https://www.thenationalnews.com/arc/outboundfeeds/rss/category/news/uae/?outputType=xml', section: 'UAE', topics: ['uae', 'gcc'], regions: ['UAE'], verified: { on: ON, items: 26, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['arabnews.com'],
    name: 'Arab News',
    homepage: 'https://www.arabnews.com',
    feeds: [
      { url: 'https://www.arabnews.com/rss.xml', section: null, topics: ['gcc', 'mena', 'world'], regions: ['GCC'], verified: { on: ON, items: 50, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['agbi.com'],
    name: 'AGBI',
    homepage: 'https://www.agbi.com',
    feeds: [],
    unavailable: 'AGBI started refusing our reader on 11 September 2026 (HTTP 405 on its feed), so we cannot read it for now. Gulf News or Arab News cover the Gulf business beat.',
  },
  {
    hosts: ['fintechnews.ae'],
    name: 'Fintech News Middle East',
    homepage: 'https://fintechnews.ae',
    feeds: [
      { url: 'https://fintechnews.ae/feed/', section: null, topics: ['fintech', 'uae', 'gcc'], regions: ['UAE', 'GCC'], verified: { on: ON, items: 10, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['economymiddleeast.com'],
    name: 'Economy Middle East',
    homepage: 'https://economymiddleeast.com',
    feeds: [
      { url: 'https://economymiddleeast.com/feed/', section: null, topics: ['business', 'economics', 'mena', 'gcc'], regions: ['GCC'], verified: { on: ON, items: 10, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['whatson.ae'],
    name: "What's On Dubai",
    homepage: 'https://whatson.ae',
    feeds: [
      { url: 'https://whatson.ae/feed/', section: null, topics: ['lifestyle', 'listings', 'uae'], regions: ['UAE'], verified: { on: ON, items: 12, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['emirateswoman.com'],
    name: 'Emirates Woman',
    homepage: 'https://emirateswoman.com',
    feeds: [
      { url: 'https://emirateswoman.com/feed/', section: null, topics: ['lifestyle', 'uae'], regions: ['UAE'], verified: { on: ON, items: 10, newestAgeDays: 0 } },
    ],
  },
  {
    hosts: ['propertynews.ae'],
    name: 'PropertyNews.ae',
    homepage: 'https://propertynews.ae',
    feeds: [
      { url: 'https://propertynews.ae/feed/', section: null, topics: ['property', 'uae'], regions: ['UAE'], verified: { on: ON, items: 10, newestAgeDays: 1 } },
    ],
  },
]

/** `www.ft.com` → `ft.com`; `feeds.bbci.co.uk` stays (it is its own entry host). */
function bareHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, '')
}

/**
 * The publisher a pasted address belongs to, or null.
 *
 * Matched on the host and then on its parent domains, so `feeds.bbci.co.uk`, `edition.cnn.com`
 * and `economictimes.indiatimes.com` all land. Invalid input answers null rather than throwing:
 * the caller has already decided the address was a page, and a lookup must not turn that into a
 * crash.
 */
export function knownPublisherForUrl(url: string): KnownPublisher | null {
  let host: string
  try {
    host = bareHost(new URL(url).hostname)
  } catch {
    return null
  }
  const candidates = [host]
  const parts = host.split('.')
  for (let i = 1; i < parts.length - 1; i += 1) candidates.push(parts.slice(i).join('.'))
  for (const candidate of candidates) {
    const hit = KNOWN_PUBLISHERS.find((publisher) => publisher.hosts.includes(candidate))
    if (hit) return hit
  }
  return null
}

/**
 * ENG-999 — the publisher of an ARTICLE address our reader cannot open, or null.
 *
 * Keyed on the article's own host, never on the feed it arrived through: an aggregator feed that
 * links an FT story is an FT story to the reader.
 */
export function unreadableArticlePublisher(url: string): KnownPublisher | null {
  const publisher = knownPublisherForUrl(url)
  return publisher?.articlesUnreadable ? publisher : null
}

/** The feed a pasted homepage resolves to — the publisher's first, by the one-feed rule. */
export function defaultFeedFor(publisher: KnownPublisher): KnownFeed | null {
  return publisher.feeds[0] ?? null
}

/** "Bloomberg (Markets)", "Yahoo Finance". */
export function knownFeedTitle(publisher: KnownPublisher, feed: KnownFeed): string {
  return feed.section ? `${publisher.name} (${feed.section})` : publisher.name
}
