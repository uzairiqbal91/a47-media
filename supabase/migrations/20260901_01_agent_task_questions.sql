-- ENG-478 — the agent's clarifying questions.
--
-- `agent_task_inputs` already holds the ANSWER side of a `user_input` wait and has done since
-- 2026-07-22. What has never existed is anywhere to put the QUESTION, which is why the existing
-- input card renders a generic "Agent needs input" with nothing on it.
--
-- One row holds the WHOLE set (1-3 questions), not one row per question. That is deliberate: the
-- set is a single durable wait, so the operator walks the steps client-side with no round trip
-- between them. A row per question would mean a compute-slot release and re-acquire on every tap.
-- See docs/CLARIFYING-QUESTIONS.md D2a.
--
-- Mirrors `agent_approval_requests` on identity, expiry and resume bookkeeping, with one
-- deliberate difference: `expires_at` here is RACED by the workflow (`sleep`), where an approval's
-- is merely recorded. An unanswered approval hangs forever today; this must not.

CREATE TABLE public.agent_task_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id),
  task_id uuid NOT NULL REFERENCES public.agent_tasks(id) ON DELETE CASCADE,
  wait_sequence integer NOT NULL CHECK (wait_sequence > 0),
  tool_call_id text NOT NULL,
  -- Ordered [{ question: text, options: text[] }]. Length and per-field caps are enforced by the
  -- tool's Zod inputSchema; the structural floor is enforced here so a bad write cannot land.
  questions jsonb NOT NULL,
  requested_by uuid NOT NULL REFERENCES auth.users(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'answered', 'expired')),
  answered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (task_id, wait_sequence),
  UNIQUE (task_id, tool_call_id),
  CHECK (expires_at > requested_at),
  CHECK (
    jsonb_typeof(questions) = 'array'
    AND jsonb_array_length(questions) BETWEEN 1 AND 3
  ),
  CHECK (
    (status = 'pending' AND answered_at IS NULL)
    OR (status = 'answered' AND answered_at IS NOT NULL)
    OR status = 'expired'
  )
);

CREATE INDEX agent_task_questions_task_pending_idx
  ON public.agent_task_questions (task_id)
  WHERE status = 'pending';

ALTER TABLE public.agent_task_questions ENABLE ROW LEVEL SECURITY;

CREATE POLICY agent_task_questions_creator_or_staff_select
  ON public.agent_task_questions FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = agent_task_questions.workspace_id
         AND w.archived_at IS NULL
         AND (
           w.created_by = (SELECT auth.uid())
           OR public.is_staff((SELECT auth.uid()))
         )
    )
    AND EXISTS (SELECT 1 FROM public.agent_tasks t WHERE t.id = agent_task_questions.task_id)
  );

-- Same posture as its siblings: reads reach the browser through the service-role active-task
-- route, never through direct table access.
REVOKE ALL ON TABLE public.agent_task_questions FROM anon, authenticated;

-- Marks the set answered when the operator submits. Called from `record_agent_task_input`'s
-- caller rather than inside it, because a bare-textarea input (the pre-ENG-478 path) has no
-- question set and must keep working untouched.
CREATE OR REPLACE FUNCTION public.close_agent_task_question_set(
  p_task_id uuid,
  p_wait_sequence integer,
  p_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_row public.agent_task_questions%ROWTYPE;
BEGIN
  IF p_status NOT IN ('answered', 'expired') THEN
    RAISE EXCEPTION 'invalid question set status' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row
    FROM public.agent_task_questions
   WHERE task_id = p_task_id AND wait_sequence = p_wait_sequence
   FOR UPDATE;

  -- No set is not an error: the bare-textarea input path has none.
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Already closed. Idempotent by design — the resume path can retry.
  IF v_row.status <> 'pending' THEN RETURN to_jsonb(v_row); END IF;

  UPDATE public.agent_task_questions
     SET status = p_status,
         answered_at = CASE WHEN p_status = 'answered' THEN now() ELSE NULL END,
         updated_at = now()
   WHERE id = v_row.id
   RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$function$;

REVOKE ALL ON FUNCTION public.close_agent_task_question_set(uuid, integer, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_agent_task_question_set(uuid, integer, text)
  TO service_role;
