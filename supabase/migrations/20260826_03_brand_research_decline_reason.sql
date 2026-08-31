-- ENG-421 U11 (R17) — a research run that DECLINED has to say so.
--
-- APPLIED TO PROD 2026-08-26. Zero existing rows were backfilled, deliberately: a guess about why
-- a historical run changed nothing would be worse than the gap it fills.
--
-- ─── Why a column, and not the `error` column ───
--
-- R17: "every decline (nothing new found, rate limited, provider error) writes a record so an idle
-- tile is distinguishable from a broken one."
--
-- Today a sweep that found nothing completes with `status = 'completed'` and `error = NULL` — the
-- byte-for-byte same row as a sweep that enriched the whole competitive landscape. An operator
-- pressing Refresh twice and seeing nothing change cannot tell whether the research is working and
-- there is genuinely nothing new, or whether it has been quietly failing for a month.
--
-- Overloading `error` was considered and declined: that column's own comment says "populated on a
-- 'failed' run", every reader treats a non-null value as a failure, and a decline is not one. A
-- separate column keeps "it ran and found nothing" from ever rendering as "it broke".

BEGIN;

ALTER TABLE public.brand_research_runs
  ADD COLUMN IF NOT EXISTS decline_reason text;

COMMENT ON COLUMN public.brand_research_runs.decline_reason IS
  'ENG-421 U11 (R17) — why a COMPLETED run changed nothing: no_new_findings | already_confirmed | cost_capped | no_sources. NULL on a run that wrote something. Distinct from `error`, which belongs to failed runs: an idle tile and a broken one must not look the same.';

COMMIT;

-- ─── Verify (prod, after hand-apply) ───
--   SELECT column_name FROM information_schema.columns
--    WHERE table_name = 'brand_research_runs' AND column_name = 'decline_reason';   -> 1 row
--   SELECT count(*) FROM public.brand_research_runs WHERE decline_reason IS NOT NULL;  -> 0
--     (existing rows are silent about their outcome; only new runs can record one — backfilling a
--      guess would be worse than the gap it fills)
