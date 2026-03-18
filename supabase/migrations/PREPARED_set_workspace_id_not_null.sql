-- ============================================================================
-- PREPARED MIGRATION: SET client_workspace_id NOT NULL
-- ============================================================================
--
-- DO NOT RUN THIS MIGRATION until verifyCutoverReadiness() returns ready: true
-- Check via: GET /api/workspaces/cutover-status
--
-- This is the gate for removing old /dashboard routes.
-- After this migration, all content is workspace-scoped.
--
-- TRIAGE #299: NOT NULL cutover gate
-- ============================================================================

-- Wrap in explicit transaction to prevent partial cutover
BEGIN;

-- Pre-flight check: abort if any NULL rows remain
DO $$
DECLARE
  null_count bigint;
BEGIN
  SELECT count(*) INTO null_count FROM public.runs WHERE client_workspace_id IS NULL;
  IF null_count > 0 THEN
    RAISE EXCEPTION 'ABORT: % runs still have NULL client_workspace_id', null_count;
  END IF;

  SELECT count(*) INTO null_count FROM public.content_outputs WHERE client_workspace_id IS NULL;
  IF null_count > 0 THEN
    RAISE EXCEPTION 'ABORT: % content_outputs still have NULL client_workspace_id', null_count;
  END IF;

  SELECT count(*) INTO null_count FROM public.lenses WHERE client_workspace_id IS NULL;
  IF null_count > 0 THEN
    RAISE EXCEPTION 'ABORT: % lenses still have NULL client_workspace_id', null_count;
  END IF;

  SELECT count(*) INTO null_count FROM public.brand_kits WHERE client_workspace_id IS NULL;
  IF null_count > 0 THEN
    RAISE EXCEPTION 'ABORT: % brand_kits still have NULL client_workspace_id', null_count;
  END IF;

  SELECT count(*) INTO null_count FROM public.automations WHERE client_workspace_id IS NULL;
  IF null_count > 0 THEN
    RAISE EXCEPTION 'ABORT: % automations still have NULL client_workspace_id', null_count;
  END IF;

  SELECT count(*) INTO null_count FROM public.social_connections WHERE client_workspace_id IS NULL;
  IF null_count > 0 THEN
    RAISE EXCEPTION 'ABORT: % social_connections still have NULL client_workspace_id', null_count;
  END IF;

  SELECT count(*) INTO null_count FROM public.ai_video_generations WHERE client_workspace_id IS NULL;
  IF null_count > 0 THEN
    RAISE EXCEPTION 'ABORT: % ai_video_generations still have NULL client_workspace_id', null_count;
  END IF;

  SELECT count(*) INTO null_count FROM public.brand_documents WHERE client_workspace_id IS NULL;
  IF null_count > 0 THEN
    RAISE EXCEPTION 'ABORT: % brand_documents still have NULL client_workspace_id', null_count;
  END IF;

  SELECT count(*) INTO null_count FROM public.user_templates WHERE client_workspace_id IS NULL;
  IF null_count > 0 THEN
    RAISE EXCEPTION 'ABORT: % user_templates still have NULL client_workspace_id', null_count;
  END IF;

  RAISE NOTICE 'Pre-flight check passed: all tables have workspace assignments';
END $$;

-- Apply NOT NULL constraints
ALTER TABLE public.runs ALTER COLUMN client_workspace_id SET NOT NULL;
ALTER TABLE public.content_outputs ALTER COLUMN client_workspace_id SET NOT NULL;
ALTER TABLE public.lenses ALTER COLUMN client_workspace_id SET NOT NULL;
ALTER TABLE public.brand_kits ALTER COLUMN client_workspace_id SET NOT NULL;
ALTER TABLE public.automations ALTER COLUMN client_workspace_id SET NOT NULL;
ALTER TABLE public.social_connections ALTER COLUMN client_workspace_id SET NOT NULL;
ALTER TABLE public.ai_video_generations ALTER COLUMN client_workspace_id SET NOT NULL;
ALTER TABLE public.brand_documents ALTER COLUMN client_workspace_id SET NOT NULL;
ALTER TABLE public.user_templates ALTER COLUMN client_workspace_id SET NOT NULL;

COMMIT;
