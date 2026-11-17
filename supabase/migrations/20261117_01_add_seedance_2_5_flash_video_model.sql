-- Seedance 2.5 Flash (ENG-2134) — adds 'seedance-2-5-flash' to ai_video_generations_model_check.
--
-- MANUAL RUN ONLY — apply this in the STAGING Supabase SQL Editor (tizwxetsanhgrwuzldim) first.
-- Do not run this against production from an agent. Production needs Andre's written OK first:
-- this model is billed (AGENTS.md, ENG-1139).
--
-- LOAD-BEARING: the video route inserts model = 'seedance-2-5-flash'. Until this constraint
-- includes it, every insert fails 23514 and the POST refunds the upfront charge.
--
-- APPEND, not replace: the block reads the LIVE list and adds the one id, so values added on a
-- database after the last repo migration are kept. Safe to run twice (it does nothing the
-- second time).
--
-- NO other change: provider 'byteplus' is already allowed, billing_input_tier already allows both
-- tiers, and billing_policy_version is free text ('seedance-2-5-flash-v1').
--
-- Repo scope (17 Nov 2026): ai_video_generations_model_check is the only database object that
-- lists video models by name. The face-slot claim matches `model LIKE 'seedance-2%'` (Flash is
-- counted, as intended). The credit, refund, adjustment and overflow-return functions, the
-- billing-column trigger and the draft-role checks never read the model.
--
-- ═══ READ-ONLY PREFLIGHT — run first; the repo can lag the live database ═══
-- Every CHECK on the table, and every function or trigger body that names a Seedance model.
-- Expect: model_check is the only CHECK listing model ids, and no function body compares
-- model = 'seedance-2-5' exactly. Stop and ask if anything else shows up.
--
--   SELECT conname, pg_get_constraintdef(oid) AS def
--   FROM pg_constraint
--   WHERE conrelid = 'public.ai_video_generations'::regclass AND contype = 'c'
--   ORDER BY conname;
--
--   SELECT p.proname, (regexp_matches(pg_get_functiondef(p.oid), '[^\n]*seedance[^\n]*', 'g'))[1] AS line
--   FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--   WHERE n.nspname = 'public' AND p.prokind = 'f' AND pg_get_functiondef(p.oid) ILIKE '%seedance%';

DO $$
DECLARE
  current_def text;
  current_values text[];
  value_list text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO current_def
  FROM pg_constraint
  WHERE conrelid = 'public.ai_video_generations'::regclass
    AND conname = 'ai_video_generations_model_check';

  IF current_def IS NULL THEN
    RAISE EXCEPTION 'ai_video_generations_model_check not found — stop and check the table';
  END IF;

  IF position('''seedance-2-5-flash''' IN current_def) > 0 THEN
    RAISE NOTICE 'seedance-2-5-flash already allowed — nothing to do';
    RETURN;
  END IF;

  SELECT array_agg(DISTINCT m[1]) INTO current_values
  FROM regexp_matches(current_def, '''([^'']+)''', 'g') AS m;

  IF current_values IS NULL OR NOT ('seedance-2-5' = ANY (current_values)) THEN
    RAISE EXCEPTION 'Could not read the live model list — stop and check: %', current_def;
  END IF;

  SELECT string_agg(quote_literal(v), ', ' ORDER BY v) INTO value_list
  FROM unnest(current_values || ARRAY['seedance-2-5-flash']) AS v;

  EXECUTE 'ALTER TABLE public.ai_video_generations DROP CONSTRAINT ai_video_generations_model_check';
  EXECUTE format(
    'ALTER TABLE public.ai_video_generations ADD CONSTRAINT ai_video_generations_model_check CHECK (model IN (%s)) NOT VALID',
    value_list
  );
  EXECUTE 'ALTER TABLE public.ai_video_generations VALIDATE CONSTRAINT ai_video_generations_model_check';
END
$$;

-- ═══ CHECK AFTERWARDS — should return flash_allowed = true ═══
--
--   SELECT pg_get_constraintdef(oid) LIKE '%seedance-2-5-flash%' AS flash_allowed
--   FROM pg_constraint
--   WHERE conrelid = 'public.ai_video_generations'::regclass
--     AND conname = 'ai_video_generations_model_check';
