/**
 * The feeds the setup interview offers a new UAE client — ENG-551 (ENG-529 U2a).
 *
 * ⚠ EVERY URL HERE WAS FETCHED AND PARSED BEFORE IT WAS WRITTEN DOWN, and every URL added later
 * must be too. A hand-curated list of third-party endpoints rots: the original eight baseline feeds
 * in `sources.ts` all died between 2026-06-23 and 2026-08-29 and `feed_articles` held zero rows for
 * two months, because three of them answered HTTP 200 with an HTML page and the cron read `res.ok`
 * as evidence of a feed (ENG-305).
 *
 * Verify a candidate the way ingest does — with the ingest User-Agent, following redirects, and
 * checking the BODY rather than the status:
 *
 *   curl -sL --max-time 15 -A 'A47-Media-Workbench-FeedIngest/1.0' '<url>' \
 *     | grep -cE '<(rss|feed|rdf:RDF)[[:space:]>]'      # must be >= 1  (looksLikeFeed)
 *   curl -sL --max-time 15 -A 'A47-Media-Workbench-FeedIngest/1.0' '<url>' \
 *     | grep -oE '<item[[:space:]>]' | wc -l            # must be > 0
 *
 * The User-Agent matters and is not a formality: two candidates below (Lovin, Time Out Dubai)
 * answer a browser differently from the ingest client, and shipping one verified only in a browser
 * would put a URL in this list that production can never read.
 *
 * ── One feed per publication ──
 *
 * Khaleej Times publishes eleven section feeds; The National publishes dozens. Offering a
 * publication's whole section list looks generous and is a trap: the same story appears in
 * `top-section`, `uae` and `business`, each under a different `source_slug`, so a morning run sees
 * one story three times and a "3 picks a day" cap fills with one story. One general feed per
 * publication is the rule. A client who genuinely wants a second section adds it by hand.
 *
 * This module is DATA ONLY — it seeds nothing. The setup interview (ENG-538) turns a chosen
 * suggestion into a `workspace_feed_sources` row through `addWorkspaceFeed`, which re-probes the URL
 * at that moment rather than trusting this file.
 */

import {
  FEED_JURISDICTION_GLOBAL,
  FEED_JURISDICTION_UAE,
  type FeedTier,
} from './sources'

export interface RoutineFeedSuggestion {
  /** The publication as the client would name it. */
  name: string
  /** Verified live — see the header for how, and the per-entry comment for when. */
  feedUrl: string
  /** Where a human reads the publication. Never fetched. */
  homepageUrl: string
  tier: FeedTier
  /**
   * The tag every article from this feed is stored with — a POOL BOUNDARY, not a label.
   *
   * `buildFeedCardsForWorkspace` picks candidates with a bare `.eq('jurisdiction', 'UAE')` for every
   * UAE workspace, regulated ones included. A global wire tagged `'UAE'` would therefore land BBC
   * World and Al Jazeera stories in the idea-card pool of every workspace on the platform. Global
   * feeds carry `'GLOBAL'`, which matches no workspace tag; the routine reaches them by `source_slug`
   * instead, so nothing the routine needs is lost.
   */
  jurisdiction: string
  /** Plain English, for the setup interview: why this feed and what it brings. */
  note: string
}

/**
 * Verified live on 2026-09-05 with the ingest User-Agent. Item counts are that day's snapshot — a
 * feed's depth changes hourly and the number is evidence the endpoint parsed, not a contract.
 */
