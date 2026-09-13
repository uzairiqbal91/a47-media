-- ENG-620 — stop the content_outputs scan storm on green-dog.
--
-- Diagnosis (pg_stat_user_tables / pg_stat_user_indexes, 2026-09-13):
--   * ~2,845 rows, ~599M sequential tuple reads
--   * idx_content_outputs_approval examining millions of tuples relative to its use
--   * Minute crons (agent-video-drain, stitch reclaim/recover) and settlement SELECTs
--     dominate pg_stat_statements call volume
--
-- Root causes addressed here:
--
-- 1. idx_content_outputs_approval is a strict prefix of idx_content_outputs_feed
--    (same leading columns + partial predicate; feed also has id DESC for keyset
--    pagination). Keeping both gives the planner two equally selective choices and
--    doubles write amplification. Drop the redundant approval index so feed-shaped
--    queries (workspace + review_status + created_at, is_current) have one clear path.
--
-- 2. agent-video-drain / reclaimStalledStitches / recoverStitchFailures filter by
--    video_status (+ is_current) WITHOUT a client_workspace_id equality. Nothing in
--    the existing index set leads with video_status, so those ticks either seq-scan
--    the heap every minute or walk the approval/feed index with the leading column
--    unbound. Add a partial composite that matches that filter shape.
--
-- Application query change (same ticket, separate file): settlement-watch batches the
-- per-item content_outputs lookups into one IN(...) read per tick so a busy minute
-- cannot issue up to 100 near-identical heap walks.
--
-- EXPLAIN reasoning (service-role, after apply):
--
--   -- drain tick (was Seq Scan or Index Scan on approval with unbound workspace)
--   EXPLAIN (ANALYZE, BUFFERS)
--   SELECT id FROM content_outputs
--    WHERE is_current = true
--      AND client_workspace_id IS NOT NULL
--      AND video_status IN ('storyboarding', 'rendering')
--      AND review_status = 'approved'
--    ORDER BY created_at ASC
--    LIMIT 5;
--   -- expect: Index Scan using idx_content_outputs_video_status_current
--
--   -- feed / mission-control pending lane (unchanged shape; now uses feed only)
--   EXPLAIN (ANALYZE, BUFFERS)
--   SELECT id FROM content_outputs
--    WHERE client_workspace_id = '<ws>'
--      AND is_current = true
--      AND review_status = 'pending_review'
--    ORDER BY created_at ASC
--    LIMIT 20;
--   -- expect: Index Scan using idx_content_outputs_feed
--
-- Rollback:
--   DROP INDEX IF EXISTS public.idx_content_outputs_video_status_current;
--   CREATE INDEX IF NOT EXISTS idx_content_outputs_approval
--     ON public.content_outputs (client_workspace_id, review_status, created_at DESC)
--     WHERE is_current = true;

DROP INDEX IF EXISTS public.idx_content_outputs_approval;

CREATE INDEX IF NOT EXISTS idx_content_outputs_video_status_current
  ON public.content_outputs (video_status, created_at ASC)
  WHERE is_current = true
    AND client_workspace_id IS NOT NULL;

COMMENT ON INDEX public.idx_content_outputs_video_status_current IS
  'ENG-620. Partial index for minute-cron video drains/watchdogs that filter video_status on '
  'current workspace-scoped rows without a client_workspace_id equality. Replaces the unbound '
  'walk of idx_content_outputs_approval/feed for that shape.';
