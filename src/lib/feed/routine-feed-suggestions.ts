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

  // ─── ENG-559: GCC business and finance ───────────────────────────────────────────────────────
  //
  // Andre, 2026-09-07: "Other recommended sources that come up are directly from the gulf news and
  // khaleej times only." A47 had three feeds on, all UAE general news, so every pick the agent had
  // ever made came from the same three mastheads.
  //
  // ⚠ Khaleej Times' and The National's BUSINESS feeds both verify clean (40 and 12 items) and are
  // deliberately NOT here. Both publications are already on this list with their general feed, and
  // the one-feed-per-publication rule above exists precisely because the same story then arrives
  // twice under two `source_slug`s and a three-pick day fills with one story.
  //
  // Regional feeds carry GLOBAL, not UAE. `buildFeedCardsForWorkspace` selects on
  // `jurisdiction = 'UAE'` for every UAE workspace, so tagging a Gulf-wide business wire as UAE
  // would push Saudi and Qatari stories into the idea-card pool of every workspace on the platform.
  // The routine reaches these by `source_slug` regardless, so nothing it needs is lost.
  // AGBI was here until 2026-09-14: verified 2026-09-07 (HTTP 200, 10 items), it began answering
  // HTTP 405 to the ingest User-Agent on 2026-09-11 and has been `failed` on every workspace that
  // reads it since. Moved to `ROUTINE_FEEDS_NOT_AVAILABLE` below under the module's own rule — a
  // dead feed offered as a choice is a source the client believes they read and never see a story
  // from. Re-probe before restoring it.
  {
    name: 'Economy Middle East',
    // HTTP 200, looksLikeFeed, 10 items. Verified 2026-09-07.
    feedUrl: 'https://economymiddleeast.com/feed/',
    homepageUrl: 'https://economymiddleeast.com',
    tier: 'tier2',
    jurisdiction: FEED_JURISDICTION_GLOBAL,
    note: 'Regional business, markets and policy. Broader and lighter than AGBI — useful for the money stories a general audience actually reads.',
  },
  {
    name: 'Wamda',
    // HTTP 200, looksLikeFeed, 20 items, title "wamda". Verified 2026-09-07.
    feedUrl: 'https://www.wamda.com/feed',
    homepageUrl: 'https://www.wamda.com',
    tier: 'tier2',
    jurisdiction: FEED_JURISDICTION_GLOBAL,
    note: 'MENA startups and venture capital — funding rounds, founders, the regional tech scene. The feed for a GCC-hustle beat.',
  },
  {
    name: 'Fintech News Middle East',
    // HTTP 200, looksLikeFeed, 10 items, title "Fintech News UAE". Verified 2026-09-07.
    //
    // UAE, deliberately, and it is the one entry on this list where that is a JUDGEMENT rather than
    // a fact — review flagged the name against the block comment above. The `.ae` domain, the feed's
    // own title ("Fintech News UAE") and its subject (Emirati licensing, Emirati banks) put it in
    // the UAE pool; the "Middle East" in the masthead is the publisher's brand across a family of
    // country sites, not this feed's scope. Recorded because the next reader will ask.
    feedUrl: 'https://fintechnews.ae/feed/',
    homepageUrl: 'https://fintechnews.ae',
    tier: 'tier2',
    jurisdiction: FEED_JURISDICTION_UAE,
    note: 'UAE and Gulf fintech — payments, digital banks, crypto licensing, regulator moves. Narrow on purpose; it is the beat this platform was built around.',
  },
  {
    name: 'Arab News',
    // HTTP 200, looksLikeFeed, 50 items. Verified 2026-09-07.
    feedUrl: 'https://www.arabnews.com/rss.xml',
    homepageUrl: 'https://www.arabnews.com',
    tier: 'tier1',
    jurisdiction: FEED_JURISDICTION_GLOBAL,
    note: 'Saudi-based regional English daily. The widest single feed here (50 items) and the one that catches a Gulf story the UAE papers have not run yet.',
  },

  // ─── ENG-559: UAE lifestyle and community ────────────────────────────────────────────────────
  {
    name: 'Emirates Woman',
    // HTTP 200, looksLikeFeed, 10 items. Verified 2026-09-07.
    feedUrl: 'https://emirateswoman.com/feed/',
    homepageUrl: 'https://emirateswoman.com',
    tier: 'tier2',
    jurisdiction: FEED_JURISDICTION_UAE,
    note: 'UAE lifestyle, culture and community — openings, people, what is on. Colour for the lighter slots, not a lead story.',
  },
  {
    name: 'PropertyNews.ae',
    // HTTP 200, looksLikeFeed, 10 items, title "PropertyNews.ae". Verified 2026-09-07.
    feedUrl: 'https://propertynews.ae/feed/',
    homepageUrl: 'https://propertynews.ae',
    tier: 'tier2',
    jurisdiction: FEED_JURISDICTION_UAE,
    note: 'UAE property and rents. Narrow, but rent is the single most resident-impacting number in the country and the general feeds cover it thinly.',
  },
]

/**
 * Publications asked for that have NO usable public feed, and why.
 *
 * ⚠ A DEVELOPER RECORD, never a client screen (ENG-638). Until 2026-09-14 step 2 rendered this list
 * as "Asked for, but not available" for EVERY workspace — seven UAE outlets with HTTP status codes
 * and User-Agent talk, shown to a UK fintech client who had asked for none of them. The screen now
 * shows only the sites the client themselves pasted that could not be read. Nothing in `src/` reads
 * this constant; its test does, to keep "shipped" and "unavailable" from ever naming one paper.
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
    // Named as the masthead brands itself. The full "Arabian Gulf Business Insight" contains the
    // string "Gulf Business", which is a DIFFERENT publication in this same list.
    name: 'AGBI',
    reason:
      'ENG-640, probed 2026-09-14. Was a shipped tier-1 suggestion, verified 2026-09-07 (HTTP 200, 10 items). '
      + 'From 2026-09-11 https://www.agbi.com/feed/ answers HTTP 405 Method Not Allowed to the ingest '
      + 'User-Agent, and the one production workspace reading it has been `failed` since; its last '
      + 'article landed 2026-09-10. A wall, not an outage. Re-probe before restoring.',
  },
  {
    name: 'Zawya',
    reason:
      'ENG-559, probed 2026-09-07. The site answers HTTP 200 to the ingest User-Agent and serves no ' +
      'feed anywhere: /en/rss, /en/feed, /en/rss.xml, /en/rss/news and /api/rss are HTTP 404 or an ' +
      'HTML shell, and the homepage advertises no <link rel="alternate"> at all. Zawya syndication ' +
      'is a Refinitiv/LSEG product, not a public endpoint.',
  },
  {
    name: 'Arabian Business',
    reason:
      'ENG-559, probed 2026-09-07. Behind a bot wall: /rss, /feed and /rss.xml all answer HTTP 403 to ' +
      'the ingest User-Agent, and so does the homepage, so the feed cannot be discovered either. A URL ' +
      'that only a browser can read is one production can never ingest.',
  },
  {
    name: 'Gulf Business',
    reason:
      'ENG-559, probed 2026-09-07. Same bot wall as Arabian Business — /feed/ answers HTTP 403 to the ' +
      'ingest User-Agent (both are Motivate Media titles). Not shipped for the same reason: verified ' +
      'in a browser is not verified.',
  },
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