export const ROUTINE_FEED_SUGGESTIONS: RoutineFeedSuggestion[] = [
  {
    name: 'Khaleej Times — UAE',
    // HTTP 200, looksLikeFeed, 40 items. The publication's general UAE news feed. Its section feeds
    // are listed in the homepage's <link rel="alternate"> tags; /rss and /rss/uae answer 200 with an
    // HTML page and must never be used.
    feedUrl: 'https://www.khaleejtimes.com/api/v1/collections/uae.rss',
    homepageUrl: 'https://www.khaleejtimes.com',
    tier: 'tier1',
    jurisdiction: FEED_JURISDICTION_UAE,
    note: 'The UAE daily most of the team already reads. General UAE news — the widest single feed for local stories.',
  },
  {
    name: 'Gulf News',
    // HTTP 200, looksLikeFeed, 20 items. This is the site-wide feed's own canonical address:
    // https://gulfnews.com/feed answers 302 -> /stories.rss, so the redirect target is stored
    // directly and the two never become two slugs for one feed.
    feedUrl: 'https://gulfnews.com/stories.rss',
    homepageUrl: 'https://gulfnews.com',
    tier: 'tier1',
    jurisdiction: FEED_JURISDICTION_UAE,
    note: 'The other UAE daily of record. Site-wide feed: UAE news, business and life in one stream.',
  },
  {
    name: 'The National — UAE',
    // HTTP 200, looksLikeFeed, 32 items. NOT the business feed already in UAE_BASELINE_SOURCES —
    // this is the UAE news section. The obvious-looking `category/uae/` path answers 200 with a
    // well-formed but EMPTY feed (0 items), which is exactly the shape that reads as healthy in a
    // log; the working slug is `category/news/uae/`.
    feedUrl: 'https://www.thenationalnews.com/arc/outboundfeeds/rss/category/news/uae/?outputType=xml',
    homepageUrl: 'https://www.thenationalnews.com/uae/',
    tier: 'tier1',
    jurisdiction: FEED_JURISDICTION_UAE,
    note: 'Abu Dhabi-based English daily. UAE news section — complements its business feed, which the platform already ingests.',
  },
  {
    name: "What's On Dubai",
    // HTTP 200, looksLikeFeed, 12 items.
    feedUrl: 'https://whatson.ae/feed/',
    homepageUrl: 'https://whatson.ae',
    tier: 'tier2',
    jurisdiction: FEED_JURISDICTION_UAE,
    note: 'Dubai listings and lifestyle — openings, events and what people are doing this weekend. Colour, not the lead story.',
  },
  {
    name: 'BBC News — World',
    // HTTP 200, looksLikeFeed, 26 items.
    feedUrl: 'https://feeds.bbci.co.uk/news/world/rss.xml',
    homepageUrl: 'https://www.bbc.com/news/world',
    tier: 'global',
    jurisdiction: FEED_JURISDICTION_GLOBAL,
    note: 'International wire for the global slot. Broad, fast and free to read, so a claim can be checked against the source.',
  },
  {
    name: 'Al Jazeera English',
    // HTTP 200, looksLikeFeed, 25 items.
    feedUrl: 'https://www.aljazeera.com/xml/rss/all.xml',
    homepageUrl: 'https://www.aljazeera.com',
    tier: 'global',
    jurisdiction: FEED_JURISDICTION_GLOBAL,
    note: 'Second international wire, with more Middle East weight than the BBC feed. Useful when a global story has a regional angle.',
  },
]

/**
 * Publications asked for that have NO usable public feed, and why.
 *
 * Kept in the module rather than deleted, because "we forgot" and "we checked and it does not exist"
 * are different answers and the next person will otherwise re-run the same four dead ends. A URL
 * that cannot be ingested is never shipped as a suggestion — a dead feed in this list would show a
 * client a source they believe they are reading and never see a story from.
 *
 * Re-probe before adding any of these: a publication that withdrew a feed can restore one.
 */
export const ROUTINE_FEEDS_NOT_AVAILABLE: Array<{ name: string; reason: string }> = [
  {
    name: 'WAM (Emirates News Agency)',
    reason:
      "WAM's RSS is not public. wam.ae is a single-page app whose /en/rss page is a feed BUILDER: the " +
      'app calls /api/app/rss/GetList for the signed-in account and composes /en/rss/feed/<userKey>, ' +
      'so every feed URL is tied to a registered subscriber key. The unauthenticated GetList answers ' +
      'HTTP 500 and every guessable path (/en/rss, /en/rss.xml, /rss/en, /feed) returns the app shell — ' +
      'HTTP 200, 14 kB of HTML, no feed root. Reachable only by registering an account and pasting the ' +
      'issued URL by hand.',
  },
  {
    name: 'Lovin Dubai',
    reason:
      'Behind a bot wall. lovin.co/feed/ and lovin.co/rss answer HTTP 403 to the ingest User-Agent and ' +
      'HTTP 202 with an empty body to a Chrome User-Agent; a single early probe returned a real feed, ' +
      'which makes it worse rather than better — an intermittently readable source would show a client ' +
      'a feed that works on the day it is added and quietly stops. lovin.co/dubai/feed is HTTP 404.',
  },
  {
    name: 'Time Out Dubai',
    reason:
      'No feed endpoint. /rss, /rss.xml, /feed, /feeds/rss and /index.rss all answer HTTP 405 Method ' +
      'Not Allowed (to a browser User-Agent as well), and the homepage advertises no <link rel="alternate"> ' +
      'feed at all.',
  },
  {
    name: 'Reuters',
    reason:
      'No public RSS remains. reuters.com/rssFeed/* answers HTTP 401 and reutersagency.com/feed/ is HTTP ' +
      '404; syndication is a paid Reuters Connect licence. The third-party "Reuters RSS" generators that ' +
      'search results surface are scrapers, not Reuters endpoints, and are not shipped here. Al Jazeera ' +
      'English and BBC World cover the global slot instead.',
  },
]
