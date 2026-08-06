-- ENG-222 — hoist the staff arm out of the client_workspaces EXISTS subquery.
--
-- Dead since e7765de3 (PR #439): `OR is_staff(...)` was nested INSIDE
-- `EXISTS (SELECT 1 FROM client_workspaces w WHERE …)`, and `client_workspaces.owner_all`
-- only returns rows where `created_by = auth.uid()` (plus is_staff). A non-creator staff
-- user therefore sees zero workspace rows, the EXISTS is false, and the staff arm never
-- fires. The integration suite has asserted the intended behaviour since day one and
-- failed for the same reason.
--
-- No user impact today — every read path goes through `resolveWorkspaceActor()`, which
-- returns a service-role client with RLS bypassed. This is a broken defence-in-depth
-- layer. It bites the moment anything reads these tables over a user JWT (notably
-- browser realtime — the exact gap `20260722_content_outputs_select_workspace_staff_arm`
-- closed for content_outputs by hoisting is_staff to top level).
--
-- The archived-workspace check must still apply to staff. The outer EXISTS was itself
-- RLS-filtered, so a plain top-level subquery would re-introduce the same hole. Use a
-- SECURITY DEFINER helper that answers only "is this workspace active?" — one boolean,
-- no other columns — and call it from every policy.

CREATE OR REPLACE FUNCTION public.workspace_is_active(p_workspace_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.client_workspaces w
     WHERE w.id = p_workspace_id
       AND w.archived_at IS NULL
  );
$$;

COMMENT ON FUNCTION public.workspace_is_active(uuid) IS
  'True iff the workspace exists and is not archived. SECURITY DEFINER so RLS policies '
  'can check archival without being filtered by client_workspaces.owner_all '
  '(created_by = auth.uid()). Used by agent_* creator_or_staff_select policies (ENG-222).';

-- Policy-callable read-only predicate (mirrors is_staff / is_workspace_approver allow-list
-- in scripts/compliance/revoke-probe.sql). Not a p_user_id mutation RPC.
REVOKE EXECUTE ON FUNCTION public.workspace_is_active(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workspace_is_active(uuid) TO authenticated, service_role;

-- Atomic ALTER POLICY — no drop/recreate window (20260718 / 20260722 precedent).

ALTER POLICY agent_conversations_creator_or_staff_select ON public.agent_conversations
  USING (
    public.workspace_is_active(workspace_id)
    AND (
      public.is_staff((SELECT auth.uid()))
      OR EXISTS (
        SELECT 1 FROM public.client_workspaces w
         WHERE w.id = workspace_id
           AND w.created_by = (SELECT auth.uid())
      )
    )
  );

ALTER POLICY agent_messages_creator_or_staff_select ON public.agent_messages
  USING (
    public.workspace_is_active(workspace_id)
    AND (
      public.is_staff((SELECT auth.uid()))
      OR EXISTS (
        SELECT 1 FROM public.client_workspaces w
         WHERE w.id = workspace_id
           AND w.created_by = (SELECT auth.uid())
      )
    )
  );

ALTER POLICY agent_tasks_creator_or_staff_select ON public.agent_tasks
  USING (
    public.workspace_is_active(workspace_id)
    AND (
      public.is_staff((SELECT auth.uid()))
      OR EXISTS (
        SELECT 1 FROM public.client_workspaces w
         WHERE w.id = workspace_id
           AND w.created_by = (SELECT auth.uid())
      )
    )
  );

ALTER POLICY agent_task_events_creator_or_staff_select ON public.agent_task_events
  USING (
    public.workspace_is_active(workspace_id)
    AND (
      public.is_staff((SELECT auth.uid()))
      OR EXISTS (
        SELECT 1 FROM public.client_workspaces w
         WHERE w.id = agent_task_events.workspace_id
           AND w.created_by = (SELECT auth.uid())
      )
    )
    AND EXISTS (SELECT 1 FROM public.agent_tasks t WHERE t.id = agent_task_events.task_id)
  );

ALTER POLICY agent_approval_requests_creator_or_staff_select ON public.agent_approval_requests
  USING (
    public.workspace_is_active(workspace_id)
    AND (
      public.is_staff((SELECT auth.uid()))
      OR EXISTS (
        SELECT 1 FROM public.client_workspaces w
         WHERE w.id = agent_approval_requests.workspace_id
           AND w.created_by = (SELECT auth.uid())
      )
    )
    AND EXISTS (SELECT 1 FROM public.agent_tasks t WHERE t.id = agent_approval_requests.task_id)
  );

ALTER POLICY agent_task_inputs_creator_or_staff_select ON public.agent_task_inputs
  USING (
    public.workspace_is_active(workspace_id)
    AND (
      public.is_staff((SELECT auth.uid()))
      OR EXISTS (
        SELECT 1 FROM public.client_workspaces w
         WHERE w.id = agent_task_inputs.workspace_id
           AND w.created_by = (SELECT auth.uid())
      )
    )
    AND EXISTS (SELECT 1 FROM public.agent_tasks t WHERE t.id = agent_task_inputs.task_id)
  );
