-- ENG-19: production WorkflowAgent persistence, authorization, capacity and effect ledger.
-- Additive through the maintenance-window rollback. The security, billing uniqueness and
-- effect-ledger hardening in this file are intentionally retained after an application rollback.

BEGIN;

-- ---------------------------------------------------------------------------
-- Durable public product state
-- ---------------------------------------------------------------------------

ALTER TABLE public.agent_tasks
  ADD COLUMN IF NOT EXISTS runtime text,
  ADD COLUMN IF NOT EXISTS runtime_version integer,
  ADD COLUMN IF NOT EXISTS client_request_id uuid,
  ADD COLUMN IF NOT EXISTS status_reason text,
  ADD COLUMN IF NOT EXISTS current_stage text,
  ADD COLUMN IF NOT EXISTS wait_sequence integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS workflow_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS waiting_at timestamptz,
  ADD COLUMN IF NOT EXISTS finished_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_requested_by uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS cancel_reason text,
  ADD COLUMN IF NOT EXISTS last_error_code text,
  ADD COLUMN IF NOT EXISTS last_error_message text,
  ADD COLUMN IF NOT EXISTS error_id uuid,
  ADD COLUMN IF NOT EXISTS reconciliation_reason text,
  ADD COLUMN IF NOT EXISTS last_reconciled_at timestamptz;

ALTER TABLE public.agent_messages
  ADD COLUMN IF NOT EXISTS task_id uuid REFERENCES public.agent_tasks(id),
  ADD COLUMN IF NOT EXISTS event_key text,
  ADD COLUMN IF NOT EXISTS tool_call_id text,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.agent_conversations
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

-- Keep legacy states valid during the maintenance window while making the production runtime
-- states representable. Runtime-specific constraints prevent new WorkflowAgent rows from using
-- legacy states without rewriting old rows before cutover.
ALTER TABLE public.agent_tasks DROP CONSTRAINT IF EXISTS agent_tasks_status_check;
ALTER TABLE public.agent_tasks
  ADD CONSTRAINT agent_tasks_status_check CHECK (
    status IN (
      'pending','processing','executing','paused',
      'queued','dispatching','running','waiting','cancelling',
      'completed','failed','cancelled','needs_reconciliation'
    )
  ),
  ADD CONSTRAINT agent_tasks_workflow_runtime_check CHECK (
    runtime IS NULL OR runtime = 'workflow-agent-v1'
  ),
  ADD CONSTRAINT agent_tasks_runtime_version_check CHECK (
    runtime IS NULL OR (runtime_version IS NOT NULL AND runtime_version > 0)
  ),
  ADD CONSTRAINT agent_tasks_workflow_status_check CHECK (
    runtime IS DISTINCT FROM 'workflow-agent-v1'
    OR status IN (
      'queued','dispatching','running','waiting','cancelling',
      'completed','failed','cancelled','needs_reconciliation'
    )
  ),
  ADD CONSTRAINT agent_tasks_wait_reason_check CHECK (
    (status = 'waiting' AND status_reason IS NOT NULL
      AND status_reason IN ('approval','external_job','user_input'))
    OR (status <> 'waiting' AND status_reason IS NULL)
  ),
  ADD CONSTRAINT agent_tasks_wait_sequence_check CHECK (wait_sequence >= 0);

CREATE UNIQUE INDEX agent_messages_task_event_key_unique
  ON public.agent_messages(task_id, event_key) WHERE task_id IS NOT NULL;
CREATE UNIQUE INDEX agent_tasks_client_request_unique
  ON public.agent_tasks(workspace_id, triggered_by, client_request_id)
  WHERE runtime = 'workflow-agent-v1' AND client_request_id IS NOT NULL;
CREATE UNIQUE INDEX agent_tasks_one_nonterminal_conversation
  ON public.agent_tasks(conversation_id)
  WHERE runtime = 'workflow-agent-v1'
    AND status IN ('queued','dispatching','running','waiting','cancelling','needs_reconciliation');

CREATE TABLE public.agent_approval_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id),
  task_id uuid NOT NULL REFERENCES public.agent_tasks(id) ON DELETE CASCADE,
  tool_call_id text NOT NULL,
  action_type text NOT NULL,
  safe_summary text NOT NULL,
  action_hash text NOT NULL,
  resource_versions jsonb NOT NULL DEFAULT '{}'::jsonb,
  platform text,
  account_id text,
  quoted_max_credits integer NOT NULL DEFAULT 0 CHECK (quoted_max_credits >= 0),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected','expired')),
  requested_by uuid NOT NULL REFERENCES auth.users(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  decided_by uuid REFERENCES auth.users(id),
  decided_at timestamptz,
  decision_comment text,
  hook_resumed_at timestamptz,
  resume_attempts integer NOT NULL DEFAULT 0 CHECK (resume_attempts >= 0),
  last_resume_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(task_id, tool_call_id),
  CHECK (expires_at > requested_at),
  CHECK (
    (status = 'pending' AND decided_by IS NULL AND decided_at IS NULL)
    OR (status IN ('approved','rejected') AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
    OR status = 'expired'
  )
);

CREATE TABLE public.agent_task_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id),
  task_id uuid NOT NULL REFERENCES public.agent_tasks(id) ON DELETE CASCADE,
  event_key text NOT NULL,
  event_type text NOT NULL,
  tool_call_id text,
  approval_id uuid REFERENCES public.agent_approval_requests(id) ON DELETE SET NULL,
  effect_id uuid,
  provider_external_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(task_id, event_key)
);

CREATE TABLE public.agent_task_inputs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id),
  task_id uuid NOT NULL REFERENCES public.agent_tasks(id) ON DELETE CASCADE,
  wait_sequence integer NOT NULL CHECK (wait_sequence > 0),
  client_request_id uuid NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES auth.users(id),
  content jsonb NOT NULL,
  hook_resumed_at timestamptz,
  resume_attempts integer NOT NULL DEFAULT 0 CHECK (resume_attempts >= 0),
  last_resume_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(task_id, wait_sequence)
);

-- One row per actively computing task. The workspace row lock inside the acquire RPC serializes
-- count-and-insert, so the hard limit cannot be bypassed by parallel workers.
CREATE TABLE public.agent_workspace_compute_slots (
  workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES public.agent_tasks(id) ON DELETE CASCADE,
  claim_owner text NOT NULL,
  lease_expires_at timestamptz NOT NULL,
  acquired_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, task_id),
  UNIQUE(task_id)
);
CREATE INDEX agent_workspace_compute_slots_expiry_idx
  ON public.agent_workspace_compute_slots(workspace_id, lease_expires_at);

-- ---------------------------------------------------------------------------
-- Private parent/child external-effect ledger
-- ---------------------------------------------------------------------------

CREATE TABLE agent_runtime.effects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.agent_tasks(id),
  tool_call_id text NOT NULL,
  workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id),
  conversation_id uuid REFERENCES public.agent_conversations(id),
  actor_user_id uuid NOT NULL REFERENCES auth.users(id),
  tool_name text NOT NULL,
  tool_version integer NOT NULL CHECK (tool_version > 0),
  canonical_args_hash text NOT NULL,
  operation_plan text[],
  private_args jsonb,
  state text NOT NULL CHECK (
    state IN ('pending','claimed','submitted','succeeded','failed','indeterminate','cancel_requested','cancelled')
  ),
  claim_owner text,
  claim_token uuid,
  lease_expires_at timestamptz,
  claim_attempts integer NOT NULL DEFAULT 0 CHECK (claim_attempts >= 0),
  submit_attempts integer NOT NULL DEFAULT 0 CHECK (submit_attempts >= 0),
  cancel_attempts integer NOT NULL DEFAULT 0 CHECK (cancel_attempts >= 0),
  reconcile_attempts integer NOT NULL DEFAULT 0 CHECK (reconcile_attempts >= 0),
  provider_idempotency_key text NOT NULL,
  provider_external_id text,
  quoted_credits integer NOT NULL DEFAULT 0 CHECK (quoted_credits >= 0),
  deducted_credits integer NOT NULL DEFAULT 0 CHECK (deducted_credits >= 0),
  refunded_credits integer NOT NULL DEFAULT 0 CHECK (refunded_credits >= 0),
  settled_credits integer NOT NULL DEFAULT 0 CHECK (settled_credits >= 0),
  safe_result jsonb,
  safe_error jsonb,
  error_id uuid,
  determinism_error_id uuid,
  submission_started_at timestamptz,
  submitted_at timestamptz,
  completed_at timestamptz,
  cancel_requested_at timestamptz,
  reconciled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(task_id, tool_call_id),
  UNIQUE(provider_idempotency_key),
  CHECK (refunded_credits <= deducted_credits)
);

CREATE TABLE agent_runtime.effect_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  effect_id uuid NOT NULL REFERENCES agent_runtime.effects(id) ON DELETE CASCADE,
  operation_key text NOT NULL,
  state text NOT NULL CHECK (
    state IN ('pending','claimed','submitted','succeeded','failed','indeterminate','cancel_requested','cancelled')
  ),
  claim_token uuid,
  claim_attempts integer NOT NULL DEFAULT 0 CHECK (claim_attempts >= 0),
  external_id text,
  safe_result jsonb,
  safe_error jsonb,
  lease_expires_at timestamptz,
  submission_started_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(effect_id, operation_key)
);

CREATE INDEX agent_effects_task_state_idx ON agent_runtime.effects(task_id, state);
CREATE INDEX agent_effects_reconcile_idx ON agent_runtime.effects(state, lease_expires_at)
  WHERE state IN ('claimed','submitted','indeterminate','cancel_requested');

