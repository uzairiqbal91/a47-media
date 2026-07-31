-- ENG-186: structured routing decision ledger for Mission Control agent traces.
-- Additive. Writes are service-role only; workspace owners/staff can SELECT for audit.

BEGIN;

CREATE TABLE public.agent_route_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id),
  task_id uuid REFERENCES public.agent_tasks(id) ON DELETE SET NULL,
  conversation_id uuid REFERENCES public.agent_conversations(id) ON DELETE SET NULL,
  tool_call_id text NOT NULL CHECK (length(btrim(tool_call_id)) > 0 AND length(tool_call_id) <= 500),
  decision_type text NOT NULL CHECK (length(btrim(decision_type)) > 0 AND length(decision_type) <= 100),
  selected_route text CHECK (
    selected_route IS NULL
    OR (length(btrim(selected_route)) > 0 AND length(selected_route) <= 100)
  ),
  candidate_routes jsonb NOT NULL DEFAULT '[]'::jsonb,
  reason_codes text[] NOT NULL DEFAULT '{}',
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  missing_information text[] NOT NULL DEFAULT '{}',
  needs_clarification boolean NOT NULL DEFAULT false,
  confidence numeric(4, 3) NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  rationale text NOT NULL CHECK (length(rationale) <= 2000),
  model_id text,
  prompt_version text NOT NULL CHECK (length(btrim(prompt_version)) > 0 AND length(prompt_version) <= 100),
  routing_policy_version text NOT NULL CHECK (length(btrim(routing_policy_version)) > 0 AND length(routing_policy_version) <= 100),
  decision_input jsonb NOT NULL DEFAULT '{}'::jsonb,
  outcome text CHECK (outcome IS NULL OR outcome IN ('succeeded', 'failed', 'route_mismatch')),
  outcome_route text,
  reviewer_label text CHECK (reviewer_label IS NULL OR length(reviewer_label) <= 200),
  latency_ms integer CHECK (latency_ms IS NULL OR latency_ms >= 0),
  input_tokens integer CHECK (input_tokens IS NULL OR input_tokens >= 0),
  output_tokens integer CHECK (output_tokens IS NULL OR output_tokens >= 0),
  cost_usd numeric(12, 6) CHECK (cost_usd IS NULL OR cost_usd >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  executed_at timestamptz,
  reviewed_at timestamptz,
  CHECK (
    (needs_clarification = true AND selected_route IS NULL)
    OR (needs_clarification = false AND selected_route IS NOT NULL)
  )
);

CREATE UNIQUE INDEX agent_route_decisions_task_tool_type_unique
  ON public.agent_route_decisions (task_id, tool_call_id, decision_type)
  WHERE task_id IS NOT NULL;

CREATE INDEX agent_route_decisions_workspace_created_idx
  ON public.agent_route_decisions (workspace_id, created_at DESC);

CREATE INDEX agent_route_decisions_conversation_idx
  ON public.agent_route_decisions (conversation_id)
  WHERE conversation_id IS NOT NULL;

ALTER TABLE public.agent_route_decisions ENABLE ROW LEVEL SECURITY;

CREATE POLICY agent_route_decisions_creator_or_staff_select
  ON public.agent_route_decisions FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = agent_route_decisions.workspace_id
         AND w.archived_at IS NULL
         AND (
           w.created_by = (SELECT auth.uid())
           OR public.is_staff((SELECT auth.uid()))
         )
    )
    AND (
      agent_route_decisions.task_id IS NULL
      OR EXISTS (SELECT 1 FROM public.agent_tasks t WHERE t.id = agent_route_decisions.task_id)
    )
  );

REVOKE ALL ON TABLE public.agent_route_decisions FROM anon, authenticated;
GRANT SELECT ON TABLE public.agent_route_decisions TO authenticated;
GRANT ALL ON TABLE public.agent_route_decisions TO service_role;

COMMENT ON TABLE public.agent_route_decisions IS
  'Structured routing decisions for Mission Control agent traces (ENG-186). Stores application-level rationale and evidence only — never chain-of-thought.';

COMMIT;
