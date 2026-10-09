-- MiniMax H3 Max via fal (ENG-1135) — minimax-h3-max / minimax-h3-max-reference.
-- Widens ai_video_generations_model_check ONLY.
--
-- MANUAL RUN ONLY — apply this in the STAGING Supabase SQL Editor before the models
-- are reachable. Do not apply_migration. Do not run this against production from an agent.
--
-- LOAD-BEARING: the route inserts these two model ids. Until this constraint includes
-- them, every insert fails 23514 and the POST refunds the upfront charge.
--
-- NO provider widening needed. H3 rows run on fal, and ai_video_generations_provider_check
-- already allows 'fal'.
--
-- ═══ RUN THIS FIRST — the value list below REPLACES the live list, it does not append ═══
--
--   SELECT pg_get_constraintdef(oid) AS current_def
--   FROM pg_constraint
--   WHERE conrelid = 'public.ai_video_generations'::regclass
--     AND conname = 'ai_video_generations_model_check';
--
-- Diff that against the list below. Any value present in the database and absent here
-- must be ADDED to the list before running. The list was read from the staging constraint on
-- 2026-10-07 (it matched 20261005_add_genjutsu_video_models.sql) and then the two MiniMax ids
-- were appended. Repo state can lag the database.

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
      'kling-3-0', 'kling-3-0-turbo', 'kling-3-0-omni', 'kling-3-0-motion',
      'genjutsu-motion-transfer', 'genjutsu-object-swap', 'genjutsu-restyle',
      'minimax-h3-max', 'minimax-h3-max-reference'
    )
  ) NOT VALID;

ALTER TABLE public.ai_video_generations
  VALIDATE CONSTRAINT ai_video_generations_model_check;

COMMIT;
