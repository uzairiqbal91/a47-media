-- ENG-340 — private research terms and articles were readable through a direct Data API query.
--
-- `news` mixes the shared editorial feed with publisher-owned research. The old SELECT policy used
-- `USING (true)`, so the product's `.or(source_type = editorial, publisher_id = actor)` filters were
-- presentation conventions rather than an authorization boundary: any authenticated caller could
-- omit the filter and read every publisher's `search_keyword` and research article.

BEGIN;

DROP POLICY IF EXISTS news_select_authenticated ON public.news;

CREATE POLICY news_select_authenticated
  ON public.news
  FOR SELECT
  TO authenticated
  USING (
    source_type = 'editorial'
    OR publisher_id = (SELECT auth.uid())
  );

COMMENT ON POLICY news_select_authenticated ON public.news IS
  'ENG-340: authenticated users may read the shared editorial feed and only their own publisher-owned research.';

-- `publisher_id` participates in every private-row policy check. The existing research-cache index
-- is partial on `research_cacheable` and cannot support ordinary ownership lookups.
CREATE INDEX IF NOT EXISTS idx_news_publisher_id
  ON public.news (publisher_id)
  WHERE publisher_id IS NOT NULL;

COMMIT;
