-- #357 — client_workspaces.owner_all had NO is_staff() gate.
--
-- owner_all is the table's ONLY policy: FOR ALL to `authenticated`, with
-- WITH CHECK (created_by = auth.uid()). Because created_by is client-supplied and
-- only compared to the caller, ANY signed-in user could INSERT a client workspace
-- with created_by = self. The /api/workspaces POST route already checks is_staff()
-- in app code, but the DB did not enforce it — so a forged request straight to
-- PostgREST bypassed the only real boundary. #356's trigger closed the forged
-- gate-column half (onboarding_status etc.), NOT this policy.
--
-- Fix: AND is_staff() into both arms so the DB enforces what the route checks.
-- is_staff(uid) is STABLE SQL selecting publishers.is_staff for uid; in a policy it
-- reads the caller's own publishers row (allowed under that table's RLS) — the same
-- pattern CLAUDE.md mandates for any Clients-section policy.
--
-- Verified 2026-07-18 against prod BEFORE applying: all 14 client_workspaces rows
-- (8 active) have staff creators (active_nonstaff_creator = 0), so adding is_staff()
-- to USING orphans no existing row. Proven both ways under forged JWT claims
-- (rolled back): non-staff INSERT -> 42501; staff INSERT -> passes RLS.
--
-- APPLIED to prod 2026-07-18 via ALTER POLICY (atomic, no drop/recreate window).
--
-- Transitive scope: workspace_owner_all on agent_conversations / agent_messages /
-- agent_tasks and workspace_owner_select on workspace_content_stats subquery
-- client_workspaces, and policy subqueries run under the caller's own RLS — so those
-- four tables inherit this staff requirement for user-JWT reads. No-op for today's
-- rows (every creator is staff) and service-role surfaces are unaffected, but a
-- demoted creator silently loses those surfaces too (pinned in rls-smoke.test.ts).

alter policy owner_all on public.client_workspaces
  using (
    created_by = (select auth.uid())
    and public.is_staff((select auth.uid()))
    and archived_at is null
  )
  with check (
    created_by = (select auth.uid())
    and public.is_staff((select auth.uid()))
  );
