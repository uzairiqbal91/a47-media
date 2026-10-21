-- ENG-1526 (part B) — suggested Voice and Rules updates found in a client's knowledge shelf.
--
-- An AI pass compares the shelf with the client's Voice and Rules and proposes changes. NOTHING here
-- changes either document: a suggestion is applied only when a staff member accepts it, and then
-- through the same savers the Voice and Rules editors use (`knowledge-suggestions.ts`) — on a live
-- client an accepted Voice change is a held draft that still waits for the Voice review.
--
-- Service-role only: RLS on, no policies.

BEGIN;

CREATE TABLE IF NOT EXISTS public.workspace_knowledge_suggestions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  target              text NOT NULL CHECK (target IN ('voice', 'rules')),
  -- voice: the Voice passage to replace (word for word). rules: the Rules field key.
  voice_passage       text,
  field_key           text,
  -- voice: the replacement passage. rules: the line(s) or list entries to ADD (never a rewrite).
  proposed            jsonb NOT NULL,
  reason              text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  -- The shelf passage that prompted it, checked word for word against the item.
  evidence_quote      text NOT NULL,
  evidence_item_id    uuid REFERENCES public.workspace_knowledge_items(id) ON DELETE SET NULL,
  evidence_item_title text NOT NULL,
  status              text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'dismissed', 'stale')),
  decided_by          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at          timestamptz,
  created_by          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspace_knowledge_suggestions_shape_check CHECK (
    (target = 'voice' AND voice_passage IS NOT NULL AND field_key IS NULL)
    OR (target = 'rules' AND field_key IS NOT NULL AND voice_passage IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS workspace_knowledge_suggestions_workspace_idx
  ON public.workspace_knowledge_suggestions (client_workspace_id, created_at DESC);

ALTER TABLE public.workspace_knowledge_suggestions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.workspace_knowledge_suggestions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.workspace_knowledge_suggestions TO service_role;

COMMENT ON TABLE public.workspace_knowledge_suggestions IS
  'ENG-1526 suggested Voice/Rules updates from the knowledge shelf. Applied only when staff accept one, through the Voice and Rules savers. Service-role only.';

COMMIT;
