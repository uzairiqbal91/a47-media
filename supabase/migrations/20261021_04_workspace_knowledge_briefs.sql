-- ENG-1526 (piece 8, 3/5) — the knowledge brief: one page an AI writes from everything switched on
-- on a client's knowledge shelf (ENG-1524), plus the facts it found for a person to confirm.
--
-- Every version is kept. One is current per workspace. A version is either `generated` (the AI wrote
-- it from the shelf) or `edited` (a person saved their own wording); an automatic rebuild never
-- replaces an edited version, only a person pressing Rebuild does (`knowledge-brief.ts`).
--
-- `workspace_knowledge_brief_state` holds one row per workspace: when the shelf last changed, and the
-- build in flight. Rebuilds wait for the shelf to settle (a pull of 18 posts is one rebuild, not 18)
-- and only one runs at a time.
--
-- Service-role only, like the shelf: RLS on, no policies.

BEGIN;

CREATE TABLE IF NOT EXISTS public.workspace_knowledge_briefs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  version_number      integer NOT NULL CHECK (version_number >= 1),
  body_md             text NOT NULL DEFAULT '' CHECK (length(body_md) <= 20000),
  -- [{ "id", "claim", "kind", "itemId", "itemTitle", "quote", "status": "open"|"added"|"dismissed" }]
  facts               jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(facts) = 'array'),
  origin              text NOT NULL CHECK (origin IN ('generated', 'edited')),
  -- The shelf items (switched on) the version was written from, and when the shelf last changed then.
  source_item_ids     uuid[] NOT NULL DEFAULT '{}',
  shelf_changed_at    timestamptz,
  model               text,
  cost_usd            numeric(10, 6),
  is_current          boolean NOT NULL DEFAULT true,
  created_by          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_workspace_id, version_number)
);

CREATE UNIQUE INDEX IF NOT EXISTS workspace_knowledge_briefs_one_current_uidx
  ON public.workspace_knowledge_briefs (client_workspace_id)
  WHERE is_current;

CREATE TABLE IF NOT EXISTS public.workspace_knowledge_brief_state (
  client_workspace_id uuid PRIMARY KEY REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  shelf_changed_at    timestamptz,
  build_started_at    timestamptz,
  build_error         text,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- Write a new current version atomically: one writer per workspace at a time, the next number, the
-- old current row demoted. `p_expected_version` (the version an editor started from) refuses a save
-- over a version that has moved since, so two people editing cannot silently overwrite each other.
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
  IF p_expected_version IS NOT NULL AND v_current IS DISTINCT FROM p_expected_version THEN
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

ALTER TABLE public.workspace_knowledge_briefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_knowledge_brief_state ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.workspace_knowledge_briefs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.workspace_knowledge_brief_state FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.workspace_knowledge_briefs TO service_role;
GRANT ALL ON public.workspace_knowledge_brief_state TO service_role;

REVOKE ALL ON FUNCTION public.save_knowledge_brief_version(uuid, text, jsonb, text, uuid[], timestamptz, text, numeric, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_knowledge_brief_version(uuid, text, jsonb, text, uuid[], timestamptz, text, numeric, uuid, integer) TO service_role;

COMMENT ON TABLE public.workspace_knowledge_briefs IS
  'ENG-1526 knowledge brief versions: what the client knows, written from their knowledge shelf. Every version kept; one current. Service-role only.';

COMMIT;
