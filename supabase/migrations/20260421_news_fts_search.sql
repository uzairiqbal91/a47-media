-- ============================================================
-- Dashboard news full-text search
-- Adds tsvector column + GIN index + ranked search rpc function.
-- Searchable: title (A), summary (B), category (C), topic_tags (C).
-- See docs/plans/2026-04-21-feat-dashboard-news-fulltext-search-plan.md
-- ============================================================

-- 1. Helper: IMMUTABLE wrapper around array_to_string so it can be used
--    inside a generated column. array_to_string is STABLE by default, but
--    for text[] it is effectively immutable (pure concatenation).
CREATE OR REPLACE FUNCTION public.immutable_array_to_text(arr text[])
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT coalesce(array_to_string(arr, ' '), '');
$$;

-- 2. Generated tsvector column
ALTER TABLE public.news
  ADD COLUMN IF NOT EXISTS search_tsv tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(summary, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(category, '')), 'C') ||
    setweight(to_tsvector('english', immutable_array_to_text(topic_tags)), 'C')
  ) STORED;

-- 3. GIN index for @@ lookups
CREATE INDEX IF NOT EXISTS idx_news_search_tsv
  ON public.news USING GIN (search_tsv);

-- 4. Ranked search function
-- Returns up to 200 editorial articles within `days` window matching `q`.
-- Ordered by ts_rank_cd DESC, then date DESC.
CREATE OR REPLACE FUNCTION public.search_news(q text, days int)
RETURNS TABLE (
  news_id           uuid,
  title             text,
  summary           text,
  category          text,
  "date"            timestamptz,
  created_at        timestamptz,
  trending_velocity text,
  image_scrape_url  text,
  "Geo region"      text,
  sonar_vs_grok     text,
  topic_tags        text[],
  rank              real
)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
  -- Defensive: clamp days to a sane range; caller (API route) also validates.
  IF days IS NULL OR days < 1 OR days > 90 THEN
    days := 7;
  END IF;

  RETURN QUERY
    SELECT
      n.news_id,
      n.title,
      n.summary,
      n.category,
      n."date",
      n.created_at,
      n.trending_velocity,
      n.image_scrape_url,
      n."Geo region",
      n.sonar_vs_grok,
      n.topic_tags,
      ts_rank_cd(n.search_tsv, websearch_to_tsquery('english', q)) AS rank
    FROM public.news n
    WHERE n.search_tsv @@ websearch_to_tsquery('english', q)
      AND n.source_type = 'editorial'
      AND n."date" >= NOW() - (days || ' days')::interval
    ORDER BY rank DESC, n."date" DESC
    LIMIT 200;
END;
$$;

GRANT EXECUTE ON FUNCTION public.search_news(text, int) TO authenticated;
