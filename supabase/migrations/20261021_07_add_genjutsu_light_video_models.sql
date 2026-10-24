-- Genjutsu Light (ENG-1532) — genjutsu-light-motion-transfer / genjutsu-light-object-swap.
-- Widens ai_video_generations_model_check ONLY.
--
-- MANUAL RUN ONLY — apply this in the STAGING Supabase SQL Editor (tizwxetsanhgrwuzldim).
-- Do not apply_migration. Do not run this against production from an agent. Production
-- needs Andre's written OK first: these models are billed (AGENTS.md, ENG-1139).
--
-- LOAD-BEARING: the route inserts these two model ids. Until this constraint includes them,
-- every insert fails 23514 and the POST refunds the upfront charge.
--
-- NO provider widening needed. ai_video_generations_provider_check already allows 'higgsfield'.
-- NO new columns. billing_policy_version is free text ('genjutsu-light-list-v1').
--
-- The list below is the staging constraint as of 2026-10-24, which already allows the
-- two Light ids. It also keeps four ids added on staging after 20261018 (kling-4-0,
-- kling-4-0-omni, birefnet-v2-video, producer-assembly). This statement REPLACES the
-- live list. Dropping those four would reject rows that already exist.
--
-- ═══ RUN THIS FIRST — the value list below REPLACES the live list, it does not append ═══
--
--   SELECT pg_get_constraintdef(oid) AS current_def
--   FROM pg_constraint
--   WHERE conrelid = 'public.ai_video_generations'::regclass
--     AND conname = 'ai_video_generations_model_check';
--
-- Diff that against the list below. Any value present in the database and absent here
-- must be ADDED to the list before running. Repo state can lag the database.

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
      'kling-4-0', 'kling-4-0-omni',
      'genjutsu-motion-transfer', 'genjutsu-object-swap', 'genjutsu-restyle',
      'genjutsu-light-motion-transfer', 'genjutsu-light-object-swap',
      'minimax-h3-max', 'minimax-h3-max-reference',
      'topaz-proteus',
      'luma-ray-3-2-reframe', 'reframe-crop-follow',
      'birefnet-v2-video', 'producer-assembly'
    )
  ) NOT VALID;

ALTER TABLE public.ai_video_generations
  VALIDATE CONSTRAINT ai_video_generations_model_check;

COMMIT;

-- ═══ CHECK AFTERWARDS — should list both Light ids ═══
--
--   SELECT pg_get_constraintdef(oid) LIKE '%genjutsu-light-motion-transfer%'
--      AND pg_get_constraintdef(oid) LIKE '%genjutsu-light-object-swap%' AS light_allowed
--   FROM pg_constraint
--   WHERE conrelid = 'public.ai_video_generations'::regclass
--     AND conname = 'ai_video_generations_model_check';
