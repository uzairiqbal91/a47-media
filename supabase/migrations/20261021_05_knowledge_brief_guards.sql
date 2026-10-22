-- ENG-1526 review fixes for the knowledge brief.
--
-- 1. `save_knowledge_brief_version`: "no current version" now counts as version 0, so an automatic
--    rebuild can pass the version it started from and is refused when a person saved an edit while
--    it ran — an automatic rebuild never replaces a person's edit.
-- 2. `set_knowledge_brief_fact_status`: one fact's decision, updated by id inside one statement on the
--    CURRENT row. Rewriting the whole array from a copy lost a decision made at the same moment.

BEGIN;

CREATE OR REPLACE FUNCTION public.save_knowledge_brief_version(
  p_workspace_id uuid,
  p_body_md text,
  p_facts jsonb,
  p_origin text,
  p_source_item_ids uuid[],
  p_shelf_changed_at timestamptz,
  p_model text,
  p_cost_usd numeric,
  p_created_by uuid,
  p_expected_version integer
) RETURNS TABLE (id uuid, version_number integer, stale boolean)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_current integer;
  v_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('knowledge_brief:' || p_workspace_id::text));
  SELECT b.version_number INTO v_current
    FROM public.workspace_knowledge_briefs b
   WHERE b.client_workspace_id = p_workspace_id AND b.is_current;
  IF p_expected_version IS NOT NULL AND COALESCE(v_current, 0) <> p_expected_version THEN
    RETURN QUERY SELECT NULL::uuid, COALESCE(v_current, 0), true;
    RETURN;
  END IF;
  UPDATE public.workspace_knowledge_briefs b
     SET is_current = false
   WHERE b.client_workspace_id = p_workspace_id AND b.is_current;
  INSERT INTO public.workspace_knowledge_briefs (
    client_workspace_id, version_number, body_md, facts, origin, source_item_ids,
    shelf_changed_at, model, cost_usd, created_by
  )
  SELECT p_workspace_id,
         COALESCE(MAX(b.version_number), 0) + 1,
         p_body_md, p_facts, p_origin, COALESCE(p_source_item_ids, '{}'),
         p_shelf_changed_at, p_model, p_cost_usd, p_created_by
    FROM public.workspace_knowledge_briefs b
   WHERE b.client_workspace_id = p_workspace_id
  RETURNING workspace_knowledge_briefs.id, workspace_knowledge_briefs.version_number INTO v_id, v_current;
  RETURN QUERY SELECT v_id, v_current, false;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_knowledge_brief_fact_status(
  p_workspace_id uuid,
  p_fact_id text,
  p_status text
) RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  UPDATE public.workspace_knowledge_briefs b
     SET facts = (
       SELECT COALESCE(jsonb_agg(
                CASE WHEN f->>'id' = p_fact_id THEN jsonb_set(f, '{status}', to_jsonb(p_status)) ELSE f END
                ORDER BY ord), '[]'::jsonb)
         FROM jsonb_array_elements(b.facts) WITH ORDINALITY AS t(f, ord)
     )
   WHERE b.client_workspace_id = p_workspace_id
     AND b.is_current
     AND p_status IN ('open', 'added', 'dismissed')
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(b.facts) f WHERE f->>'id' = p_fact_id)
  RETURNING (SELECT f FROM jsonb_array_elements(b.facts) f WHERE f->>'id' = p_fact_id LIMIT 1);
$$;

REVOKE ALL ON FUNCTION public.save_knowledge_brief_version(uuid, text, jsonb, text, uuid[], timestamptz, text, numeric, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_knowledge_brief_version(uuid, text, jsonb, text, uuid[], timestamptz, text, numeric, uuid, integer) TO service_role;
REVOKE ALL ON FUNCTION public.set_knowledge_brief_fact_status(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_knowledge_brief_fact_status(uuid, text, text) TO service_role;

COMMIT;