-- ---------------------------------------------------------------------------
-- Atomic task lifecycle RPCs
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_agent_turn(
  p_workspace_id uuid,
  p_conversation_id uuid,
  p_actor_user_id uuid,
  p_client_request_id uuid,
  p_instruction text
)
RETURNS TABLE(task_id uuid, conversation_id uuid, message_id uuid, created boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_workspace public.client_workspaces%ROWTYPE;
  v_conversation public.agent_conversations%ROWTYPE;
  v_task_id uuid;
  v_conversation_id uuid;
  v_message_id uuid;
BEGIN
  IF p_client_request_id IS NULL THEN
    RAISE EXCEPTION 'client_request_id is required' USING ERRCODE = '22004';
  END IF;
  IF p_instruction IS NULL OR length(btrim(p_instruction)) = 0 OR length(p_instruction) > 10000 THEN
    RAISE EXCEPTION 'instruction must contain 1 to 10000 characters' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_workspace
    FROM public.client_workspaces
   WHERE id = p_workspace_id
   FOR UPDATE;
  IF NOT FOUND OR v_workspace.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'workspace not found' USING ERRCODE = '42501';
  END IF;
  IF v_workspace.created_by IS DISTINCT FROM p_actor_user_id
     AND NOT public.is_staff(p_actor_user_id) THEN
    RAISE EXCEPTION 'workspace access denied' USING ERRCODE = '42501';
  END IF;

  IF p_conversation_id IS NOT NULL THEN
    SELECT * INTO v_conversation
      FROM public.agent_conversations
     WHERE id = p_conversation_id AND workspace_id = p_workspace_id
     FOR UPDATE;
    IF NOT FOUND OR v_conversation.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'conversation not found' USING ERRCODE = '42501';
    END IF;
    IF v_conversation.started_by IS NOT NULL
       AND v_conversation.started_by IS DISTINCT FROM p_actor_user_id THEN
      RAISE EXCEPTION 'only the conversation starter may append a turn' USING ERRCODE = '42501';
    END IF;
    v_conversation_id := v_conversation.id;
  END IF;

  SELECT t.id, t.conversation_id, m.id INTO v_task_id, v_conversation_id, v_message_id
    FROM public.agent_tasks t
    JOIN public.agent_messages m
      ON m.task_id = t.id AND m.event_key = 'user:initial'
   WHERE t.workspace_id = p_workspace_id
     AND t.triggered_by = p_actor_user_id
     AND t.client_request_id = p_client_request_id;
  IF FOUND THEN
    IF p_conversation_id IS NOT NULL
       AND v_conversation_id IS DISTINCT FROM p_conversation_id THEN
      RAISE EXCEPTION 'client request is already bound to another conversation'
        USING ERRCODE = '23514';
    END IF;
    RETURN QUERY SELECT v_task_id, v_conversation_id, v_message_id, false;
    RETURN;
  END IF;

  v_conversation_id := p_conversation_id;
  IF p_conversation_id IS NULL THEN
    INSERT INTO public.agent_conversations(workspace_id, started_by)
    VALUES (p_workspace_id, p_actor_user_id)
    RETURNING id INTO v_conversation_id;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.agent_tasks t
     WHERE t.conversation_id = v_conversation_id
       AND t.runtime = 'workflow-agent-v1'
       AND t.status IN ('queued','dispatching','running','waiting','cancelling','needs_reconciliation')
  ) THEN
    RAISE EXCEPTION 'conversation already has a nonterminal task' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.agent_tasks (
    workspace_id, triggered_by, trigger_type, conversation_id, status, task_type,
    input, runtime, runtime_version, client_request_id, current_stage
  ) VALUES (
    p_workspace_id, p_actor_user_id, 'chat', v_conversation_id, 'queued', 'agent_turn',
    jsonb_build_object('message', p_instruction), 'workflow-agent-v1', 1,
    p_client_request_id, 'queued'
  ) RETURNING id INTO v_task_id;

  INSERT INTO public.agent_messages (
    conversation_id, workspace_id, role, content, sender_id,
    task_id, event_key, metadata
  ) VALUES (
    v_conversation_id, p_workspace_id, 'user', p_instruction, p_actor_user_id,
    v_task_id, 'user:initial', jsonb_build_object('clientRequestId', p_client_request_id)
  ) RETURNING id INTO v_message_id;

  INSERT INTO public.agent_task_events(workspace_id, task_id, event_key, event_type)
  VALUES (p_workspace_id, v_task_id, 'task:created', 'task_created');

  RETURN QUERY SELECT v_task_id, v_conversation_id, v_message_id, true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.bind_agent_workflow_run(p_task_id uuid, p_external_run_id text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE v_task public.agent_tasks%ROWTYPE;
BEGIN
  IF p_external_run_id IS NULL OR length(btrim(p_external_run_id)) = 0 THEN
    RAISE EXCEPTION 'external_run_id is required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_task FROM public.agent_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND OR v_task.runtime IS DISTINCT FROM 'workflow-agent-v1' THEN
    RAISE EXCEPTION 'workflow task not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_task.external_run_id = p_external_run_id THEN RETURN true; END IF;
  IF v_task.external_run_id IS NOT NULL THEN RETURN false; END IF;
  IF v_task.status NOT IN ('queued','dispatching') THEN
    RAISE EXCEPTION 'task is not bindable from status %', v_task.status USING ERRCODE = '23514';
  END IF;
  UPDATE public.agent_tasks
     SET external_run_id = p_external_run_id,
         status = 'dispatching', current_stage = 'workflow_bound',
         workflow_started_at = COALESCE(workflow_started_at, now()), updated_at = now()
   WHERE id = p_task_id AND external_run_id IS NULL;
  RETURN FOUND;
END;
$function$;

CREATE OR REPLACE FUNCTION public.acquire_agent_compute_slot(
  p_task_id uuid,
  p_claim_owner text,
  p_lease_seconds integer DEFAULT 120
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE v_workspace_id uuid; v_task public.agent_tasks%ROWTYPE;
BEGIN
  IF p_claim_owner IS NULL OR length(btrim(p_claim_owner)) = 0
     OR p_lease_seconds < 1 OR p_lease_seconds > 3600 THEN
    RAISE EXCEPTION 'invalid compute-slot claim' USING ERRCODE = '22023';
  END IF;
  SELECT workspace_id INTO v_workspace_id FROM public.agent_tasks WHERE id = p_task_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'task not found' USING ERRCODE = 'P0002'; END IF;
  PERFORM 1 FROM public.client_workspaces WHERE id = v_workspace_id FOR UPDATE;
  SELECT * INTO v_task FROM public.agent_tasks WHERE id = p_task_id FOR UPDATE;
  IF v_task.runtime IS DISTINCT FROM 'workflow-agent-v1'
     OR v_task.status NOT IN ('queued','dispatching','running','waiting') THEN
    RAISE EXCEPTION 'task cannot acquire compute from status %', v_task.status USING ERRCODE = '23514';
  END IF;

  DELETE FROM public.agent_workspace_compute_slots
   WHERE workspace_id = v_workspace_id AND lease_expires_at <= now();
  IF EXISTS (
    SELECT 1 FROM public.agent_workspace_compute_slots
     WHERE task_id = p_task_id AND claim_owner = p_claim_owner
  ) THEN
    UPDATE public.agent_workspace_compute_slots
       SET lease_expires_at = now() + make_interval(secs => p_lease_seconds), updated_at = now()
     WHERE task_id = p_task_id AND claim_owner = p_claim_owner;
    RETURN true;
  END IF;
  IF (SELECT count(*) FROM public.agent_workspace_compute_slots
       WHERE workspace_id = v_workspace_id AND lease_expires_at > now()) >= 3 THEN
    RETURN false;
  END IF;
  INSERT INTO public.agent_workspace_compute_slots(
    workspace_id, task_id, claim_owner, lease_expires_at
  ) VALUES (
    v_workspace_id, p_task_id, p_claim_owner, now() + make_interval(secs => p_lease_seconds)
  );
  UPDATE public.agent_tasks
     SET status = 'running', status_reason = NULL,
         current_stage = CASE WHEN status = 'waiting' THEN 'resumed' ELSE 'running' END,
         started_at = COALESCE(started_at, now()), updated_at = now()
   WHERE id = p_task_id;
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.release_agent_compute_slot(
  p_task_id uuid,
  p_claim_owner text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE v_workspace_id uuid;
BEGIN
  SELECT workspace_id INTO v_workspace_id FROM public.agent_tasks WHERE id = p_task_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'task not found' USING ERRCODE = 'P0002'; END IF;
  PERFORM 1 FROM public.client_workspaces WHERE id = v_workspace_id FOR UPDATE;
  PERFORM 1 FROM public.agent_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'task not found' USING ERRCODE = 'P0002'; END IF;
  DELETE FROM public.agent_workspace_compute_slots
   WHERE task_id = p_task_id AND claim_owner = p_claim_owner;
  RETURN FOUND;
END;
$function$;

CREATE OR REPLACE FUNCTION public.begin_agent_wait(
  p_task_id uuid,
  p_expected_status text,
  p_status_reason text,
  p_current_stage text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE v_workspace_id uuid; v_task public.agent_tasks%ROWTYPE; v_sequence integer;
BEGIN
  IF p_status_reason NOT IN ('approval','external_job','user_input') THEN
    RAISE EXCEPTION 'invalid wait reason' USING ERRCODE = '22023';
  END IF;
  SELECT workspace_id INTO v_workspace_id FROM public.agent_tasks WHERE id = p_task_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'task not found' USING ERRCODE = 'P0002'; END IF;
  PERFORM 1 FROM public.client_workspaces WHERE id = v_workspace_id FOR UPDATE;
  SELECT * INTO v_task FROM public.agent_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'task not found' USING ERRCODE = 'P0002'; END IF;
  IF v_task.status IS DISTINCT FROM p_expected_status OR v_task.status NOT IN ('dispatching','running') THEN
    RAISE EXCEPTION 'task state mismatch: expected %, found %', p_expected_status, v_task.status
      USING ERRCODE = '40001';
  END IF;
  DELETE FROM public.agent_workspace_compute_slots WHERE task_id = p_task_id;
  UPDATE public.agent_tasks
     SET status = 'waiting', status_reason = p_status_reason,
         current_stage = p_current_stage, wait_sequence = wait_sequence + 1,
         waiting_at = now(), updated_at = now()
   WHERE id = p_task_id
   RETURNING wait_sequence INTO v_sequence;
  RETURN v_sequence;
END;
$function$;

CREATE OR REPLACE FUNCTION public.request_agent_cancellation(
  p_task_id uuid,
  p_requested_by uuid,
  p_reason text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE v_workspace_id uuid; v_task public.agent_tasks%ROWTYPE; v_created_by uuid;
BEGIN
  SELECT workspace_id INTO v_workspace_id FROM public.agent_tasks WHERE id = p_task_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'task not found' USING ERRCODE = 'P0002'; END IF;
  SELECT created_by INTO v_created_by FROM public.client_workspaces WHERE id = v_workspace_id FOR UPDATE;
  SELECT * INTO v_task FROM public.agent_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'task not found' USING ERRCODE = 'P0002'; END IF;
  IF v_created_by IS DISTINCT FROM p_requested_by AND NOT public.is_staff(p_requested_by) THEN
    RAISE EXCEPTION 'workspace access denied' USING ERRCODE = '42501';
  END IF;
  IF v_task.status = 'cancelling' THEN RETURN false; END IF;
  IF v_task.status NOT IN ('queued','dispatching','running','waiting','needs_reconciliation') THEN
    RAISE EXCEPTION 'task is not cancellable from status %', v_task.status USING ERRCODE = '23514';
  END IF;
  UPDATE public.agent_tasks
     SET status = 'cancelling', current_stage = 'cancelling',
         cancel_requested_at = now(), cancel_requested_by = p_requested_by,
         cancel_reason = p_reason, updated_at = now()
   WHERE id = p_task_id;
  DELETE FROM public.agent_workspace_compute_slots WHERE task_id = p_task_id;
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.mark_agent_task_terminal(
  p_task_id uuid,
  p_terminal_status text,
  p_output jsonb DEFAULT NULL,
  p_error_code text DEFAULT NULL,
  p_error_message text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE v_workspace_id uuid; v_task public.agent_tasks%ROWTYPE;
BEGIN
  IF p_terminal_status NOT IN ('completed','failed','cancelled') THEN
    RAISE EXCEPTION 'invalid terminal task status' USING ERRCODE = '22023';
  END IF;
  IF (p_output IS NOT NULL AND octet_length(p_output::text) > 65536)
     OR (p_error_code IS NOT NULL AND length(p_error_code) > 128)
     OR (p_error_message IS NOT NULL AND length(p_error_message) > 1000) THEN
    RAISE EXCEPTION 'terminal task payload exceeds safe bounds' USING ERRCODE = '22023';
  END IF;

  SELECT workspace_id INTO v_workspace_id FROM public.agent_tasks WHERE id = p_task_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'task not found' USING ERRCODE = 'P0002'; END IF;
  PERFORM 1 FROM public.client_workspaces WHERE id = v_workspace_id FOR UPDATE;
  SELECT * INTO v_task FROM public.agent_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND OR v_task.runtime IS DISTINCT FROM 'workflow-agent-v1' THEN
    RAISE EXCEPTION 'workflow task not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_task.status IN ('completed','failed','cancelled') THEN RETURN false; END IF;
  IF v_task.status NOT IN ('queued','dispatching','running','waiting','cancelling','needs_reconciliation') THEN
    RAISE EXCEPTION 'task is not terminalizable from status %', v_task.status USING ERRCODE = '23514';
  END IF;

  UPDATE public.agent_tasks
     SET status = p_terminal_status,
         status_reason = NULL,
         current_stage = p_terminal_status,
         output = COALESCE(p_output, output),
         last_error_code = p_error_code,
         last_error_message = p_error_message,
         error = p_error_message,
         finished_at = COALESCE(finished_at, now()),
         updated_at = now()
   WHERE id = p_task_id;
  DELETE FROM public.agent_workspace_compute_slots WHERE task_id = p_task_id;
  RETURN true;
END;
$function$;

-- Approval decisions are a single locked compare-and-set. Browser authorization and
-- separation-of-duties checks happen before this service-only boundary; this function makes the
-- persisted approval identity, expiry and decision atomic under database time.
CREATE OR REPLACE FUNCTION public.decide_agent_approval(
  p_approval_id uuid,
  p_workspace_id uuid,
  p_task_id uuid,
  p_tool_call_id text,
  p_decided_by uuid,
  p_decision text,
  p_action_hash text,
  p_comment text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_task public.agent_tasks%ROWTYPE;
  v_approval public.agent_approval_requests%ROWTYPE;
BEGIN
  IF p_decision NOT IN ('approved','rejected')
     OR p_tool_call_id IS NULL OR length(btrim(p_tool_call_id)) = 0 OR length(p_tool_call_id) > 200
     OR p_action_hash IS NULL OR length(btrim(p_action_hash)) = 0 OR length(p_action_hash) > 200
     OR (p_comment IS NOT NULL AND length(p_comment) > 1000) THEN
    RAISE EXCEPTION 'invalid approval decision' USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public.client_workspaces WHERE id = p_workspace_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'workspace not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_task FROM public.agent_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND OR v_task.runtime IS DISTINCT FROM 'workflow-agent-v1'
     OR v_task.workspace_id IS DISTINCT FROM p_workspace_id THEN
    RAISE EXCEPTION 'workflow task identity mismatch' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_approval
    FROM public.agent_approval_requests
   WHERE id = p_approval_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'approval not found' USING ERRCODE = 'P0002'; END IF;
  IF v_approval.workspace_id IS DISTINCT FROM p_workspace_id
     OR v_approval.task_id IS DISTINCT FROM p_task_id
     OR v_approval.tool_call_id IS DISTINCT FROM p_tool_call_id THEN
    RAISE EXCEPTION 'approval identity mismatch' USING ERRCODE = '42501';
  END IF;
  IF v_approval.action_hash IS DISTINCT FROM p_action_hash THEN
    RAISE EXCEPTION 'approval action hash does not match' USING ERRCODE = '23514';
  END IF;

  IF v_approval.status <> 'pending' THEN
    IF v_approval.status = p_decision
       AND v_approval.decided_by IS NOT DISTINCT FROM p_decided_by
       AND v_approval.decision_comment IS NOT DISTINCT FROM p_comment THEN
      RETURN to_jsonb(v_approval);
    END IF;
    RAISE EXCEPTION 'approval decision conflicts with committed decision'
      USING ERRCODE = '40001';
  END IF;
  IF v_task.status IS DISTINCT FROM 'waiting'
     OR v_task.status_reason IS DISTINCT FROM 'approval' THEN
    RAISE EXCEPTION 'task is not waiting for approval' USING ERRCODE = '40001';
  END IF;
  IF v_approval.expires_at <= now() THEN
    RAISE EXCEPTION 'approval has expired' USING ERRCODE = '55000';
  END IF;

  UPDATE public.agent_approval_requests
     SET status = p_decision,
         decided_by = p_decided_by,
         decided_at = now(),
         decision_comment = p_comment,
         updated_at = now()
   WHERE id = p_approval_id AND status = 'pending'
   RETURNING * INTO v_approval;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'approval changed concurrently' USING ERRCODE = '40001';
  END IF;
  RETURN to_jsonb(v_approval);
END;
$function$;

-- A task lock serializes consumption and the unique (task_id, wait_sequence) key is the final
-- invariant. A committed request can replay, but another request can never replace its content.
CREATE OR REPLACE FUNCTION public.record_agent_task_input(
  p_workspace_id uuid,
  p_task_id uuid,
  p_actor_user_id uuid,
  p_client_request_id uuid,
  p_wait_sequence integer,
  p_content jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_task public.agent_tasks%ROWTYPE;
  v_conversation public.agent_conversations%ROWTYPE;
  v_input public.agent_task_inputs%ROWTYPE;
BEGIN
  IF p_client_request_id IS NULL OR p_wait_sequence < 1 OR p_content IS NULL
     OR jsonb_typeof(p_content) IS DISTINCT FROM 'object'
     OR octet_length(p_content::text) > 16384 THEN
    RAISE EXCEPTION 'invalid task input' USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public.client_workspaces WHERE id = p_workspace_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'workspace not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_task FROM public.agent_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND OR v_task.runtime IS DISTINCT FROM 'workflow-agent-v1'
     OR v_task.workspace_id IS DISTINCT FROM p_workspace_id THEN
    RAISE EXCEPTION 'workflow task identity mismatch' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_conversation
    FROM public.agent_conversations
   WHERE id = v_task.conversation_id;
  IF NOT FOUND OR v_conversation.archived_at IS NOT NULL
     OR v_conversation.started_by IS DISTINCT FROM p_actor_user_id THEN
    RAISE EXCEPTION 'only the conversation starter may provide input' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_input
    FROM public.agent_task_inputs
   WHERE task_id = p_task_id AND wait_sequence = p_wait_sequence
   FOR UPDATE;
  IF FOUND THEN
    IF v_input.client_request_id = p_client_request_id
       AND v_input.actor_user_id = p_actor_user_id
       AND v_input.content = p_content THEN
      RETURN to_jsonb(v_input);
    END IF;
    RAISE EXCEPTION 'task input wait has already been consumed' USING ERRCODE = '40001';
  END IF;

  IF v_task.status IS DISTINCT FROM 'waiting'
     OR v_task.status_reason IS DISTINCT FROM 'user_input'
     OR v_task.wait_sequence IS DISTINCT FROM p_wait_sequence THEN
    RAISE EXCEPTION 'task input wait sequence is stale' USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.agent_task_inputs(
    workspace_id, task_id, wait_sequence, client_request_id, actor_user_id, content
  ) VALUES (
    p_workspace_id, p_task_id, p_wait_sequence, p_client_request_id, p_actor_user_id, p_content
  ) RETURNING * INTO v_input;
  RETURN to_jsonb(v_input);
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_agent_approval_resume_attempt(
  p_approval_id uuid,
  p_succeeded boolean,
  p_last_resume_error text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE v_approval public.agent_approval_requests%ROWTYPE;
BEGIN
  IF p_succeeded IS NULL OR (p_last_resume_error IS NOT NULL AND length(p_last_resume_error) > 1000) THEN
    RAISE EXCEPTION 'invalid approval resume result' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_approval FROM public.agent_approval_requests
   WHERE id = p_approval_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'approval not found' USING ERRCODE = 'P0002'; END IF;
  IF v_approval.status NOT IN ('approved','rejected','expired') THEN
    RAISE EXCEPTION 'approval has no committed outcome' USING ERRCODE = '23514';
  END IF;
  IF v_approval.hook_resumed_at IS NOT NULL THEN RETURN to_jsonb(v_approval); END IF;

  UPDATE public.agent_approval_requests
     SET resume_attempts = resume_attempts + 1,
         last_resume_error = CASE
           WHEN p_succeeded THEN NULL
           WHEN p_last_resume_error IS NULL THEN last_resume_error
           ELSE p_last_resume_error
         END,
         hook_resumed_at = CASE WHEN p_succeeded THEN now() ELSE hook_resumed_at END,
         updated_at = now()
   WHERE id = p_approval_id AND hook_resumed_at IS NULL
   RETURNING * INTO v_approval;
  RETURN to_jsonb(v_approval);
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_agent_input_resume_attempt(
  p_input_id uuid,
  p_succeeded boolean,
  p_last_resume_error text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE v_input public.agent_task_inputs%ROWTYPE;
BEGIN
  IF p_succeeded IS NULL OR (p_last_resume_error IS NOT NULL AND length(p_last_resume_error) > 1000) THEN
    RAISE EXCEPTION 'invalid input resume result' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_input FROM public.agent_task_inputs WHERE id = p_input_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'task input not found' USING ERRCODE = 'P0002'; END IF;
  IF v_input.hook_resumed_at IS NOT NULL THEN RETURN to_jsonb(v_input); END IF;

  UPDATE public.agent_task_inputs
     SET resume_attempts = resume_attempts + 1,
         last_resume_error = CASE
           WHEN p_succeeded THEN NULL
           WHEN p_last_resume_error IS NULL THEN last_resume_error
           ELSE p_last_resume_error
         END,
         hook_resumed_at = CASE WHEN p_succeeded THEN now() ELSE hook_resumed_at END,
         updated_at = now()
   WHERE id = p_input_id AND hook_resumed_at IS NULL
   RETURNING * INTO v_input;
  RETURN to_jsonb(v_input);
END;
$function$;

-- ---------------------------------------------------------------------------
-- Atomic private effect RPCs
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.claim_agent_effect(
  p_task_id uuid,
  p_tool_call_id text,
  p_tool_name text,
  p_tool_version integer,
  p_canonical_args_hash text,
  p_provider_idempotency_key text,
  p_claim_owner text,
  p_lease_seconds integer DEFAULT 120,
  p_private_args jsonb DEFAULT NULL,
  p_quoted_credits integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, agent_runtime
AS $function$
DECLARE v_task public.agent_tasks%ROWTYPE; v_effect agent_runtime.effects%ROWTYPE;
BEGIN
  IF p_tool_call_id IS NULL OR p_canonical_args_hash IS NULL OR p_claim_owner IS NULL
     OR p_tool_version < 1 OR p_lease_seconds < 1 OR p_lease_seconds > 3600
     OR p_quoted_credits < 0
     OR (p_private_args IS NOT NULL AND octet_length(p_private_args::text) > 65536) THEN
    RAISE EXCEPTION 'invalid effect claim' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_task FROM public.agent_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND OR v_task.runtime IS DISTINCT FROM 'workflow-agent-v1' THEN
    RAISE EXCEPTION 'workflow task not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_effect FROM agent_runtime.effects
   WHERE task_id = p_task_id AND tool_call_id = p_tool_call_id FOR UPDATE;
  IF FOUND THEN
    IF v_effect.canonical_args_hash IS DISTINCT FROM p_canonical_args_hash
       OR v_effect.tool_name IS DISTINCT FROM p_tool_name
       OR v_effect.tool_version IS DISTINCT FROM p_tool_version
       OR v_effect.provider_idempotency_key IS DISTINCT FROM p_provider_idempotency_key THEN
      UPDATE agent_runtime.effects
         SET determinism_error_id = COALESCE(determinism_error_id, gen_random_uuid()),
             updated_at = now()
       WHERE id = v_effect.id
       RETURNING * INTO v_effect;
      RETURN jsonb_build_object(
        'kind', 'determinism_violation',
        'effect_id', v_effect.id,
        'error_id', v_effect.determinism_error_id
      );
    END IF;
    IF v_effect.state = 'claimed' AND v_effect.lease_expires_at <= now()
       AND v_effect.submission_started_at IS NOT NULL THEN
      UPDATE agent_runtime.effects
         SET state = 'indeterminate', claim_token = NULL, lease_expires_at = NULL,
             safe_error = COALESCE(safe_error, '{"code":"SUBMISSION_OUTCOME_UNKNOWN"}'::jsonb),
             error_id = COALESCE(error_id, gen_random_uuid()), updated_at = now()
       WHERE id = v_effect.id RETURNING * INTO v_effect;
      RETURN (to_jsonb(v_effect) - 'operation_plan' - 'private_args' - 'claim_token')
        || jsonb_build_object('claim_outcome', 'terminal_failure');
    END IF;
    IF v_effect.state = 'pending'
       OR (v_effect.state = 'claimed' AND v_effect.lease_expires_at <= now()
           AND v_effect.submission_started_at IS NULL) THEN
      IF v_task.status IS DISTINCT FROM 'running' OR v_task.cancel_requested_at IS NOT NULL THEN
        RAISE EXCEPTION 'task cannot claim new effect work from status %', v_task.status
          USING ERRCODE = '23514';
      END IF;
      UPDATE agent_runtime.effects
         SET state = 'claimed', claim_owner = p_claim_owner,
             claim_token = gen_random_uuid(),
             lease_expires_at = now() + make_interval(secs => p_lease_seconds),
             claim_attempts = claim_attempts + 1, updated_at = now()
       WHERE id = v_effect.id RETURNING * INTO v_effect;
      RETURN (to_jsonb(v_effect) - 'operation_plan' - 'private_args')
        || jsonb_build_object('claim_outcome', 'claimed');
    END IF;
    RETURN (to_jsonb(v_effect) - 'operation_plan' - 'private_args' - 'claim_token') || jsonb_build_object(
      'claim_outcome', CASE
        WHEN v_effect.state = 'claimed' THEN 'observe_claimed'
        WHEN v_effect.state = 'succeeded' THEN 'replay_succeeded'
        WHEN v_effect.state IN ('submitted','cancel_requested') THEN 'observe_submitted'
        ELSE 'terminal_failure'
      END
    );
  END IF;

  IF v_task.status IS DISTINCT FROM 'running' OR v_task.cancel_requested_at IS NOT NULL THEN
    RAISE EXCEPTION 'task cannot claim new effect work from status %', v_task.status
      USING ERRCODE = '23514';
  END IF;
  INSERT INTO agent_runtime.effects(
    task_id, tool_call_id, workspace_id, conversation_id, actor_user_id,
    tool_name, tool_version, canonical_args_hash, private_args, state,
    claim_owner, claim_token, lease_expires_at, claim_attempts,
    provider_idempotency_key, quoted_credits
  ) VALUES (
    p_task_id, p_tool_call_id, v_task.workspace_id, v_task.conversation_id, v_task.triggered_by,
    p_tool_name, p_tool_version, p_canonical_args_hash, p_private_args, 'claimed',
    p_claim_owner, gen_random_uuid(), now() + make_interval(secs => p_lease_seconds), 1,
    p_provider_idempotency_key, p_quoted_credits
  ) RETURNING * INTO v_effect;
  RETURN (to_jsonb(v_effect) - 'operation_plan' - 'private_args')
    || jsonb_build_object('claim_outcome', 'claimed');
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_agent_effect_operation_command(
  p_task_id uuid,
  p_tool_call_id text,
  p_tool_name text,
  p_tool_version integer,
  p_canonical_args_hash text,
  p_provider_idempotency_key text,
  p_claim_owner text,
  p_operation_key text,
  p_operation_plan text[],
  p_prior_operation_keys text[] DEFAULT '{}'::text[],
  p_lease_seconds integer DEFAULT 120,
  p_private_args jsonb DEFAULT NULL,
  p_quoted_credits integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, agent_runtime
AS $function$
DECLARE
  v_task public.agent_tasks%ROWTYPE;
  v_effect agent_runtime.effects%ROWTYPE;
  v_operation agent_runtime.effect_operations%ROWTYPE;
  v_claim_token uuid;
  v_effect_created boolean := false;
  v_operation_index integer;
BEGIN
  IF p_tool_call_id IS NULL OR length(p_tool_call_id) = 0 OR length(p_tool_call_id) > 500
     OR p_tool_name IS NULL OR length(btrim(p_tool_name)) = 0
     OR p_tool_version < 1
     OR p_canonical_args_hash IS NULL OR length(p_canonical_args_hash) = 0
     OR p_provider_idempotency_key IS NULL OR length(p_provider_idempotency_key) = 0
     OR p_claim_owner IS NULL OR length(btrim(p_claim_owner)) = 0
     OR p_operation_key IS NULL OR length(btrim(p_operation_key)) = 0
     OR p_operation_plan IS NULL
     OR cardinality(p_operation_plan) = 0
     OR cardinality(p_operation_plan) > 100
     OR NOT p_operation_key = ANY(p_operation_plan)
     OR EXISTS (
       SELECT 1 FROM unnest(p_operation_plan) AS key
        WHERE key IS NULL OR length(btrim(key)) = 0 OR length(key) > 200
     )
     OR (SELECT count(*) FROM unnest(p_operation_plan))
        IS DISTINCT FROM (SELECT count(DISTINCT key) FROM unnest(p_operation_plan) AS key)
     OR p_prior_operation_keys IS NULL
     OR cardinality(p_prior_operation_keys) > 100
     OR p_operation_key = ANY(p_prior_operation_keys)
     OR EXISTS (
       SELECT 1 FROM unnest(p_prior_operation_keys) AS key
        WHERE key IS NULL OR length(btrim(key)) = 0
     )
     OR (SELECT count(*) FROM unnest(p_prior_operation_keys))
        IS DISTINCT FROM (SELECT count(DISTINCT key) FROM unnest(p_prior_operation_keys) AS key)
     OR p_lease_seconds < 1 OR p_lease_seconds > 3600
     OR p_quoted_credits < 0
     OR (p_private_args IS NOT NULL AND octet_length(p_private_args::text) > 65536) THEN
    RAISE EXCEPTION 'invalid effect operation command claim' USING ERRCODE = '22023';
  END IF;
  v_operation_index := array_position(p_operation_plan, p_operation_key);
  IF p_prior_operation_keys IS DISTINCT FROM (CASE
       WHEN v_operation_index = 1 THEN '{}'::text[]
       ELSE p_operation_plan[1:v_operation_index - 1]
     END) THEN
    RAISE EXCEPTION 'operation predecessors do not match the canonical plan'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_task FROM public.agent_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND OR v_task.runtime IS DISTINCT FROM 'workflow-agent-v1' THEN
    RAISE EXCEPTION 'workflow task not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_effect FROM agent_runtime.effects
   WHERE task_id = p_task_id AND tool_call_id = p_tool_call_id FOR UPDATE;
  IF FOUND THEN
    IF v_effect.canonical_args_hash IS DISTINCT FROM p_canonical_args_hash
       OR v_effect.tool_name IS DISTINCT FROM p_tool_name
       OR v_effect.tool_version IS DISTINCT FROM p_tool_version
       OR v_effect.operation_plan IS DISTINCT FROM p_operation_plan
       OR v_effect.provider_idempotency_key IS DISTINCT FROM p_provider_idempotency_key THEN
      UPDATE agent_runtime.effects
         SET determinism_error_id = COALESCE(determinism_error_id, gen_random_uuid()),
             updated_at = now()
       WHERE id = v_effect.id
       RETURNING * INTO v_effect;
      RETURN jsonb_build_object(
        'claim_outcome', 'determinism_violation',
        'effect_id', v_effect.id,
        'error_id', v_effect.determinism_error_id
      );
    END IF;
  ELSE
    IF v_task.status IS DISTINCT FROM 'running' OR v_task.cancel_requested_at IS NOT NULL THEN
      RAISE EXCEPTION 'task cannot claim new effect work from status %', v_task.status
        USING ERRCODE = '23514';
    END IF;
    v_claim_token := gen_random_uuid();
    INSERT INTO agent_runtime.effects(
      task_id, tool_call_id, workspace_id, conversation_id, actor_user_id,
      tool_name, tool_version, canonical_args_hash, operation_plan, private_args, state,
      claim_owner, claim_token, lease_expires_at, claim_attempts,
      provider_idempotency_key, quoted_credits
    ) VALUES (
      p_task_id, p_tool_call_id, v_task.workspace_id, v_task.conversation_id,
      v_task.triggered_by, p_tool_name, p_tool_version, p_canonical_args_hash,
      p_operation_plan, p_private_args, 'claimed', p_claim_owner, v_claim_token,
      now() + make_interval(secs => p_lease_seconds), 1,
      p_provider_idempotency_key, p_quoted_credits
    ) RETURNING * INTO v_effect;
    v_effect_created := true;
  END IF;

  SELECT * INTO v_operation FROM agent_runtime.effect_operations
   WHERE effect_id = v_effect.id AND operation_key = p_operation_key FOR UPDATE;
  IF FOUND THEN
    IF v_operation.state = 'claimed' AND v_operation.lease_expires_at <= now()
       AND v_operation.submission_started_at IS NOT NULL THEN
      UPDATE agent_runtime.effect_operations
         SET state = 'indeterminate', claim_token = NULL, lease_expires_at = NULL,
             safe_error = COALESCE(safe_error, '{"code":"SUBMISSION_OUTCOME_UNKNOWN"}'::jsonb),
             updated_at = now()
       WHERE id = v_operation.id RETURNING * INTO v_operation;
      RETURN jsonb_build_object(
        'claim_outcome', 'terminal_failure',
        'effect', to_jsonb(v_effect) - 'operation_plan' - 'private_args' - 'claim_token',
        'operation', to_jsonb(v_operation) - 'claim_token'
      );
    END IF;
    IF v_operation.state = 'claimed' AND v_operation.lease_expires_at > now() THEN
      RETURN jsonb_build_object(
        'claim_outcome', 'observe_claimed',
        'effect', to_jsonb(v_effect) - 'operation_plan' - 'private_args' - 'claim_token',
        'operation', to_jsonb(v_operation) - 'claim_token'
      );
    END IF;
    IF v_operation.state = 'succeeded' THEN
      RETURN jsonb_build_object(
        'claim_outcome', CASE
          WHEN v_effect.state IN ('claimed','succeeded') THEN 'replay_succeeded'
          ELSE 'terminal_failure'
        END,
        'effect', to_jsonb(v_effect) - 'operation_plan' - 'private_args' - 'claim_token',
        'operation', to_jsonb(v_operation) - 'claim_token'
      );
    END IF;
    IF v_operation.state IN ('submitted','cancel_requested') THEN
      RETURN jsonb_build_object(
        'claim_outcome', CASE
          WHEN v_effect.state IN ('claimed','submitted','cancel_requested') THEN 'observe_submitted'
          ELSE 'terminal_failure'
        END,
        'effect', to_jsonb(v_effect) - 'operation_plan' - 'private_args' - 'claim_token',
        'operation', to_jsonb(v_operation) - 'claim_token'
      );
    END IF;
    IF v_operation.state NOT IN ('pending','claimed') THEN
      RETURN jsonb_build_object(
        'claim_outcome', 'terminal_failure',
        'effect', to_jsonb(v_effect) - 'operation_plan' - 'private_args' - 'claim_token',
        'operation', to_jsonb(v_operation) - 'claim_token'
      );
    END IF;
  END IF;

  IF v_effect.state IS DISTINCT FROM 'claimed'
     OR v_task.status IS DISTINCT FROM 'running'
     OR v_task.cancel_requested_at IS NOT NULL THEN
    RAISE EXCEPTION 'task cannot claim a new effect operation' USING ERRCODE = '23514';
  END IF;
  IF NOT v_effect_created
     AND v_effect.submission_started_at IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM agent_runtime.effect_operations existing
        WHERE existing.effect_id = v_effect.id
     ) THEN
    IF v_effect.lease_expires_at <= now() THEN
      UPDATE agent_runtime.effects
         SET state = 'indeterminate', claim_token = NULL, lease_expires_at = NULL,
             safe_error = COALESCE(safe_error, '{"code":"SUBMISSION_OUTCOME_UNKNOWN"}'::jsonb),
             error_id = COALESCE(error_id, gen_random_uuid()), updated_at = now()
       WHERE id = v_effect.id RETURNING * INTO v_effect;
    END IF;
    RETURN jsonb_build_object(
      'claim_outcome', CASE
        WHEN v_effect.state = 'indeterminate' THEN 'terminal_failure'
        ELSE 'observe_claimed'
      END,
      'effect', to_jsonb(v_effect) - 'operation_plan' - 'private_args' - 'claim_token',
      'operation', jsonb_build_object(
        'id', gen_random_uuid(),
        'effect_id', v_effect.id,
        'operation_key', p_operation_key,
        'state', 'pending',
        'claim_attempts', 0,
        'external_id', NULL,
        'safe_result', NULL,
        'safe_error', NULL,
        'lease_expires_at', NULL,
        'submission_started_at', NULL,
        'created_at', now(),
        'updated_at', now()
      )
    );
  END IF;
  IF NOT v_effect_created
     AND NOT EXISTS (
       SELECT 1 FROM agent_runtime.effect_operations existing
        WHERE existing.effect_id = v_effect.id
     )
     AND v_effect.lease_expires_at > now() THEN
    RETURN jsonb_build_object(
      'claim_outcome', 'observe_claimed',
      'effect', to_jsonb(v_effect) - 'operation_plan' - 'private_args' - 'claim_token',
      'operation', jsonb_build_object(
        'id', gen_random_uuid(),
        'effect_id', v_effect.id,
        'operation_key', p_operation_key,
        'state', 'pending',
        'claim_attempts', 0,
        'external_id', NULL,
        'safe_result', NULL,
        'safe_error', NULL,
        'lease_expires_at', NULL,
        'submission_started_at', NULL,
        'created_at', now(),
        'updated_at', now()
      )
    );
  END IF;
  IF EXISTS (
    SELECT 1
      FROM unnest(p_prior_operation_keys) AS prior_key
      LEFT JOIN agent_runtime.effect_operations prior
        ON prior.effect_id = v_effect.id AND prior.operation_key = prior_key
     WHERE prior.id IS NULL OR prior.state IS DISTINCT FROM 'succeeded'
  ) THEN
    RAISE EXCEPTION 'prior effect operation is not succeeded' USING ERRCODE = '40001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM agent_runtime.effect_operations other
     WHERE other.effect_id = v_effect.id
       AND other.operation_key <> p_operation_key
       AND other.state IN ('claimed','submitted','indeterminate','cancel_requested')
  ) THEN
    RAISE EXCEPTION 'another effect operation is not terminal' USING ERRCODE = '40001';
  END IF;

  v_claim_token := gen_random_uuid();
  UPDATE agent_runtime.effects
     SET claim_owner = p_claim_owner,
         claim_token = v_claim_token,
         lease_expires_at = now() + make_interval(secs => p_lease_seconds),
         claim_attempts = claim_attempts + CASE WHEN v_effect_created THEN 0 ELSE 1 END,
         updated_at = now()
   WHERE id = v_effect.id
   RETURNING * INTO v_effect;

  IF FOUND AND v_operation.id IS NOT NULL THEN
    UPDATE agent_runtime.effect_operations
       SET state = 'claimed', claim_token = gen_random_uuid(),
           claim_attempts = claim_attempts + 1,
           lease_expires_at = now() + make_interval(secs => p_lease_seconds),
           updated_at = now()
     WHERE id = v_operation.id
     RETURNING * INTO v_operation;
  ELSE
    INSERT INTO agent_runtime.effect_operations(
      effect_id, operation_key, state, claim_token, claim_attempts, lease_expires_at
    ) VALUES (
      v_effect.id, p_operation_key, 'claimed', gen_random_uuid(), 1,
      now() + make_interval(secs => p_lease_seconds)
    ) RETURNING * INTO v_operation;
  END IF;

  RETURN jsonb_build_object(
    'claim_outcome', 'claimed',
    'effect', to_jsonb(v_effect) - 'operation_plan' - 'private_args',
    'operation', to_jsonb(v_operation)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.finalize_agent_effect_command(
  p_effect_id uuid,
  p_parent_claim_token uuid,
  p_safe_result jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, agent_runtime
AS $function$
DECLARE
  v_task_id uuid;
  v_effect agent_runtime.effects%ROWTYPE;
BEGIN
  IF p_safe_result IS NULL OR octet_length(p_safe_result::text) > 32768 THEN
    RAISE EXCEPTION 'invalid effect finalization' USING ERRCODE = '22023';
  END IF;

  SELECT task_id INTO v_task_id FROM agent_runtime.effects WHERE id = p_effect_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'effect not found' USING ERRCODE = 'P0002'; END IF;
  PERFORM 1 FROM public.agent_tasks WHERE id = v_task_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'effect task not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_effect FROM agent_runtime.effects WHERE id = p_effect_id FOR UPDATE;
  IF v_effect.state IS DISTINCT FROM 'claimed'
     OR p_parent_claim_token IS NULL
     OR v_effect.claim_token IS DISTINCT FROM p_parent_claim_token THEN
    RAISE EXCEPTION 'current parent claim authority required' USING ERRCODE = '42501';
  END IF;
  IF v_effect.operation_plan IS NULL
     OR cardinality(v_effect.operation_plan) = 0
     OR cardinality(v_effect.operation_plan) > 100 THEN
    RAISE EXCEPTION 'effect has no canonical operation plan' USING ERRCODE = '40001';
  END IF;
  PERFORM 1 FROM agent_runtime.effect_operations
   WHERE effect_id = p_effect_id ORDER BY operation_key FOR UPDATE;
  IF EXISTS (
    SELECT 1
      FROM unnest(v_effect.operation_plan) AS required_key
      LEFT JOIN agent_runtime.effect_operations operation
        ON operation.effect_id = p_effect_id
       AND operation.operation_key = required_key
     WHERE operation.id IS NULL OR operation.state IS DISTINCT FROM 'succeeded'
  ) OR EXISTS (
    SELECT 1 FROM agent_runtime.effect_operations operation
     WHERE operation.effect_id = p_effect_id
       AND NOT (operation.operation_key = ANY(v_effect.operation_plan))
  ) THEN
    RAISE EXCEPTION 'effect operations are not exactly succeeded' USING ERRCODE = '40001';
  END IF;

  UPDATE agent_runtime.effects
     SET state = 'succeeded',
         safe_result = p_safe_result,
         completed_at = now(),
         claim_token = NULL,
         lease_expires_at = NULL,
         updated_at = now()
   WHERE id = p_effect_id
   RETURNING * INTO v_effect;
  RETURN to_jsonb(v_effect) - 'operation_plan' - 'private_args' - 'claim_token';
END;
$function$;

CREATE OR REPLACE FUNCTION public.begin_agent_effect_submission(
  p_effect_id uuid,
  p_claim_owner text,
  p_claim_token uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, agent_runtime
AS $function$
DECLARE
  v_task_id uuid;
  v_task public.agent_tasks%ROWTYPE;
  v_effect agent_runtime.effects%ROWTYPE;
BEGIN
  SELECT task_id INTO v_task_id FROM agent_runtime.effects WHERE id = p_effect_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'effect not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_task FROM public.agent_tasks WHERE id = v_task_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'effect task not found' USING ERRCODE = 'P0002'; END IF;
  IF v_task.status IS DISTINCT FROM 'running' OR v_task.cancel_requested_at IS NOT NULL THEN
    RAISE EXCEPTION 'task cannot begin effect submission' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO v_effect FROM agent_runtime.effects WHERE id = p_effect_id FOR UPDATE;
  IF NOT FOUND OR v_effect.task_id IS DISTINCT FROM v_task_id THEN
    RAISE EXCEPTION 'effect identity changed while locking' USING ERRCODE = '40001';
  END IF;
  IF v_effect.state IS DISTINCT FROM 'claimed' THEN
    RAISE EXCEPTION 'effect is not claimed' USING ERRCODE = '40001';
  END IF;
  IF p_claim_owner IS NULL OR v_effect.claim_owner IS DISTINCT FROM p_claim_owner
     OR p_claim_token IS NULL OR v_effect.claim_token IS DISTINCT FROM p_claim_token THEN
    RAISE EXCEPTION 'effect claim authority mismatch' USING ERRCODE = '42501';
  END IF;
  IF v_effect.submission_started_at IS NOT NULL THEN
    RAISE EXCEPTION 'effect submission already started' USING ERRCODE = '40001';
  END IF;
  UPDATE agent_runtime.effects
     SET submission_started_at = now(), updated_at = now()
   WHERE id = p_effect_id RETURNING * INTO v_effect;
  RETURN to_jsonb(v_effect) - 'operation_plan' - 'private_args';
END;
$function$;

CREATE OR REPLACE FUNCTION public.transition_agent_effect(
  p_effect_id uuid,
  p_expected_state text,
  p_new_state text,
  p_claim_owner text DEFAULT NULL,
  p_provider_external_id text DEFAULT NULL,
  p_safe_result jsonb DEFAULT NULL,
  p_safe_error jsonb DEFAULT NULL,
  p_error_id uuid DEFAULT NULL,
  p_deducted_credits integer DEFAULT NULL,
  p_refunded_credits integer DEFAULT NULL,
  p_settled_credits integer DEFAULT NULL,
  p_claim_token uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, agent_runtime
AS $function$
DECLARE
  v_task_id uuid;
  v_effect agent_runtime.effects%ROWTYPE;
BEGIN
  IF p_safe_result IS NOT NULL AND octet_length(p_safe_result::text) > 32768 THEN
    RAISE EXCEPTION 'effect safe result exceeds 32768 bytes' USING ERRCODE = '22023';
  END IF;
  SELECT task_id INTO v_task_id FROM agent_runtime.effects WHERE id = p_effect_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'effect not found' USING ERRCODE = 'P0002'; END IF;
  PERFORM 1 FROM public.agent_tasks WHERE id = v_task_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'effect task not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_effect FROM agent_runtime.effects WHERE id = p_effect_id FOR UPDATE;
  IF NOT FOUND OR v_effect.task_id IS DISTINCT FROM v_task_id THEN
    RAISE EXCEPTION 'effect identity changed while locking' USING ERRCODE = '40001';
  END IF;
  IF v_effect.state IS DISTINCT FROM p_expected_state THEN
    RAISE EXCEPTION 'effect state mismatch: expected %, found %', p_expected_state, v_effect.state
      USING ERRCODE = '40001';
  END IF;
  IF p_claim_owner IS NOT NULL AND v_effect.claim_owner IS DISTINCT FROM p_claim_owner THEN
    RAISE EXCEPTION 'effect claim owner mismatch' USING ERRCODE = '42501';
  END IF;
  IF p_expected_state = 'claimed'
     AND (p_claim_token IS NULL OR v_effect.claim_token IS DISTINCT FROM p_claim_token) THEN
    RAISE EXCEPTION 'effect claim token mismatch' USING ERRCODE = '42501';
  END IF;
  IF p_expected_state = 'claimed' AND p_new_state = 'submitted'
     AND (v_effect.submission_started_at IS NULL
          OR p_provider_external_id IS NULL OR length(btrim(p_provider_external_id)) = 0) THEN
    RAISE EXCEPTION 'submitted effect requires begun submission and provider id'
      USING ERRCODE = '22023';
  END IF;
  IF p_expected_state = 'claimed' AND p_new_state IN ('pending','failed')
     AND v_effect.submission_started_at IS NOT NULL THEN
    RAISE EXCEPTION 'post-contact effect outcome is indeterminate' USING ERRCODE = '23514';
  END IF;
  IF NOT (
    (p_expected_state = 'claimed' AND p_new_state IN ('pending','submitted','failed','indeterminate')) OR
    (p_expected_state = 'submitted' AND p_new_state IN ('succeeded','failed','indeterminate','cancel_requested')) OR
    (p_expected_state = 'cancel_requested' AND p_new_state IN ('cancelled','succeeded','failed','indeterminate')) OR
    (p_expected_state = 'indeterminate' AND p_new_state IN ('succeeded','failed','cancel_requested'))
  ) THEN
    RAISE EXCEPTION 'illegal effect transition % -> %', p_expected_state, p_new_state USING ERRCODE = '23514';
  END IF;
  UPDATE agent_runtime.effects
     SET state = p_new_state,
         provider_external_id = COALESCE(p_provider_external_id, provider_external_id),
         safe_result = COALESCE(p_safe_result, safe_result),
         safe_error = COALESCE(p_safe_error, safe_error),
         error_id = COALESCE(p_error_id, error_id),
         deducted_credits = COALESCE(p_deducted_credits, deducted_credits),
         refunded_credits = COALESCE(p_refunded_credits, refunded_credits),
         settled_credits = COALESCE(p_settled_credits, settled_credits),
         submit_attempts = submit_attempts + CASE WHEN p_new_state = 'submitted' THEN 1 ELSE 0 END,
         cancel_attempts = cancel_attempts + CASE WHEN p_new_state = 'cancel_requested' THEN 1 ELSE 0 END,
         submitted_at = CASE WHEN p_new_state = 'submitted' THEN COALESCE(submitted_at, now()) ELSE submitted_at END,
         completed_at = CASE WHEN p_new_state IN ('succeeded','failed','cancelled') THEN now() ELSE completed_at END,
         cancel_requested_at = CASE WHEN p_new_state = 'cancel_requested' THEN now() ELSE cancel_requested_at END,
         claim_token = CASE WHEN p_expected_state = 'claimed' THEN NULL ELSE claim_token END,
         lease_expires_at = CASE WHEN p_new_state = 'claimed' THEN lease_expires_at ELSE NULL END,
         updated_at = now()
   WHERE id = p_effect_id RETURNING * INTO v_effect;
  RETURN to_jsonb(v_effect) - 'operation_plan' - 'private_args' - 'claim_token';
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_agent_effect_operation(
  p_effect_id uuid,
  p_operation_key text,
  p_parent_claim_token uuid,
  p_lease_seconds integer DEFAULT 120
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, agent_runtime
AS $function$
DECLARE
  v_effect agent_runtime.effects%ROWTYPE;
  v_operation agent_runtime.effect_operations%ROWTYPE;
BEGIN
  IF p_operation_key IS NULL OR length(btrim(p_operation_key)) = 0
     OR p_lease_seconds < 1 OR p_lease_seconds > 3600 THEN
    RAISE EXCEPTION 'invalid effect operation claim' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_effect FROM agent_runtime.effects WHERE id = p_effect_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'effect not found' USING ERRCODE = 'P0002'; END IF;
  IF v_effect.state IS DISTINCT FROM 'claimed'
     OR p_parent_claim_token IS NULL
     OR v_effect.claim_token IS DISTINCT FROM p_parent_claim_token THEN
    RAISE EXCEPTION 'current parent claim authority required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_operation FROM agent_runtime.effect_operations
   WHERE effect_id = p_effect_id AND operation_key = p_operation_key FOR UPDATE;
  IF FOUND THEN
    IF v_operation.state = 'claimed' AND v_operation.lease_expires_at <= now()
       AND v_operation.submission_started_at IS NOT NULL THEN
      UPDATE agent_runtime.effect_operations
         SET state = 'indeterminate', claim_token = NULL, lease_expires_at = NULL,
             safe_error = COALESCE(safe_error, '{"code":"SUBMISSION_OUTCOME_UNKNOWN"}'::jsonb),
             updated_at = now()
       WHERE id = v_operation.id RETURNING * INTO v_operation;
      RETURN (to_jsonb(v_operation) - 'claim_token')
        || jsonb_build_object('claim_outcome', 'terminal_failure');
    END IF;
    IF v_operation.state = 'pending'
       OR (v_operation.state = 'claimed' AND v_operation.lease_expires_at <= now()
           AND v_operation.submission_started_at IS NULL) THEN
      UPDATE agent_runtime.effect_operations
         SET state = 'claimed',
             claim_token = gen_random_uuid(),
             claim_attempts = claim_attempts + 1,
             lease_expires_at = now() + make_interval(secs => p_lease_seconds),
             updated_at = now()
       WHERE id = v_operation.id
       RETURNING * INTO v_operation;
      RETURN to_jsonb(v_operation) || jsonb_build_object('claim_outcome', 'claimed');
    END IF;
    RETURN (to_jsonb(v_operation) - 'claim_token') || jsonb_build_object(
      'claim_outcome', CASE
        WHEN v_operation.state = 'claimed' THEN 'observe_claimed'
        WHEN v_operation.state = 'succeeded' THEN 'replay_succeeded'
        WHEN v_operation.state IN ('submitted','cancel_requested') THEN 'observe_submitted'
        ELSE 'terminal_failure'
      END
    );
  END IF;

  INSERT INTO agent_runtime.effect_operations(
    effect_id, operation_key, state, claim_token, claim_attempts, lease_expires_at
  ) VALUES (
    p_effect_id, p_operation_key, 'claimed', gen_random_uuid(), 1,
    now() + make_interval(secs => p_lease_seconds)
  ) RETURNING * INTO v_operation;
  RETURN to_jsonb(v_operation) || jsonb_build_object('claim_outcome', 'claimed');
END;
$function$;

CREATE OR REPLACE FUNCTION public.begin_agent_effect_operation_submission(
  p_effect_id uuid,
  p_operation_key text,
  p_parent_claim_token uuid,
  p_claim_token uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, agent_runtime
AS $function$
DECLARE
  v_task_id uuid;
  v_task public.agent_tasks%ROWTYPE;
  v_effect agent_runtime.effects%ROWTYPE;
  v_operation agent_runtime.effect_operations%ROWTYPE;
BEGIN
  SELECT task_id INTO v_task_id FROM agent_runtime.effects WHERE id = p_effect_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'effect not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_task FROM public.agent_tasks WHERE id = v_task_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'effect task not found' USING ERRCODE = 'P0002'; END IF;
  IF v_task.status IS DISTINCT FROM 'running' OR v_task.cancel_requested_at IS NOT NULL THEN
    RAISE EXCEPTION 'task cannot begin effect operation submission' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO v_effect FROM agent_runtime.effects WHERE id = p_effect_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'effect not found' USING ERRCODE = 'P0002'; END IF;
  IF v_effect.state IS DISTINCT FROM 'claimed'
     OR p_parent_claim_token IS NULL
     OR v_effect.claim_token IS DISTINCT FROM p_parent_claim_token THEN
    RAISE EXCEPTION 'current parent claim authority required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_operation FROM agent_runtime.effect_operations
   WHERE effect_id = p_effect_id AND operation_key = p_operation_key FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'effect operation not found' USING ERRCODE = 'P0002'; END IF;
  IF v_operation.state IS DISTINCT FROM 'claimed' THEN
    RAISE EXCEPTION 'effect operation is not claimed' USING ERRCODE = '40001';
  END IF;
  IF p_claim_token IS NULL OR v_operation.claim_token IS DISTINCT FROM p_claim_token THEN
    RAISE EXCEPTION 'effect operation claim token mismatch' USING ERRCODE = '42501';
  END IF;
  IF v_operation.submission_started_at IS NOT NULL THEN
    RAISE EXCEPTION 'effect operation submission already started' USING ERRCODE = '40001';
  END IF;
  UPDATE agent_runtime.effect_operations
     SET submission_started_at = now(), updated_at = now()
   WHERE id = v_operation.id RETURNING * INTO v_operation;
  RETURN to_jsonb(v_operation);
END;
$function$;

CREATE OR REPLACE FUNCTION public.transition_agent_effect_operation(
  p_effect_id uuid,
  p_operation_key text,
  p_expected_state text,
  p_new_state text,
  p_external_id text DEFAULT NULL,
  p_safe_result jsonb DEFAULT NULL,
  p_safe_error jsonb DEFAULT NULL,
  p_lease_seconds integer DEFAULT NULL,
  p_parent_claim_token uuid DEFAULT NULL,
  p_claim_token uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, agent_runtime
AS $function$
DECLARE
  v_effect agent_runtime.effects%ROWTYPE;
  v_operation agent_runtime.effect_operations%ROWTYPE;
BEGIN
  IF p_operation_key IS NULL OR length(btrim(p_operation_key)) = 0
     OR p_new_state IS NULL
     OR (p_safe_result IS NOT NULL AND octet_length(p_safe_result::text) > 32768)
     OR (p_lease_seconds IS NOT NULL AND (p_lease_seconds < 1 OR p_lease_seconds > 3600)) THEN
    RAISE EXCEPTION 'invalid effect operation transition' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_effect FROM agent_runtime.effects WHERE id = p_effect_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'effect not found' USING ERRCODE = 'P0002'; END IF;
  IF v_effect.state IS DISTINCT FROM 'claimed'
     OR p_parent_claim_token IS NULL
     OR v_effect.claim_token IS DISTINCT FROM p_parent_claim_token THEN
    RAISE EXCEPTION 'current parent claim authority required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_operation FROM agent_runtime.effect_operations
   WHERE effect_id = p_effect_id AND operation_key = p_operation_key FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'effect operation not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_operation.state IS DISTINCT FROM p_expected_state THEN
    RAISE EXCEPTION 'operation state mismatch: expected %, found %', p_expected_state, v_operation.state
      USING ERRCODE = '40001';
  END IF;
  IF p_expected_state = 'claimed'
     AND (p_claim_token IS NULL OR v_operation.claim_token IS DISTINCT FROM p_claim_token) THEN
    RAISE EXCEPTION 'effect operation claim token mismatch' USING ERRCODE = '42501';
  END IF;
  IF p_expected_state = 'claimed' AND p_new_state = 'submitted'
     AND (v_operation.submission_started_at IS NULL
          OR p_external_id IS NULL OR length(btrim(p_external_id)) = 0) THEN
    RAISE EXCEPTION 'submitted operation requires begun submission and external id'
      USING ERRCODE = '22023';
  END IF;
  IF p_expected_state = 'claimed' AND p_new_state IN ('pending','failed','succeeded')
     AND v_operation.submission_started_at IS NOT NULL THEN
    RAISE EXCEPTION 'post-contact operation outcome is indeterminate' USING ERRCODE = '23514';
  END IF;
  IF p_external_id IS NOT NULL
     AND NOT (p_expected_state = 'claimed' AND p_new_state = 'submitted') THEN
    RAISE EXCEPTION 'operation external id is immutable after submission' USING ERRCODE = '23514';
  END IF;
  IF NOT (
    (p_expected_state = 'claimed' AND p_new_state IN ('pending','submitted','succeeded','failed','indeterminate')) OR
    (p_expected_state = 'submitted' AND p_new_state IN ('succeeded','failed','indeterminate','cancel_requested')) OR
    (p_expected_state = 'cancel_requested' AND p_new_state IN ('cancelled','succeeded','failed','indeterminate')) OR
    (p_expected_state = 'indeterminate' AND p_new_state IN ('succeeded','failed','cancel_requested'))
  ) THEN
    RAISE EXCEPTION 'illegal operation transition % -> %', p_expected_state, p_new_state USING ERRCODE = '23514';
  END IF;
  UPDATE agent_runtime.effect_operations
     SET state = p_new_state,
         external_id = COALESCE(p_external_id, external_id),
         safe_result = COALESCE(p_safe_result, safe_result),
         safe_error = COALESCE(p_safe_error, safe_error),
         claim_token = CASE WHEN p_expected_state = 'claimed' THEN NULL ELSE claim_token END,
         lease_expires_at = CASE WHEN p_lease_seconds IS NULL THEN NULL
           ELSE now() + make_interval(secs => p_lease_seconds) END,
         updated_at = now()
   WHERE id = v_operation.id RETURNING * INTO v_operation;
  RETURN to_jsonb(v_operation) - 'claim_token';
END;
$function$;

-- ---------------------------------------------------------------------------
-- Atomic billing identity
-- ---------------------------------------------------------------------------

CREATE UNIQUE INDEX credit_transactions_effect_dedupe_unique
  ON public.credit_transactions(publisher_id, type, dedupe_id)
  WHERE dedupe_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.deduct_credits(
  p_publisher_id uuid,
  p_amount integer,
  p_description text DEFAULT 'AI Video generation'::text,
  p_related_id uuid DEFAULT NULL::uuid,
  p_dedupe_id uuid DEFAULT NULL::uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE v_balance integer; v_new_balance integer;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  SELECT balance INTO v_balance
    FROM public.credits WHERE publisher_id = p_publisher_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient credits'; END IF;
  IF p_dedupe_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.credit_transactions
     WHERE publisher_id = p_publisher_id AND type = 'deduction' AND dedupe_id = p_dedupe_id
  ) THEN
    RETURN -1;
  END IF;
  IF v_balance < p_amount THEN RAISE EXCEPTION 'Insufficient credits'; END IF;
  UPDATE public.credits SET balance = balance - p_amount, updated_at = now()
   WHERE publisher_id = p_publisher_id RETURNING balance INTO v_new_balance;
  INSERT INTO public.credit_transactions(
    publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after
  ) VALUES (
    p_publisher_id, 'deduction', -p_amount, p_description, p_related_id, p_dedupe_id, v_new_balance
  );
  RETURN v_new_balance;
END;
$function$;

-- ---------------------------------------------------------------------------
-- SELECT-only browser access and private-schema least privilege
-- ---------------------------------------------------------------------------

ALTER TABLE public.agent_task_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_approval_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_task_inputs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_workspace_compute_slots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS workspace_owner_all ON public.agent_conversations;
DROP POLICY IF EXISTS workspace_owner_all ON public.agent_messages;
DROP POLICY IF EXISTS workspace_owner_all ON public.agent_tasks;

CREATE POLICY agent_conversations_creator_or_staff_select
  ON public.agent_conversations FOR SELECT TO authenticated
  USING (
    archived_at IS NULL AND (
      public.is_staff((SELECT auth.uid())) OR EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = workspace_id AND w.archived_at IS NULL
         AND w.created_by = (SELECT auth.uid())
      )
    )
  );
CREATE POLICY agent_messages_creator_or_staff_select
  ON public.agent_messages FOR SELECT TO authenticated
  USING (
    (public.is_staff((SELECT auth.uid())) OR EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = workspace_id AND w.archived_at IS NULL
         AND w.created_by = (SELECT auth.uid())
    ))
    AND EXISTS (
      SELECT 1 FROM public.agent_conversations c
       WHERE c.id = conversation_id AND c.archived_at IS NULL
    )
  );
CREATE POLICY agent_tasks_creator_or_staff_select
  ON public.agent_tasks FOR SELECT TO authenticated
  USING (
    (public.is_staff((SELECT auth.uid())) OR EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = workspace_id AND w.archived_at IS NULL
         AND w.created_by = (SELECT auth.uid())
    ))
    AND (conversation_id IS NULL OR EXISTS (
      SELECT 1 FROM public.agent_conversations c
       WHERE c.id = conversation_id AND c.archived_at IS NULL
    ))
  );
CREATE POLICY agent_task_events_creator_or_staff_select
  ON public.agent_task_events FOR SELECT TO authenticated
  USING (
    (public.is_staff((SELECT auth.uid())) OR EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = agent_task_events.workspace_id AND w.archived_at IS NULL
         AND w.created_by = (SELECT auth.uid())
    ))
    AND EXISTS (
      SELECT 1 FROM public.agent_tasks t
       WHERE t.id = agent_task_events.task_id
         AND (t.conversation_id IS NULL OR EXISTS (
           SELECT 1 FROM public.agent_conversations c
            WHERE c.id = t.conversation_id AND c.archived_at IS NULL
         ))
    )
  );
CREATE POLICY agent_approval_requests_creator_or_staff_select
  ON public.agent_approval_requests FOR SELECT TO authenticated
  USING (
    (public.is_staff((SELECT auth.uid())) OR EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = agent_approval_requests.workspace_id AND w.archived_at IS NULL
         AND w.created_by = (SELECT auth.uid())
    ))
    AND EXISTS (
      SELECT 1 FROM public.agent_tasks t
       WHERE t.id = agent_approval_requests.task_id
         AND (t.conversation_id IS NULL OR EXISTS (
           SELECT 1 FROM public.agent_conversations c
            WHERE c.id = t.conversation_id AND c.archived_at IS NULL
         ))
    )
  );
CREATE POLICY agent_task_inputs_creator_or_staff_select
  ON public.agent_task_inputs FOR SELECT TO authenticated
  USING (
    (public.is_staff((SELECT auth.uid())) OR EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = agent_task_inputs.workspace_id AND w.archived_at IS NULL
         AND w.created_by = (SELECT auth.uid())
    ))
    AND EXISTS (
      SELECT 1 FROM public.agent_tasks t
       WHERE t.id = agent_task_inputs.task_id
         AND (t.conversation_id IS NULL OR EXISTS (
           SELECT 1 FROM public.agent_conversations c
            WHERE c.id = t.conversation_id AND c.archived_at IS NULL
         ))
    )
  );

REVOKE ALL ON TABLE public.agent_conversations, public.agent_messages, public.agent_tasks,
  public.agent_task_events, public.agent_approval_requests, public.agent_task_inputs,
  public.agent_workspace_compute_slots, public.credit_transactions FROM anon, authenticated;
GRANT SELECT ON TABLE public.agent_conversations, public.agent_messages, public.agent_tasks,
  public.agent_task_events, public.agent_approval_requests, public.agent_task_inputs,
  public.credit_transactions TO authenticated;
GRANT ALL ON TABLE public.agent_conversations, public.agent_messages, public.agent_tasks,
  public.agent_task_events, public.agent_approval_requests, public.agent_task_inputs,
  public.agent_workspace_compute_slots, public.credit_transactions TO service_role;

REVOKE ALL ON SCHEMA agent_runtime FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA agent_runtime FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA agent_runtime FROM anon, authenticated;
REVOKE CREATE ON SCHEMA agent_runtime FROM agent_runtime_role;
REVOKE ALL ON ALL TABLES IN SCHEMA agent_runtime FROM agent_runtime_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA agent_runtime
  REVOKE SELECT, INSERT, UPDATE ON TABLES FROM agent_runtime_role;
GRANT USAGE ON SCHEMA agent_runtime TO agent_runtime_role;
GRANT SELECT ON agent_runtime.effects, agent_runtime.effect_operations TO agent_runtime_role;

-- This project grants new functions to browser roles via ALTER DEFAULT PRIVILEGES. Revoke each
-- principal explicitly after every CREATE OR REPLACE; PUBLIC-only revokes are insufficient here.
REVOKE EXECUTE ON FUNCTION public.create_agent_turn(uuid,uuid,uuid,uuid,text),
  public.bind_agent_workflow_run(uuid,text),
  public.acquire_agent_compute_slot(uuid,text,integer),
  public.release_agent_compute_slot(uuid,text),
  public.begin_agent_wait(uuid,text,text,text),
  public.mark_agent_task_terminal(uuid,text,jsonb,text,text),
  public.request_agent_cancellation(uuid,uuid,text),
  public.decide_agent_approval(uuid,uuid,uuid,text,uuid,text,text,text),
  public.record_agent_task_input(uuid,uuid,uuid,uuid,integer,jsonb),
  public.record_agent_approval_resume_attempt(uuid,boolean,text),
  public.record_agent_input_resume_attempt(uuid,boolean,text),
  public.claim_agent_effect(uuid,text,text,integer,text,text,text,integer,jsonb,integer),
  public.claim_agent_effect_operation_command(uuid,text,text,integer,text,text,text,text,text[],text[],integer,jsonb,integer),
  public.finalize_agent_effect_command(uuid,uuid,jsonb),
  public.begin_agent_effect_submission(uuid,text,uuid),
  public.claim_agent_effect_operation(uuid,text,uuid,integer),
  public.begin_agent_effect_operation_submission(uuid,text,uuid,uuid),
  public.transition_agent_effect(uuid,text,text,text,text,jsonb,jsonb,uuid,integer,integer,integer,uuid),
  public.transition_agent_effect_operation(uuid,text,text,text,text,jsonb,jsonb,integer,uuid,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_agent_turn(uuid,uuid,uuid,uuid,text),
  public.bind_agent_workflow_run(uuid,text),
  public.acquire_agent_compute_slot(uuid,text,integer),
  public.release_agent_compute_slot(uuid,text),
  public.begin_agent_wait(uuid,text,text,text),
  public.mark_agent_task_terminal(uuid,text,jsonb,text,text),
  public.request_agent_cancellation(uuid,uuid,text),
  public.decide_agent_approval(uuid,uuid,uuid,text,uuid,text,text,text),
  public.record_agent_task_input(uuid,uuid,uuid,uuid,integer,jsonb),
  public.record_agent_approval_resume_attempt(uuid,boolean,text),
  public.record_agent_input_resume_attempt(uuid,boolean,text),
  public.claim_agent_effect(uuid,text,text,integer,text,text,text,integer,jsonb,integer),
  public.claim_agent_effect_operation_command(uuid,text,text,integer,text,text,text,text,text[],text[],integer,jsonb,integer),
  public.finalize_agent_effect_command(uuid,uuid,jsonb),
  public.begin_agent_effect_submission(uuid,text,uuid),
  public.claim_agent_effect_operation(uuid,text,uuid,integer),
  public.begin_agent_effect_operation_submission(uuid,text,uuid,uuid),
  public.transition_agent_effect(uuid,text,text,text,text,jsonb,jsonb,uuid,integer,integer,integer,uuid),
  public.transition_agent_effect_operation(uuid,text,text,text,text,jsonb,jsonb,integer,uuid,uuid)
  TO service_role;

REVOKE EXECUTE ON FUNCTION public.deduct_credits(uuid,integer,text,uuid,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deduct_credits(uuid,integer,text,uuid,uuid) TO service_role;

ALTER FUNCTION public.create_agent_turn(uuid,uuid,uuid,uuid,text) OWNER TO postgres;
ALTER FUNCTION public.bind_agent_workflow_run(uuid,text) OWNER TO postgres;
ALTER FUNCTION public.acquire_agent_compute_slot(uuid,text,integer) OWNER TO postgres;
ALTER FUNCTION public.release_agent_compute_slot(uuid,text) OWNER TO postgres;
ALTER FUNCTION public.begin_agent_wait(uuid,text,text,text) OWNER TO postgres;
ALTER FUNCTION public.mark_agent_task_terminal(uuid,text,jsonb,text,text) OWNER TO postgres;
ALTER FUNCTION public.request_agent_cancellation(uuid,uuid,text) OWNER TO postgres;
ALTER FUNCTION public.decide_agent_approval(uuid,uuid,uuid,text,uuid,text,text,text) OWNER TO postgres;
ALTER FUNCTION public.record_agent_task_input(uuid,uuid,uuid,uuid,integer,jsonb) OWNER TO postgres;
ALTER FUNCTION public.record_agent_approval_resume_attempt(uuid,boolean,text) OWNER TO postgres;
ALTER FUNCTION public.record_agent_input_resume_attempt(uuid,boolean,text) OWNER TO postgres;
ALTER FUNCTION public.claim_agent_effect(uuid,text,text,integer,text,text,text,integer,jsonb,integer) OWNER TO postgres;
ALTER FUNCTION public.claim_agent_effect_operation_command(uuid,text,text,integer,text,text,text,text,text[],text[],integer,jsonb,integer) OWNER TO postgres;
ALTER FUNCTION public.finalize_agent_effect_command(uuid,uuid,jsonb) OWNER TO postgres;
ALTER FUNCTION public.begin_agent_effect_submission(uuid,text,uuid) OWNER TO postgres;
ALTER FUNCTION public.claim_agent_effect_operation(uuid,text,uuid,integer) OWNER TO postgres;
ALTER FUNCTION public.begin_agent_effect_operation_submission(uuid,text,uuid,uuid) OWNER TO postgres;
ALTER FUNCTION public.transition_agent_effect(uuid,text,text,text,text,jsonb,jsonb,uuid,integer,integer,integer,uuid) OWNER TO postgres;
ALTER FUNCTION public.transition_agent_effect_operation(uuid,text,text,text,text,jsonb,jsonb,integer,uuid,uuid) OWNER TO postgres;

COMMIT;
