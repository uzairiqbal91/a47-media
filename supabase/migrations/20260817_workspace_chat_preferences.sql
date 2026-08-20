-- ENG-320 · Workspace chat preferences (explicit remember prototype)
--
-- Separate from workspace_learning_rules (ENG-39, rejection → approve) and
-- platform_learning_signals (ENG-187, staff-only craft store). This table is
-- how a desk says "from now on, do X" in chat.
--
-- Apply status:
--   • This repo never auto-applies DDL. HAND-RUN REQUIRED on staging/prod.
--     Pre-check:  SELECT to_regclass('public.workspace_chat_preferences');
--     Post-check: staff SELECT policy; authenticated has SELECT only; writes
--     go through service-role routes / the nap workflow.
--
-- Idempotent (IF NOT EXISTS).

BEGIN;

CREATE TABLE IF NOT EXISTS public.workspace_chat_preferences (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  conversation_id     uuid REFERENCES public.agent_conversations(id) ON DELETE SET NULL,
  rule_text           text NOT NULL,
  signature           text NOT NULL,
  source              text NOT NULL DEFAULT 'explicit'
                        CHECK (source IN ('explicit', 'dreamed', 'elicited')),
  created_by          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspace_chat_preferences_workspace_signature_key
    UNIQUE (client_workspace_id, signature)
);

CREATE INDEX IF NOT EXISTS workspace_chat_preferences_workspace_created_idx
  ON public.workspace_chat_preferences (client_workspace_id, created_at DESC);

ALTER TABLE public.workspace_chat_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS workspace_chat_preferences_staff_select ON public.workspace_chat_preferences;
CREATE POLICY workspace_chat_preferences_staff_select
  ON public.workspace_chat_preferences FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

REVOKE ALL ON public.workspace_chat_preferences FROM anon, authenticated;
GRANT SELECT ON public.workspace_chat_preferences TO authenticated;

COMMENT ON TABLE public.workspace_chat_preferences IS
  'Per-workspace chat preferences (ENG-320). Explicit remember/always/never distill; agent prompt loads these. Not House Lens. Not learned rules.';

COMMENT ON COLUMN public.workspace_chat_preferences.signature IS
  'Stable snake_case tag for dedup (e.g. default_format_linkedin).';

COMMENT ON COLUMN public.workspace_chat_preferences.source IS
  'explicit = operator said remember; dreamed/elicited reserved for ENG-321.';

COMMIT;
