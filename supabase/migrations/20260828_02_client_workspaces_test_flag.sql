-- ENG-436 U1 — the "test client" switch: a stored flag that files a workspace away from the
-- Mission Control launchpad, its health-check counts, and its by-the-numbers totals.
--
-- APPLIED TO PROD 2026-08-28 — verified in place: column present (boolean NOT NULL DEFAULT false),
-- backfill flagged exactly 5 rows, and the write guard confirmed NOT to mention is_test (KTD4).
-- Graduated from supabase/prepared/ the same day; the replay tooling must apply it, or the test
-- schemas silently diverge from prod.
--
-- The KTD3 gate this satisfied: a select naming a column production does not have returns a
-- PostgREST 400 and empties Mission Control
-- (docs/solutions/integration-issues/mission-control-clients-definitive-lens-visibility.md).
-- Slice B (U3–U5) reads `is_test`, so this had to be on prod before that code could deploy.
--
-- ─── Why a stored flag rather than a name match ───
--
-- Today's test workspaces are recognisable only by the word "test" in their name. Matching on the
-- name at read time makes every launchpad render depend on a naming habit nobody agreed to, and it
-- cannot be corrected: a real client called "Testament Media" would vanish and staff would have no
-- way to say otherwise. A column can be set and cleared from the edit dialog, which is the whole
-- point — the backfill below is a starting point, not the rule.
--
-- ─── Why is_test is NOT server-managed (KTD4) ───
--
-- `is_personal` and the onboarding-gate columns were added to
-- `client_workspaces_block_client_writes()` because a client write to them forges a security or
-- prompt-injection boundary. `is_test` is the opposite kind of column: it is a STAFF-OWNED display
-- preference with no authority attached. It must stay writable by the user-JWT Add-Client insert
-- (`src/app/api/workspaces/route.ts`) and by staff through the edit dialog, so this migration
-- deliberately does NOT touch that trigger function, and must not be "fixed" to do so later.
-- The PATCH route writes through a verified service-role client anyway (`client-crud.ts`), and both
-- write paths already sit behind the staff gate; validation is the route's manual `typeof` guard.
--
-- No RLS change: `owner_all` already ANDs `is_staff` into USING + WITH CHECK for user-JWT writes.

BEGIN;

ALTER TABLE public.client_workspaces
  ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.client_workspaces.is_test IS
  'ENG-436 — staff-set "test client" switch. A flagged workspace is excluded from the Mission Control tile grid, the health-check counts and the by-the-numbers totals, and appears only under the Test clients fold (its stuck items still reach Needs you). NOT server-managed by design (KTD4): staff set and clear it from the add/edit client dialogs, so it is deliberately absent from client_workspaces_block_client_writes().';

-- ─── Backfill: today's test workspaces, by the word "test" in the name ───
--
-- Word-boundary match, any case: `~*` makes `[^a-z]` exclude A-Z as well, so "test xxxx",
-- "xyz-2 (test)" and "Asad_test" match while "Testament", "testing" and "Latest" do not.
--
-- Scoped to non-archived, non-personal rows: an archived workspace renders nowhere on the launchpad,
-- and a personal scratch workspace is already excluded by its own flag — flagging either would only
-- put rows in the Test clients fold that nothing else would have shown.
--
-- The `is_test = false` guard makes a second hand-run a no-op (0 rows), which is what makes this
-- file safe to replay. It is also why the guard is not merely `IS NOT TRUE`: once staff UNFLAG a
-- workspace through the edit dialog, re-running this file must not re-flag it.
--
-- Expected on prod (verified 2026-08-28 against the live table, before applying): 5 rows —
-- "andre-trungphan (test)", "Daman Markets — QA Asad (test)", "Daman markets 2 (test)",
-- "test xxxx", "xyz-2 (test)". "Daman Markets_Amna" is NOT flagged (it contains no "test").
--
-- The UPDATE fires the table's existing version/updated_at triggers, so an edit dialog left open on
-- a flagged row at apply time gets a stale-version 409 on its next save. One-time and expected.

UPDATE public.client_workspaces
   SET is_test = true
 WHERE archived_at IS NULL
   AND is_personal = false
   AND is_test = false
   AND name ~* '(^|[^a-z])test([^a-z]|$)';

COMMIT;

-- ─── Verify (prod, after hand-apply) ───
-- 1. Column exists with the right default:
--      SELECT column_name, data_type, column_default, is_nullable
--        FROM information_schema.columns
--       WHERE table_name = 'client_workspaces' AND column_name = 'is_test';
--      -> one row: boolean, false, NO
-- 2. Backfill count matches:
--      SELECT count(*) FROM public.client_workspaces WHERE is_test;   -> 5
--      SELECT name FROM public.client_workspaces WHERE is_test ORDER BY name;
-- 3. The write guard was NOT extended (KTD4 — this is the assertion, not an oversight):
--      SELECT pg_get_functiondef('public.client_workspaces_block_client_writes()'::regprocedure)
--             LIKE '%is_test%';                                        -> f
-- 4. Re-running the UPDATE above changes 0 rows.
--
-- ─── Rollback ───
-- Revert or hold back the U2/U3 code and LEAVE the column in place. `DROP COLUMN` is safe only
-- before U2 merges and before any staff write lands: once staff flag or unflag a workspace, the
-- column is the only record of that decision and dropping it destroys it with no audit backstop.
