-- ENG-40 (plan 2026-07-22-001, U3) — let realtime deliver a colleague's / automation's
-- content_outputs INSERTs to authorized staff co-viewers, live.
--
-- PENDING PROD APPLICATION — HAND-RUN. The integration harness and CI fresh-replay glob this
-- file onto the baseline, so the policy is exercised against real Postgres BEFORE it is
-- hand-applied to prod (scenarios live in __tests__/integration/rls-smoke.test.ts). Apply to
-- prod any time before or with the code deploy: the arm only broadens SELECT for staff, and
-- the live-delivery loop completes once the content-feed route (U1, service-client fetch) is
-- deployed.
--
-- ─── Why ───
--
-- Browser realtime runs as `authenticated`, so Supabase evaluates
-- `content_outputs_select_own` PER EVENT: `run_id IN (SELECT runs.id WHERE runs.publisher_id
-- = auth.uid())`. A staff co-viewer never received a colleague's (or a cron automation's)
-- INSERT — the event was filtered out of the stream, so cross-staff/background content
-- surfaced only on a manual refresh (and not even then, while the feed query itself was
-- RLS-scoped — the fetch half, fixed in the content-feed route). The publication
-- (20260720_enable_content_outputs_realtime) was always workspace-filtered; this arm is the
-- "deferred Option B" that file's comment referenced.
--
-- ─── What ───
--
-- The SELECT policy gains two arms, mirroring the resolveWorkspaceActor predicate exactly
-- (KTD3 — ONE boundary definition, so DB-level and route-level authorization agree):
--
--   (2) is_staff(auth.uid()) — a staff viewer sees every workspace's rows. This is the arm
--       that carries a colleague's / cron's INSERT to a co-viewer's open feed, and it matches
--       the resolver, which authorizes staff for ANY workspace.
--   (3) client_workspace_id IN (SELECT id FROM client_workspaces WHERE created_by =
--       auth.uid()) — the workspace-owner arm of the same predicate. The subquery runs under
--       the caller's OWN client_workspaces RLS (owner_all requires created_by AND is_staff),
--       so it currently resolves rows only for staff creators — it mirrors the predicate; it
--       broadens nothing for non-staff.
--
-- Arm (1) — the existing owner path (the run's producer sees their own content) — is
-- preserved, so a non-staff self-serve owner's visibility is EXACTLY as before.
--
-- ─── What this does NOT change ───
--
--   * INSERT/UPDATE policies (content_outputs_insert_own / _update_own) — untouched. Staff
--     can SEE a colleague's content but still cannot WRITE it through RLS; writes go through
--     the service role behind route checks, as before.
--   * Grants — no GRANT/REVOKE here; TRUNCATE & friends stay exactly as they are.
--   * Roles — the policy remains TO authenticated; anon stays default-denied.
--   * `runs` SELECT RLS — deliberately scoped out (KTD5): every runs reader in these paths
--     already uses the service client.
--
-- ALTER POLICY is atomic — no drop/recreate window where the table sits less protected (the
-- 20260718_harden_client_workspaces_owner_all_staff_gate precedent).

ALTER POLICY content_outputs_select_own ON public.content_outputs
  USING (
    -- (1) Owner arm (existing): the run's producer sees their own content. Unchanged.
    run_id IN (
      SELECT runs.id FROM public.runs
      WHERE runs.publisher_id = (SELECT auth.uid())
    )
    -- (2) Staff arm: realtime + feeds deliver colleague/background content to staff viewers.
    OR public.is_staff((SELECT auth.uid()))
    -- (3) Workspace-owner arm: mirrors the resolveWorkspaceActor predicate (see header).
    OR client_workspace_id IN (
      SELECT client_workspaces.id FROM public.client_workspaces
      WHERE client_workspaces.created_by = (SELECT auth.uid())
    )
  );

-- Keep the realtime-warning comment truthful: the per-event RLS filter is no longer
-- own-rows-only — staff sessions receive every workspace row's INSERT.
COMMENT ON TABLE public.content_outputs IS
  'Realtime-published via supabase_realtime (INSERT-only, per #348). Every column of the new row is shipped on INSERT to browser sessions authorized by content_outputs_select_own — owner arm (run.publisher_id = auth.uid()), staff arm (is_staff(auth.uid())), workspace-owner arm (ENG-40). Do NOT add columns containing sensitive data without first revisiting the publication.';

-- ─── Verify (prod, after apply) ───
--
-- 1. Policy shape — same three policies, SELECT qual carries all three arms:
--    SELECT polname, pg_get_expr(polqual, polrelid) AS qual
--    FROM pg_policy WHERE polrelid = 'public.content_outputs'::regclass ORDER BY polname;
--    -> insert_own / select_own / update_own; select_own's qual mentions is_staff AND
--       client_workspaces; neither write policy mentions is_staff.
--
-- 2. Roles unchanged (authenticated only — no anon):
--    SELECT polname, polroles::regrole[] FROM pg_policy
--    WHERE polrelid = 'public.content_outputs'::regclass;
--
-- 3. Behaviour, as JWTs (or trust the harness — rls-smoke.test.ts asserts all of these
--    against this exact schema):
--    staff co-viewer SELECTs a colleague's row           -> 1 row
--    non-staff non-member SELECTs that row               -> 0 rows
--    staff co-viewer UPDATEs that row                    -> 0 rows (writes unchanged)
--    non-staff workspace creator's own-run visibility    -> unchanged
