-- ENG-650 — leftover ai_video_generations reupload scan on green-dog.
--
-- App shapes (src/app/api/cron/ai-video-reupload/route.ts +
-- src/lib/ai/video-generation-idle.ts), after ENG-622/624:
--   1. Idle probe every minute:
--        SELECT id WHERE reupload_status IN ('pending','uploading') LIMIT 1
--   2. Stale-lease probe (only after idle says there is work):
--        SELECT id WHERE reupload_status = 'uploading'
--          AND updated_at < now() - interval '10 minutes' LIMIT 50
--   3. Expire / FIFO still use completed_at + pending —
--      already served by idx_ai_video_reupload_pending.
--   4. The historical PostgREST UPDATE
--        SET reupload_status='pending'
--        WHERE reupload_status='uploading' AND updated_at < $cutoff
--      is gone (ENG-622 SELECT-then-UPDATE-by-id). Cumulative
--      ~248k calls / ~1323s in pg_stat_statements is leftover.
--
-- idx_ai_video_reupload_pending (completed_at) WHERE pending:
--   * pending AND updated_at < now()-1min  → Bitmap Index Scan + Filter
--     on updated_at (green-dog + representative replay). No new index
--     needed for that leftover predicate.
--   * Cannot serve uploading or IN (pending, uploading). Empty-queue
--     idle probe therefore Seq Scans the heap (~8.2k rows) every minute
--     to prove there is no work.
--
-- Representative EXPLAIN (ANALYZE, BUFFERS) on 8200 rows matching
-- green-dog n_live_tup, existing indexes including ENG-623 partials.
-- Empty queue (0 pending / 0 uploading) — the common idle tick:
--
--   -- before
--   SELECT id FROM ai_video_generations
--    WHERE reupload_status IN ('pending','uploading') LIMIT 1;
--   -- Seq Scan  rows removed=8200  buffers=158  0.672 ms
--
--   SELECT id FROM ai_video_generations
--    WHERE reupload_status = 'uploading'
--      AND updated_at < now() - interval '10 minutes' LIMIT 50;
--   -- Seq Scan  rows removed=8200  buffers=158  0.706 ms
--
--   -- after this index
--   -- Index Scan using idx_ai_video_reupload_active_updated
--   --   buffers=1  0.007 ms
--
-- Live apply on green-dog (outside a transaction):
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_ai_video_reupload_active_updated
--     ON public.ai_video_generations (updated_at)
--     WHERE reupload_status IN ('pending', 'uploading');
--
-- Rollback:
--   DROP INDEX IF EXISTS public.idx_ai_video_reupload_active_updated;

CREATE INDEX IF NOT EXISTS idx_ai_video_reupload_active_updated
  ON public.ai_video_generations (updated_at)
  WHERE reupload_status IN ('pending', 'uploading');

COMMENT ON INDEX public.idx_ai_video_reupload_active_updated IS
  'ENG-650. Partial for the minute reupload idle probe '
  '(reupload_status IN pending/uploading) and the stale-uploading '
  'updated_at lease. idx_ai_video_reupload_pending remains the '
  'pending+completed_at FIFO/expire index; pending+updated_at already '
  'uses that index plus a Filter.';
