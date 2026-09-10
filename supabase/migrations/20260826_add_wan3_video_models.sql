-- Wan 3.0 (wan3.0-t2v / wan3.0-i2v / wan3.0-r2v) — new DashScope Wan version (ENG-417).
-- Widens ai_video_generations_model_check ONLY.
--
-- MANUAL RUN ONLY — Ken applies this in the Supabase SQL Editor (never apply_migration).
--
-- LOAD-BEARING: the route inserts model='wan3.0-t2v'|'wan3.0-i2v'|'wan3.0-r2v', so this must be
-- applied BEFORE those models are reachable or every insert fails 23514 on the CHECK violation
-- and the POST 500s. The route refunds its upfront credit deduction on insert failure, so a
-- missed migration costs a failed generation rather than a lost charge — but it fails for every
-- user, silently to anyone not reading logs. The models ship `hidden: true`, so nothing can
-- reach this path until the separate un-hide change lands; applying this first is still the
-- correct order.
--
-- NO provider widening needed. ai_video_generations_provider_check already allows 'dashscope',
-- which is what all three rows insert — unlike Kling (ENG-205), which introduced a new provider.
-- status, reupload_status, and storage_provider already permit every value this path uses.
--
-- The registry key is NOT the wire identifier here. Wan 3.0 is a single All-in-One model
-- (`wan3.0-video`) that infers T2V/I2V/R2V from the media in the request `input`. The three keys
-- below are OUR mode-level product entries and are what lands in this column; the wire value
-- lives in the registry's `modelId` field. Do not "correct" one to match the other.
--
-- ═══ RUN THIS FIRST — the value list below REPLACES prod's, it does not append ═══
--
-- Postgres cannot extend a CHECK in place, so this DROPs and re-ADDs with a full list. That list
-- was copied from supabase/migrations/20260811_add_seedance_2_5_billing_state.sql — i.e. from
-- REPO state, not from prod. Prod DDL is applied by hand through the SQL editor, so drift is
-- possible and would be silently destructive: a value added to prod but never written to a
-- migration file is deleted by the statements below. If no row uses it the DROP+ADD succeeds and
-- quietly breaks future inserts for a model that used to work.
--
--   SELECT pg_get_constraintdef(oid) AS current_def
--   FROM pg_constraint
--   WHERE conrelid = 'public.ai_video_generations'::regclass
--     AND conname = 'ai_video_generations_model_check';
--
-- Diff that against the list below. Any value present in prod and absent here must be ADDED to
-- the list before running — never dropped. The fresh-replay CI job cannot catch this: it seeds
-- the 2026-07-14 baseline, so it proves the migration applies cleanly but is blind to
-- post-baseline prod drift. Only the probe above sees it.

BEGIN;

ALTER TABLE public.ai_video_generations
  DROP CONSTRAINT IF EXISTS ai_video_generations_model_check;

ALTER TABLE public.ai_video_generations
  ADD CONSTRAINT ai_video_generations_model_check CHECK (
    model IN (
      'seedance-1-5', 'seedance-2-0', 'seedance-2-0-fast', 'seedance-2-0-mini', 'seedance-2-5',
      'wan-2-6-t2v', 'wan2.7-t2v', 'wan2.7-i2v', 'wan2.7-r2v',
      'wan3.0-t2v', 'wan3.0-i2v', 'wan3.0-r2v',
      'happyhorse-1.0-t2v', 'happyhorse-1.0-i2v', 'happyhorse-1.0-r2v', 'happyhorse-1.0-video-edit',
      'happyhorse-1.1-t2v', 'happyhorse-1.1-i2v', 'happyhorse-1.1-r2v',
      'gemini-omni-flash',
      'kling-3-0', 'kling-3-0-turbo', 'kling-3-0-omni', 'kling-3-0-motion'
    )
  ) NOT VALID;

-- Separate VALIDATE so the ADD does not hold the table under a full-scan lock (the shape
-- 20260811 introduced). Existing rows all carry values retained above, so this cannot fail.
ALTER TABLE public.ai_video_generations
  VALIDATE CONSTRAINT ai_video_generations_model_check;

COMMIT;

-- Post-apply verification (read-only) — expect convalidated = true and the three wan3.0-*
-- values present in the definition:
-- SELECT conname, convalidated, pg_get_constraintdef(oid)
-- FROM pg_constraint
-- WHERE conrelid = 'public.ai_video_generations'::regclass
--   AND conname = 'ai_video_generations_model_check';
