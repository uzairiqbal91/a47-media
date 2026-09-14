-- ENG-652 (parent ENG-618) — news unclassified-editorial list.
--
-- Diagnosis (pg_stat_statements, 2026-09-14, green-dog):
--   SELECT … FROM news
--    WHERE source_type = $1 AND topic_tags IS NULL
--    ORDER BY created_at DESC
--    LIMIT $n OFFSET $m
--   ~23k calls / ~40ms mean. No matching btree. GIN idx_news_topic_tags
--   cannot serve IS NULL + created_at order. supabase-js `.limit()` still
--   emits OFFSET 0 via Range; deep OFFSET is the expensive case.
--
-- Application change (same ticket): classify-articles cron uses
-- `(created_at, news_id)` keyset order and never `.range()`. The set
-- shrinks as topic_tags are written, so a single LIMIT page is enough.
--
-- Index: only this shape. content_outputs feed already has
-- idx_content_outputs_feed (workspace, review_status, created_at, id)
-- WHERE is_current — ENG-651 adds no global created_at index.
--
-- EXPLAIN (service-role, before):
--   EXPLAIN (ANALYZE, BUFFERS)
--   SELECT news_id, title, summary
--     FROM news
--    WHERE source_type = 'editorial'
--      AND topic_tags IS NULL
--    ORDER BY created_at DESC, news_id DESC
--    LIMIT 20;
--   -- expect: Seq Scan or Bitmap Heap on idx_news_topic_tags, then Sort
--
-- EXPLAIN (after):
--   -- expect: Index Scan using idx_news_unclassified_editorial
--   --         (no Sort; Limit stops after 20 index entries)
--
-- Keyset page (after, same index):
--   EXPLAIN (ANALYZE, BUFFERS)
--   SELECT news_id, title, summary
--     FROM news
--    WHERE source_type = 'editorial'
--      AND topic_tags IS NULL
--      AND (created_at, news_id) < ('<ts>'::timestamptz, '<id>'::uuid)
--    ORDER BY created_at DESC, news_id DESC
--    LIMIT 20;
--   -- expect: Index Scan using idx_news_unclassified_editorial
--
-- content_outputs feed (ENG-651, no new index — EXPLAIN after keyset):
--   EXPLAIN (ANALYZE, BUFFERS)
--   SELECT id FROM content_outputs
--    WHERE client_workspace_id = '<ws>'
--      AND is_current = true
--      AND (created_at, id) < ('<ts>'::timestamptz, '<id>'::uuid)
--    ORDER BY created_at DESC, id DESC
--    LIMIT 21;
--   -- expect: Index Scan using idx_content_outputs_feed
--   --         (workspace + is_current partial; review_status unbound is
--   --         still cheaper than a bare global created_at index).
--   -- Add a workspace+created_at+id WHERE is_current index ONLY if this
--   -- plan falls back to Seq Scan after keyset.
--
-- Rollback:
--   DROP INDEX IF EXISTS public.idx_news_unclassified_editorial;

CREATE INDEX IF NOT EXISTS idx_news_unclassified_editorial
  ON public.news (source_type, created_at DESC, news_id DESC)
  WHERE topic_tags IS NULL;

COMMENT ON INDEX public.idx_news_unclassified_editorial IS
  'ENG-652. Partial index for classify-articles (source_type + topic_tags IS NULL + '
  'created_at/news_id keyset). Avoids the ~40ms sort/scan on the unclassified editorial list.';
