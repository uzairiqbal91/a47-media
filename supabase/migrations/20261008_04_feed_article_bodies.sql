-- ENG-1131 — the full article text a publisher's own feed carried, kept at ingest.
--
-- Berita Harian, Harian Metro and the NST block every reader we have, but their feeds carry each
-- article in full (`content:encoded`). A feed holds only its newest ~50 items, which on these sites
-- is 2.5–4 hours: an article picked in the morning and made in the afternoon had left the feed by
-- then (berita ks, 8 Oct: "30 peratus kuota…", ingested 04:00 UTC, unreadable at 07:33). So the
-- ingest keeps the body when it first sees the item, and the reader reads that copy.
--
-- Only a feed on the article's own site is kept, only a body long enough to be the article, and
-- only for 3 days (the ingest prunes older rows). Service role only.

CREATE TABLE IF NOT EXISTS public.feed_article_bodies (
  source_url text PRIMARY KEY,
  -- The link without www., trailing slash or tracking parameters (`articleKey`): how a cited URL finds it.
  article_key text NOT NULL,
  feed_url text NOT NULL,
  title text,
  html text NOT NULL,
  text_chars integer NOT NULL CHECK (text_chars > 0),
  captured_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS feed_article_bodies_captured_at ON public.feed_article_bodies (captured_at);
CREATE INDEX IF NOT EXISTS feed_article_bodies_article_key ON public.feed_article_bodies (article_key);
COMMENT ON TABLE public.feed_article_bodies IS
  'ENG-1131: full article HTML from the publisher''s own feed, kept at ingest for 3 days so a page that blocks our readers can still be read. Service role only.';
ALTER TABLE public.feed_article_bodies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.feed_article_bodies FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.feed_article_bodies TO service_role;
