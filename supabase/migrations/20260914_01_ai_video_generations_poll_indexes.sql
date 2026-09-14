-- ENG-623 — stop the ai_video_generations scan storm on green-dog.
--
-- Diagnosis (pg_stat_user_tables / pg_stat_statements, 2026-09-14):
--   * ~8.2k live rows, ~1.95B sequential tuple reads, ~559k seq_scans
--   * Top remaining shapes after #901–#904:
--       SELECT status/created_at/completed…  (poll projections)
--       SELECT * / provider WHERE status = ANY(...)
--       publisher-less status polls from minute crons
--   * Existing indexes cannot serve those shapes:
--       idx_ai_video_gens_rate_limit (publisher_id, status, created_at)
--         — leading publisher_id is unbound on every cron poll
--       idx_ai_videos_account_active (account_index, status) WHERE processing
--         — polls do not filter account_index
--       idx_ai_video_reupload_pending — reupload only
--   * An archived idx_ai_video_gens_status_active never shipped.
--
-- Application change (same ticket): poll-dashscope / poll-byteplus / poll-kling /
-- drainPendingJobs / recoverStuckGoogleJobs take a `select id … limit 1` idle probe
-- and return `{ skipped_idle: true }` when nothing is in flight. Settlement legs
-- (WAN 3 / Seedance 2.5) are probed separately so a completed-but-unsettled row
-- is not skipped just because no job is processing.
--
-- EXPLAIN reasoning (service-role, after apply):
--
--   -- drain countActiveByProvider / pending FIFO (was Seq Scan)
--   EXPLAIN (ANALYZE, BUFFERS)
--   SELECT provider FROM ai_video_generations
--    WHERE status IN ('processing', 'downloading');
--   -- expect: Index Only Scan / Index Scan using idx_ai_video_gens_status_active
--
--   EXPLAIN (ANALYZE, BUFFERS)
--   SELECT id FROM ai_video_generations
--    WHERE status = 'pending' AND external_task_id IS NULL
--    ORDER BY created_at ASC
--    LIMIT 50;
--   -- expect: Index Scan using idx_ai_video_gens_status_active
--
--   -- poll-dashscope / poll-byteplus / poll-kling active set
--   EXPLAIN (ANALYZE, BUFFERS)
--   SELECT id FROM ai_video_generations
--    WHERE provider = 'dashscope'
--      AND status = 'processing'
--      AND external_task_id IS NOT NULL
--    ORDER BY created_at ASC
--    LIMIT 100;
--   -- expect: Index Scan using idx_ai_video_gens_status_active
--   --         (provider is a residual filter on the small processing subset)
--
--   -- WAN 3 / Seedance 2.5 settlement (status=completed is the bulk of the table)
--   EXPLAIN (ANALYZE, BUFFERS)
--   SELECT id FROM ai_video_generations
--    WHERE model = 'wan3.0-r2v'
--      AND status = 'completed'
--      AND usage_reconciliation_status IN ('pending', 'missing-usage', 'retryable-error')
--      AND external_task_id IS NOT NULL
--    ORDER BY updated_at ASC
--    LIMIT 25;
--   -- expect: Index Scan using idx_ai_video_gens_usage_recon
--
-- Rollback:
--   DROP INDEX IF EXISTS public.idx_ai_video_gens_status_active;
--   DROP INDEX IF EXISTS public.idx_ai_video_gens_usage_recon;

CREATE INDEX IF NOT EXISTS idx_ai_video_gens_status_active
  ON public.ai_video_generations (status, created_at ASC, provider)
  WHERE status IN ('pending', 'processing', 'downloading');

CREATE INDEX IF NOT EXISTS idx_ai_video_gens_usage_recon
  ON public.ai_video_generations (model, updated_at ASC)
  WHERE status = 'completed'
    AND usage_reconciliation_status IN ('pending', 'missing-usage', 'retryable-error')
    AND external_task_id IS NOT NULL;

COMMENT ON INDEX public.idx_ai_video_gens_status_active IS
  'ENG-623. Partial index for minute-cron polls and drain that filter status '
  '(+ optional provider) without a publisher_id equality. Replaces the unbound '
  'walk of idx_ai_video_gens_rate_limit for that shape.';

COMMENT ON INDEX public.idx_ai_video_gens_usage_recon IS
  'ENG-623. Partial index for WAN 3 / Seedance 2.5 usage-settlement recovery. '
  'status=completed is most of the table; without this the settlement SELECT seq-scans.';
