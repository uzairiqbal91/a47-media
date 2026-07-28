-- ENG-119 / PR #439: archiving retires a conversation from the default list and blocks writes;
-- it must not make authorized history disappear. Workspace archival remains an access boundary.

BEGIN;

DROP POLICY IF EXISTS agent_conversations_creator_or_staff_select ON public.agent_conversations;
DROP POLICY IF EXISTS agent_messages_creator_or_staff_select ON public.agent_messages;
DROP POLICY IF EXISTS agent_tasks_creator_or_staff_select ON public.agent_tasks;
DROP POLICY IF EXISTS agent_task_events_creator_or_staff_select ON public.agent_task_events;
DROP POLICY IF EXISTS agent_approval_requests_creator_or_staff_select ON public.agent_approval_requests;
DROP POLICY IF EXISTS agent_task_inputs_creator_or_staff_select ON public.agent_task_inputs;

CREATE POLICY agent_conversations_creator_or_staff_select
  ON public.agent_conversations FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = workspace_id
         AND w.archived_at IS NULL
         AND (
           w.created_by = (SELECT auth.uid())
           OR public.is_staff((SELECT auth.uid()))
         )
    )
  );

CREATE POLICY agent_messages_creator_or_staff_select
  ON public.agent_messages FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = workspace_id
         AND w.archived_at IS NULL
         AND (
           w.created_by = (SELECT auth.uid())
           OR public.is_staff((SELECT auth.uid()))
         )
    )
  );

CREATE POLICY agent_tasks_creator_or_staff_select
  ON public.agent_tasks FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = workspace_id
         AND w.archived_at IS NULL
         AND (
           w.created_by = (SELECT auth.uid())
           OR public.is_staff((SELECT auth.uid()))
         )
    )
  );

CREATE POLICY agent_task_events_creator_or_staff_select
  ON public.agent_task_events FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = agent_task_events.workspace_id
         AND w.archived_at IS NULL
         AND (
           w.created_by = (SELECT auth.uid())
           OR public.is_staff((SELECT auth.uid()))
         )
    )
    AND EXISTS (
      SELECT 1 FROM public.agent_tasks t WHERE t.id = agent_task_events.task_id
    )
  );

CREATE POLICY agent_approval_requests_creator_or_staff_select
  ON public.agent_approval_requests FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = agent_approval_requests.workspace_id
         AND w.archived_at IS NULL
         AND (
           w.created_by = (SELECT auth.uid())
           OR public.is_staff((SELECT auth.uid()))
         )
    )
    AND EXISTS (
      SELECT 1 FROM public.agent_tasks t WHERE t.id = agent_approval_requests.task_id
    )
  );

CREATE POLICY agent_task_inputs_creator_or_staff_select
  ON public.agent_task_inputs FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = agent_task_inputs.workspace_id
         AND w.archived_at IS NULL
         AND (
           w.created_by = (SELECT auth.uid())
           OR public.is_staff((SELECT auth.uid()))
         )
    )
    AND EXISTS (
      SELECT 1 FROM public.agent_tasks t WHERE t.id = agent_task_inputs.task_id
    )
  );

COMMIT;
