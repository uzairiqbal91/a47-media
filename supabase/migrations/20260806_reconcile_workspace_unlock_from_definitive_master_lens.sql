-- U9a (R31) · One-time reconciliation: take live every workspace that already holds a Definitive
-- master lens scoped to it.
--
-- NOT APPLIED. Hand-run this AFTER the U9a code deploy, per the project's DDL convention, and
-- verify by reading production directly rather than trusting the apply's output.
--
--   set -a; . ./.env.local; set +a
--   /opt/homebrew/opt/postgresql@17/bin/psql -v ON_ERROR_STOP=1 "$SUPABASE_DB_URL" \
--     -f supabase/migrations/20260806_reconcile_workspace_unlock_from_definitive_master_lens.sql
--
-- ─── Why it exists ───
--
-- Before U9a, guideline approval was the only writer of `onboarding_status`. After U9a, promotion
-- is. A workspace promoted BEFORE the deploy therefore holds a Definitive master lens and an
-- `onboarding` status, and nothing would ever revisit it: re-generating would promote again, but an
-- operator who has already finished the lens has no reason to. This closes that window once.
--
-- ─── Ordering: AFTER the deploy, never before ───
--
-- Run before the deploy and the old code is still live, so a guideline approved in the interval
-- would flip a workspace this has already handled — harmless — while a lens promoted in the interval
-- would NOT flip, and this would have already passed it by. Run after, and the only rows left are
-- ones the new code will handle itself on the next promotion.
--
-- ─── R31 holds by construction ───
--
-- The CAS is `onboarding_status = 'onboarding'`, and the only value written is 'onboarded'. There is
-- no path through this file that can lock a workspace that is already live. That is also why there
-- is NO safe rollback: re-locking is precisely what R31 forbids. To undo, you would have to decide
-- per workspace, by hand, and you would be reintroducing the defect.
--
-- ─── Why the output is this noisy (review defect #5) ───
--
-- Measured on prod 2026-08-05: ZERO workspaces are `onboarding` while holding a scoped Definitive
-- master lens. So the expected result is `UPDATE 0` — and `UPDATE 0` is exactly what a script that
-- silently connected to the wrong database, or was never executed at all, also produces. The
-- pre-count, the post-count, the RETURNING clause and the positive control exist so that "ran, found
-- nothing" is distinguishable from "never ran". Without them the invariant at the bottom is
-- satisfied BEFORE the statement does anything, which is a check that cannot fail.

\echo '── positive control: prove we are attached to the intended database ──'
SELECT current_database() AS database,
       current_user       AS connected_as,
       (SELECT count(*) FROM public.client_workspaces) AS total_workspaces;
-- Expected 2026-08-05: 33 workspaces. A wildly different number means the wrong database.

BEGIN;

-- ══ RECONCILE ══ (marker: the integration test extracts the statement between the markers, so a
-- hand-copied duplicate in a test cannot drift from what actually ran.)

\echo '── candidates BEFORE ──'
SELECT count(*) AS candidates_before
FROM public.client_workspaces w
WHERE w.onboarding_status = 'onboarding'
  AND EXISTS (
    SELECT 1
    FROM public.lens_versions v
    JOIN public.lenses l ON l.id = v.lens_id
    WHERE v.is_definitive
      AND v.lens_type = 'master'          -- the VERSION is a master version
      AND l.lens_type = 'master'          -- its LENS ROW is a master lens
      AND l.client_workspace_id = w.id    -- and that lens belongs to THIS workspace  (R17)
  );

\echo '── the reconciliation ──'
UPDATE public.client_workspaces w
SET onboarding_status = 'onboarded',
    onboarded_at      = COALESCE(w.onboarded_at, now())
WHERE w.onboarding_status = 'onboarding'   -- CAS. The ONLY transition this file can write.
  AND EXISTS (
    SELECT 1
    FROM public.lens_versions v
    JOIN public.lenses l ON l.id = v.lens_id
    WHERE v.is_definitive
      AND v.lens_type = 'master'
      AND l.lens_type = 'master'
      AND l.client_workspace_id = w.id
  )
RETURNING w.id, w.name, w.onboarding_status, w.onboarded_at;
-- `onboarded_by` is deliberately NOT set: no human approved these, and stamping a staff id here
-- would forge the attribution the column exists to carry. NULL reads as "reconciled, not approved".

\echo '── candidates AFTER (must be 0) ──'
SELECT count(*) AS candidates_after
FROM public.client_workspaces w
WHERE w.onboarding_status = 'onboarding'
  AND EXISTS (
    SELECT 1
    FROM public.lens_versions v
    JOIN public.lenses l ON l.id = v.lens_id
    WHERE v.is_definitive
      AND v.lens_type = 'master'
      AND l.lens_type = 'master'
      AND l.client_workspace_id = w.id
  );

-- ══ END RECONCILE ══

\echo '── invariant: no workspace was re-locked ──'
DO $$
DECLARE
  remaining int;
BEGIN
  SELECT count(*) INTO remaining
  FROM public.client_workspaces w
  WHERE w.onboarding_status = 'onboarding'
    AND EXISTS (
      SELECT 1
      FROM public.lens_versions v
      JOIN public.lenses l ON l.id = v.lens_id
      WHERE v.is_definitive
        AND v.lens_type = 'master'
        AND l.lens_type = 'master'
        AND l.client_workspace_id = w.id
    );
  IF remaining <> 0 THEN
    RAISE EXCEPTION 'reconciliation left % workspace(s) holding a scoped Definitive master lens while still onboarding', remaining;
  END IF;
END $$;

COMMIT;

\echo '── post-state: the whole lifecycle column, for the record ──'
SELECT onboarding_status, count(*) AS workspaces
FROM public.client_workspaces
GROUP BY 1 ORDER BY 1;
-- Expected 2026-08-05, before and after: onboarded 29 · onboarding 3 (+1 archived not counted here).
-- If `onboarding` DROPS, the reconciliation did something — read the RETURNING rows above to see
-- which clients, and confirm each was one you expected to already be finished.
