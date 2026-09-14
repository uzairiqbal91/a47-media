-- ENG-642 (U4) — a non-UAE brand's own papers leave the UAE story pool.
--
-- `workspace_feed_sources.jurisdiction` is a POOL BOUNDARY: `feed-build` selects idea-card
-- candidates with a bare `.eq('jurisdiction', tag)`, and the only pool on the platform is the UAE
-- one (Daman Markets, AE-CMA). Until 2026-09-14 a hand-added feed took the server default — the
-- workspace's compliance code, unset → 'UAE' — so THR's Hollywood trades, Fintech Futures' City
-- papers and Myco Sports' Guardian Sport were stored 'UAE', and their 680 articles sat in a Gulf
-- broker's idea-card pool. From ENG-642 the setup screen sends the brand's own tag (UAE for a UAE
-- brand, GLOBAL for anyone else); this moves the rows that were written before it did.
--
-- Keyed on SLUG, not on workspace: the article tag is written per source from the first row in
-- tick order, so every row of one feed must agree. Each of these nine slugs is held by exactly one
-- workspace on production (checked 2026-09-14 12:58 UTC), all of them brands outside the UAE:
--
--   Fintech Futures (UK)   feeds-bbci-co-uk-news-business-rss-xml, bloomberg-com-feeds-markets-news-rss,
--                          finextra-com-rss-headlines-aspx, theguardian-com-football-premierleague-rss,
--                          feeds-a-dj-com-rss-rssmarketsmain-xml-3774d57c
--   THR (US)               deadline-com-feed, hollywoodreporter-com-feed, variety-com-feed
--   Myco Sports (PK)       theguardian-com-uk-sport-rss
--
-- A UAE feed a non-UAE brand holds (THR's disabled Gulf News, Fintech Futures' Fintech News Middle
-- East) keeps 'UAE' — it is the feed's home, and UAE brands read the same rows. A UAE brand's own
-- hand-added feeds (A47 News's NYT, Saqib's Ars Technica) are untouched: their brand says UAE.
--
-- Rollback: every row below was 'UAE' before this ran (workspace_feed_sources: 9 rows;
-- feed_articles: 680 rows, all 'UAE'), so `SET jurisdiction = 'UAE'` over the same WHERE restores
-- the exact prior state. On staging these slugs match nothing and the statements are no-ops.

BEGIN;

UPDATE public.workspace_feed_sources
SET jurisdiction = 'GLOBAL'
WHERE jurisdiction = 'UAE'
  AND source_slug IN (
    'feeds-bbci-co-uk-news-business-rss-xml',
    'bloomberg-com-feeds-markets-news-rss',
    'finextra-com-rss-headlines-aspx',
    'theguardian-com-football-premierleague-rss',
    'feeds-a-dj-com-rss-rssmarketsmain-xml-3774d57c',
    'deadline-com-feed',
    'hollywoodreporter-com-feed',
    'variety-com-feed',
    'theguardian-com-uk-sport-rss'
  );

-- The articles already ingested under the old tag leave the pool now rather than in seven days.
UPDATE public.feed_articles
SET jurisdiction = 'GLOBAL'
WHERE jurisdiction = 'UAE'
  AND source IN (
    'feeds-bbci-co-uk-news-business-rss-xml',
    'bloomberg-com-feeds-markets-news-rss',
    'finextra-com-rss-headlines-aspx',
    'theguardian-com-football-premierleague-rss',
    'feeds-a-dj-com-rss-rssmarketsmain-xml-3774d57c',
    'deadline-com-feed',
    'hollywoodreporter-com-feed',
    'variety-com-feed',
    'theguardian-com-uk-sport-rss'
  );

COMMIT;
