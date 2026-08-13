-- Keep every trusted run anchor server-managed for both ways an owner can write a row.
--
-- This is deliberately a NEW migration. 20260723_runs_block_workspace_reanchor.sql has already
-- been applied to production, so editing it would protect fresh databases while leaving production
-- unchanged. Its UPDATE-only guard covered client_workspace_id and metadata, but runs_update_own
-- and runs_insert_own still let the publisher write news_id, lens_version_id and
-- brand_context_cache through PostgREST. Service-role generation later trusts those fields as the
-- research document, approved lens version and editorial guideline supplied to the prompt.
--
-- All application inserts of runs use a service client (prepareRun and media-bridge). The INSERT
-- arm therefore closes the same forgery at row creation without blocking a legitimate app writer.
-- A client may still insert a harmless default-only shell row; metadata's column default is {}, so
-- it is compared with that value rather than merely checked for non-NULL.

CREATE OR REPLACE FUNCTION public.runs_block_workspace_reanchor()
RETURNS TRIGGER AS $$
BEGIN
  -- Preserve the existing server and direct SQL/migration paths.
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.client_workspace_id IS NOT NULL THEN
        RAISE EXCEPTION 'runs.client_workspace_id is server-managed' USING ERRCODE = '42501';
      END IF;
      IF NEW.metadata IS DISTINCT FROM '{}'::jsonb THEN
        RAISE EXCEPTION 'runs.metadata is server-managed' USING ERRCODE = '42501';
      END IF;
      IF NEW.news_id IS NOT NULL THEN
        RAISE EXCEPTION 'runs.news_id is server-managed' USING ERRCODE = '42501';
      END IF;
      IF NEW.lens_version_id IS NOT NULL THEN
        RAISE EXCEPTION 'runs.lens_version_id is server-managed' USING ERRCODE = '42501';
      END IF;
      IF NEW.brand_context_cache IS NOT NULL THEN
        RAISE EXCEPTION 'runs.brand_context_cache is server-managed' USING ERRCODE = '42501';
      END IF;
    ELSE
      IF NEW.client_workspace_id IS DISTINCT FROM OLD.client_workspace_id THEN
        RAISE EXCEPTION 'runs.client_workspace_id is server-managed' USING ERRCODE = '42501';
      END IF;
      IF NEW.metadata IS DISTINCT FROM OLD.metadata THEN
        RAISE EXCEPTION 'runs.metadata is server-managed' USING ERRCODE = '42501';
      END IF;
      IF NEW.news_id IS DISTINCT FROM OLD.news_id THEN
        RAISE EXCEPTION 'runs.news_id is server-managed' USING ERRCODE = '42501';
      END IF;
      IF NEW.lens_version_id IS DISTINCT FROM OLD.lens_version_id THEN
        RAISE EXCEPTION 'runs.lens_version_id is server-managed' USING ERRCODE = '42501';
      END IF;
      IF NEW.brand_context_cache IS DISTINCT FROM OLD.brand_context_cache THEN
        RAISE EXCEPTION 'runs.brand_context_cache is server-managed' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- CREATE OR REPLACE can interact with default privileges; keep the function out of the Data API.
REVOKE ALL ON FUNCTION public.runs_block_workspace_reanchor() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.runs_block_workspace_reanchor() FROM anon;
REVOKE ALL ON FUNCTION public.runs_block_workspace_reanchor() FROM authenticated;
GRANT ALL ON FUNCTION public.runs_block_workspace_reanchor() TO service_role;

DROP TRIGGER IF EXISTS runs_workspace_anchor_protect ON public.runs;
CREATE TRIGGER runs_workspace_anchor_protect
  BEFORE INSERT OR UPDATE ON public.runs
  FOR EACH ROW EXECUTE FUNCTION public.runs_block_workspace_reanchor();
