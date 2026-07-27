-- ENG-19 WorkflowAgent spike: bind one external durable run to one public agent task.
-- Additive and safe to apply before the feature flag is enabled.

BEGIN;

ALTER TABLE public.agent_tasks
  ADD COLUMN IF NOT EXISTS external_run_id text;

CREATE UNIQUE INDEX IF NOT EXISTS agent_tasks_external_run_id_unique
  ON public.agent_tasks (external_run_id)
  WHERE external_run_id IS NOT NULL;

-- Step retries check before inserting, and these indexes close the remaining check/insert race.
CREATE UNIQUE INDEX IF NOT EXISTS agent_messages_workflow_task_input_unique
  ON public.agent_messages ((metadata->>'taskId'))
  WHERE role = 'user' AND metadata @> '{"workflowSpike": true}'::jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS agent_messages_workflow_task_output_unique
  ON public.agent_messages ((metadata->>'taskId'), (metadata->>'outputIndex'))
  WHERE role = 'agent' AND metadata @> '{"workflowSpike": true}'::jsonb;

COMMENT ON COLUMN public.agent_tasks.external_run_id IS
  'Opaque durable-runtime run id. Server-managed; used to authorize stream reconnection through the owning workspace task.';

-- `agent_tasks` is writable through existing authenticated grants/RLS. The run mapping is an
-- authorization input for reconnect, so an owner must not be able to forge or clear it directly.
CREATE OR REPLACE FUNCTION public.agent_tasks_block_external_run_id_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.external_run_id IS NOT NULL THEN
        RAISE EXCEPTION 'external_run_id is server-managed' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.external_run_id IS DISTINCT FROM OLD.external_run_id THEN
      RAISE EXCEPTION 'external_run_id is server-managed' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS agent_tasks_block_external_run_id_writes_trg ON public.agent_tasks;
CREATE TRIGGER agent_tasks_block_external_run_id_writes_trg
  BEFORE INSERT OR UPDATE ON public.agent_tasks
  FOR EACH ROW EXECUTE FUNCTION public.agent_tasks_block_external_run_id_writes();

REVOKE EXECUTE ON FUNCTION public.agent_tasks_block_external_run_id_writes()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_tasks_block_external_run_id_writes() TO service_role;

COMMIT;
