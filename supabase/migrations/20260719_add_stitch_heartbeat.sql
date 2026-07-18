-- U12 (R15) — stitch-worker heartbeat column.
--
-- PENDING PROD APPLICATION — operator-applied per repo convention (hand-run in the SQL Editor with
-- explicit go-ahead; never via MCP auto-apply). Update the header to "APPLIED TO PROD <date>" once it
-- lands. Hand-run DDL never lands in supabase_migrations.schema_migrations; probe
-- information_schema.columns, not this file, for what prod actually has.
--
-- WHY: the stitch watchdog's only signal today is `stitchStartedAt` older than 10 minutes — which
-- cannot tell a slow-but-alive ffmpeg job from a worker that restarted mid-job, so long jobs were
-- reverted and re-stitched in a silent duplicate cycle (absorbed only by the worker's CAS'd completion
-- PATCH). While a job actively runs, the worker PATCHes this column every ~60s through the same
-- service-role PostgREST path as its completion report, filtered `video_status=eq.stitching` (a
-- single-column atomic write — no advisory lock, no new endpoint, no runs.metadata coupling, which the
-- worker must never write). The watchdog is two-mode: column non-null → reclaim only when the beat is
-- stale (~3 min); null → the legacy 10-minute rule (covers the heartbeat-less worker until the manual
-- Railway deploy AND this pre-DDL window — all writers treat the column as best-effort/optional).
--
-- Additive + nullable on an EXISTING table: inherits the table's grants; the ALTER DEFAULT PRIVILEGES
-- / TRUNCATE footgun does not apply (no new table). Deploy order is free: app and worker both tolerate
-- the missing column, and the column tolerates the old worker (stays NULL → legacy mode).

ALTER TABLE public.content_outputs
  ADD COLUMN IF NOT EXISTS stitch_heartbeat_at timestamptz;

-- F4 (review) — per-dispatch job identity. Every stitch dispatch mints a uuid, stamps it here, and
-- sends it to the worker; the worker filters ALL its PATCHes (heartbeat, completion, failure) on
-- `stitch_job_id=eq.<its id>`, so a ZOMBIE worker still processing a superseded job for the same
-- content output matches zero rows — it can neither mask the new job's death with its heartbeat nor
-- complete/fail a job that is no longer its own. Nulled on watchdog reclaim.
ALTER TABLE public.content_outputs
  ADD COLUMN IF NOT EXISTS stitch_job_id text;

COMMENT ON COLUMN public.content_outputs.stitch_heartbeat_at IS
  'Stitch-worker liveness beat for the CURRENT stitching job (U12). Written ~60s by the worker while video_status=stitching (and stitch_job_id matches its dispatch); nulled by every writer that stamps a new stitch (triggerStitch, accept-partial, watchdog reclaim) and by the worker''s completion/failure PATCH. NULL = no beat seen → the watchdog uses the legacy stitchStartedAt rule.';

COMMENT ON COLUMN public.content_outputs.stitch_job_id IS
  'Identity of the CURRENT stitch dispatch (F4). Minted per dispatch, sent in the worker payload, and required in the worker''s PATCH filters so a superseded (zombie) job''s writes match zero rows. NULL = no live dispatch identity (pre-DDL era job, or reclaimed).';
