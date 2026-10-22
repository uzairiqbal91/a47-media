-- ENG-1527 (part B) — the chat's `search_knowledge` look-up, filtered in the database: only the shelf
-- items that mention one of the search words travel back, not the whole shelf on every call.
--
-- `p_terms` are letters and digits only (`lookupTerms`), so they are safe inside the ILIKE pattern.
-- Service-role only, like the shelf.

BEGIN;

CREATE OR REPLACE FUNCTION public.search_knowledge_items(
  p_workspace_id uuid,
  p_terms text[],
  p_limit integer DEFAULT 40
) RETURNS TABLE (title text, kind text, sections jsonb)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT i.title, i.kind, i.sections
    FROM public.workspace_knowledge_items i
   WHERE i.client_workspace_id = p_workspace_id
     AND i.is_enabled
     AND EXISTS (SELECT 1 FROM unnest(p_terms) AS t(term) WHERE i.sections::text ILIKE '%' || t.term || '%')
   ORDER BY i.created_at DESC
   LIMIT greatest(1, least(coalesce(p_limit, 40), 60));
$$;

REVOKE ALL ON FUNCTION public.search_knowledge_items(uuid, text[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_knowledge_items(uuid, text[], integer) TO service_role;

COMMIT;
