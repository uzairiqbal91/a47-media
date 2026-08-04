-- ENG-39 · Workspace learning loop (SIMPLIFIED)
--
-- One table. One row per rule. Rejection → proposed rule → operator approve → agent prompt.
-- No separate signals table. No guideline json merge (prompt reads applied rules directly).
--
-- Apply status:
--   • Staging (tizwxetsanhgrwuzldim): applied 2026-07-26
--   • Production (cfsktcwxalknmohpuocg): HAND-RUN REQUIRED — this repo never auto-applies DDL.
--     Pre-check:  SELECT to_regclass('public.workspace_learning_rules');
--     Post-check: staff SELECT policy + service_role write; authenticated has SELECT only.
--
-- Review checklist:
--   • client_workspace_id scopes everything (no cross-client leak)
--   • status lifecycle: proposed → applied | dismissed | reverted
--   • origin_reason keeps the raw rejection for audit (no jsonb payload table)
--   • failure_signature dedupes proposed/applied rules per workspace
--
-- Idempotent (IF NOT EXISTS). If an earlier two-table draft was applied, drop those tables first.

BEGIN;

CREATE TABLE IF NOT EXISTS public.workspace_learning_rules (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  content_output_id   uuid REFERENCES public.content_outputs(id) ON DELETE SET NULL,
  status              text NOT NULL DEFAULT 'proposed'
                        CHECK (status IN ('proposed', 'applied', 'dismissed', 'reverted')),
  rule_text           text NOT NULL,
  origin_reason       text,
  failure_signature   text NOT NULL,
  created_by          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  resolved_by         uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  resolved_at         timestamptz
);

CREATE INDEX IF NOT EXISTS workspace_learning_rules_workspace_status_idx
  ON public.workspace_learning_rules (client_workspace_id, status);

CREATE INDEX IF NOT EXISTS workspace_learning_rules_workspace_signature_idx
  ON public.workspace_learning_rules (client_workspace_id, failure_signature)
  WHERE status IN ('proposed', 'applied');

-- ─── RLS (staff read; writes via service-role routes) ───

ALTER TABLE public.workspace_learning_rules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS workspace_learning_rules_staff_select ON public.workspace_learning_rules;
CREATE POLICY workspace_learning_rules_staff_select
  ON public.workspace_learning_rules FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

REVOKE ALL ON public.workspace_learning_rules FROM anon, authenticated;
GRANT SELECT ON public.workspace_learning_rules TO authenticated;

COMMENT ON TABLE public.workspace_learning_rules IS
  'Per-workspace learning rules (ENG-39). Rejection distills to proposed; operator approves to applied; agent prompt loads applied rows only.';

COMMENT ON COLUMN public.workspace_learning_rules.origin_reason IS
  'Raw operator rejection text that spawned this rule — audit trail without a separate signals table.';

COMMENT ON COLUMN public.workspace_learning_rules.failure_signature IS
  'Stable snake_case tag for dedup and recurrence checks (e.g. too_formal_tone).';

COMMIT;
