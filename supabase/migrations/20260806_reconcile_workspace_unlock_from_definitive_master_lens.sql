-- U9a (R31) · One-time reconciliation: take live every workspace that already holds a Definitive
-- master lens scoped to it.
--
-- NOT APPLIED. Hand-run this AFTER the U9a code deploy, per the project's DDL convention, and
-- verify by reading production directly rather than trusting the apply's output.
--
--   set -a; . ./.env.local; set +a
--   /opt/homebrew/opt/postgresql@17/bin/psql -v ON_ERROR_STOP=1 \
--     -v expected_workspaces="$(read the count you measured, see below)" "$SUPABASE_DB_URL" \
--     -f supabase/migrations/20260806_reconcile_workspace_unlock_from_definitive_master_lens.sql
--
-- PASS `-v expected_workspaces=<n>`. Without it the positive control below only PRINTS, and this
-- file's whole safety argument rests on someone reading that number. With it, a wrong-database or
-- wildly-moved baseline aborts before the transaction opens. Measure `<n>` first:
--
--   SELECT count(*) FROM public.client_workspaces;   -- 33 on 2026-08-05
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

-- …and ASSERT it, when the operator supplies the baseline. Printing a number that nothing compares
-- is not a control: on the wrong database the count is simply different, the reconciliation matches
-- zero rows, the invariant at the bottom is satisfied vacuously, and psql exits 0. That is
-- indistinguishable from a correct run, which is the exact ambiguity this file exists to remove.
--
-- Guarded by `\if` so it stays opt-in: this file also gets replayed against an EMPTY scratch
-- database by `.github/workflows/migrations-fresh-replay.yml` and `__tests__/integration/
-- global-setup.ts`, and an unconditional non-zero assertion would fail both. CI does not pass the
-- variable, so CI keeps the old print-only behaviour; a human running it against production does not.
\if :{?expected_workspaces}
  CREATE TEMP TABLE _u9a_positive_control(expected int);
  -- Interpolated OUTSIDE any dollar-quoted string — psql does not substitute variables inside `$$`,
  -- so the value has to cross that boundary through a table rather than through the DO body.
  INSERT INTO _u9a_positive_control VALUES (:expected_workspaces);
  DO $$
  DECLARE
    actual_count   int;
    expected_count int;
  BEGIN
    SELECT expected INTO expected_count FROM _u9a_positive_control;
    SELECT count(*) INTO actual_count FROM public.client_workspaces;
    IF actual_count <> expected_count THEN
      RAISE EXCEPTION
        'U9a positive control FAILED: expected % workspaces, found %. Wrong database, or the baseline moved. Nothing has been reconciled.',
        expected_count, actual_count;
    END IF;
    RAISE NOTICE 'positive control OK: % workspaces, as expected', actual_count;
  END $$;
  DROP TABLE _u9a_positive_control;
\else
  \warn '!! No -v expected_workspaces=<n> supplied. The positive control above PRINTED but did NOT assert.'
  \warn '!! A wrong-database run will look identical to a correct one. Re-run with the baseline.'
\endif

BEGIN;

-- ══ RECONCILE ══
-- The markers delimit the reconciliation statement so it can be extracted and exercised verbatim.
-- NOTE: no such extraction test exists yet — `__tests__/integration/workspace-unlock-reconciliation.
-- test.ts` is listed in the U9 plan and has not been written. Until it is, the markers are a
-- convention for a future test, NOT a machine-checked guarantee, and this file's correctness rests
-- on the counts below plus the operator reading them. Do not read the markers as coverage.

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
      AND l.client_workspace_id = w.id    -- that lens belongs to THIS workspace …
      AND l.archived_at IS NULL           -- … and has not been retired.  All four, per R17.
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
      AND l.archived_at IS NULL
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
      AND l.archived_at IS NULL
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
        AND l.archived_at IS NULL
    );
  IF remaining <> 0 THEN
    RAISE EXCEPTION 'reconciliation left % workspace(s) holding a scoped Definitive master lens while still onboarding', remaining;
  END IF;
END $$;

COMMIT;

\echo '── post-state: the whole lifecycle column, for the record ──'
-- Split by archived_at, because the counts differ depending on whether you include archived rows and
-- an earlier version of this comment quoted one set of numbers against a query that returned the
-- other. This query is NOT filtered, so archived workspaces ARE included in the totals below —
-- the breakdown makes that explicit rather than leaving the reader to reconcile it.
SELECT onboarding_status,
       (archived_at IS NOT NULL) AS archived,
       count(*) AS workspaces
FROM public.client_workspaces
GROUP BY 1, 2 ORDER BY 1, 2;
-- Measured 2026-08-05: 33 workspaces in total, 3 of them `onboarding`, 1 of them archived. The
-- archived row's own status was never recorded, which is why this query breaks the count out rather
-- than asserting a split. Capture this table BEFORE the run and compare after: what matters is that
-- AFTER matches BEFORE except for the rows the RETURNING clause named.
-- If `onboarding` DROPS, the reconciliation did something — read the RETURNING rows above to see
-- which clients, and confirm each was one you expected to already be finished.
