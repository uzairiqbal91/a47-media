-- Kling 3.0 / 3.0 Turbo / 3.0 Omni — new AI Videos provider (Kling direct API, ENG-205).
-- Widens the model + provider CHECK constraints on ai_video_generations.
-- Additive: keeps every existing value; adds the three kling-* models + the 'kling' provider.
--
-- MANUAL RUN ONLY — Ken applies this in the Supabase SQL Editor (never apply_migration).
-- LOAD-BEARING: the route inserts model='kling-3-0'|'kling-3-0-turbo'|'kling-3-0-omni' with
-- provider='kling', so this must be applied BEFORE the code runs live or every Kling insert
-- fails 23514 on the CHECK violation and the POST 500s. The route refunds the upfront credit
-- deduction on insert failure, so a missed migration costs a failed generation rather than a
-- lost charge — but it fails for every user, silently to anyone not reading logs.
--
-- Model IDs follow the seedance-2-0 convention (dashed version), not the wan2.7/happyhorse-1.1
-- dotted convention. The registry key is NOT the wire identifier: Kling puts the model in the
-- request PATH (/text-to-video/kling-3.0), so the dotted form lives in the registry's `modelId`
-- field. Do not "correct" one to match the other.
--
-- No other constraint needs widening: status, reupload_status, and storage_provider all already
-- allow every value the Kling path uses, and completed_via has no CHECK.
--
-- ═══ RUN THIS FIRST — the value lists below REPLACE prod's, they do not append ═══
--
-- Postgres cannot extend a CHECK in place, so this DROPs and re-ADDs with a full list. That list
-- was derived from supabase/baseline/0001_public_schema.sql (a hand-built dump of prod dated
-- 2026-07-14) and migrations-archive/20260714_add_gemini_omni_flash.sql — i.e. from REPO state,
-- not from green-dog. Prod DDL is applied by hand through the SQL editor, so drift is possible
-- and would be silently destructive: a value added to prod but never written to a migration file
-- is deleted by the statements below. If no row uses it the DROP+ADD succeeds and quietly breaks
-- future inserts for a model that used to work.
--
--   SELECT pg_get_constraintdef(oid) AS current_def
--   FROM pg_constraint
--   WHERE conrelid = 'ai_video_generations'::regclass
--     AND conname IN ('ai_video_generations_model_check', 'ai_video_generations_provider_check');
--
-- Diff that against the lists below. Any value present in prod and absent here must be ADDED to
-- the lists before running — never dropped. The fresh-replay CI job cannot catch this: it seeds
-- the 2026-07-14 baseline, so it proves the migration applies cleanly but is blind to post-baseline
-- prod drift. Only the probe above sees it.

ALTER TABLE ai_video_generations DROP CONSTRAINT IF EXISTS ai_video_generations_model_check;
ALTER TABLE ai_video_generations ADD CONSTRAINT ai_video_generations_model_check CHECK (
  model IN (
    'seedance-1-5', 'seedance-2-0', 'seedance-2-0-fast',
    'wan-2-6-t2v', 'wan2.7-t2v', 'wan2.7-i2v', 'wan2.7-r2v',
    'happyhorse-1.0-t2v', 'happyhorse-1.0-i2v', 'happyhorse-1.0-r2v', 'happyhorse-1.0-video-edit',
    'happyhorse-1.1-t2v', 'happyhorse-1.1-i2v', 'happyhorse-1.1-r2v',
    'gemini-omni-flash',
    'kling-3-0', 'kling-3-0-turbo', 'kling-3-0-omni'
  )
);

ALTER TABLE ai_video_generations DROP CONSTRAINT IF EXISTS ai_video_generations_provider_check;
ALTER TABLE ai_video_generations ADD CONSTRAINT ai_video_generations_provider_check CHECK (
  provider IN ('byteplus', 'dashscope', 'google', 'kling')
);

-- Verify (expect both constraints listed, each carrying the new values):
--   SELECT conname, pg_get_constraintdef(oid)
--   FROM pg_constraint
--   WHERE conrelid = 'ai_video_generations'::regclass
--     AND conname IN ('ai_video_generations_model_check', 'ai_video_generations_provider_check');
--
-- Probe pg_constraint directly rather than trusting an applied-claim — per the Story Studio
-- convention in CLAUDE.md, a prepared migration is not evidence it ran.
