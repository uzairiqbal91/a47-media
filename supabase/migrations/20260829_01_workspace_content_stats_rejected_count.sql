-- ENG-439 U14 — the counter column whose absence has silently broken every rejection.
--
-- APPLIED TO PROD 2026-08-29 — verified in place:
--   * column present: integer, DEFAULT 0, NOT NULL
--   * census green: all five values in content_outputs_review_status_check now have a
--     matching <status>_count column (draft, pending_review, approved, rejected, published)
--   * the statement that raised 42703 before now succeeds
--   * end to end, inside a rolled-back transaction on the "xyz-2 (test)" workspace:
--     status -> rejected, rejection_reason stored, pending_review_count 93 -> 92,
--     rejected_count 0 -> 1. Rollback confirmed clean: row back to pending_review,
--     reason null, 0 rejected rows workspace-wide, counters restored to 93 / 0.
-- Graduated from supabase/prepared/ the same day; the replay tooling must apply it, or the
-- test schemas silently diverge from prod.
--
--
-- ─── The defect ───
--
-- Rejecting a content_output has NEVER succeeded in production. Not once. The chain:
--
--   1. `content_outputs_review_status_check` admits five values:
--      draft | pending_review | approved | rejected | published.
--   2. `update_workspace_content_stats()` (baseline 0001_public_schema.sql:1309) derives its
--      target column as `<status> || '_count'` and runs it through
--      `EXECUTE format('UPDATE … SET %I = %I + 1 …')`.
--   3. `workspace_content_stats` carries only draft_count, pending_review_count,
--      approved_count, published_count. There is no rejected_count.
--   4. `content_outputs_stats_trigger` (baseline :5560) is present and ENABLED,
--      AFTER INSERT OR DELETE OR UPDATE OF review_status.
--
-- So a rejection asks Postgres to update a column that does not exist. That raises 42703
-- inside an AFTER trigger, which aborts the transaction. The route's `updateError` branch
-- returns 500 and the review never lands — and because `recordRejectionLearning` rides
-- `after()` behind a successful response, the agent has never learned from a rejection either.
--
-- Reproduced against prod on 2026-08-29 by running the exact statement the trigger builds,
-- scoped to a workspace_id matching nothing so it failed before touching a row:
--   UPDATE public.workspace_content_stats SET rejected_count = rejected_count + 1
--    WHERE workspace_id = '00000000-0000-0000-0000-000000000000'::uuid;
--   -> ERROR: 42703: column "rejected_count" does not exist
--
-- Census at the same moment: 2,064 content_outputs across FOUR statuses — draft 1,717,
-- pending_review 296, approved 45, published 6. Zero `rejected`. Zero rows carrying a
-- `rejection_reason`. The empty set is the symptom, not a usage pattern.
--
-- ─── Why add the column, and not teach the function to skip unknown statuses ───
--
-- A skip would stop the error and leave the number wrong, which is worse here than it looks:
-- `pending_review_count` is what ENG-439's phone Feed pill reads, and a rejection that
-- decrements nothing leaves the badge counting a piece the operator already dealt with. The
-- CHECK constraint and this table's columns are a contract; the fix is to honour it, not to
-- teach one side to ignore the other. After this file every value the CHECK admits has a
-- matching column, and the derivation is total.
--
-- ─── Why NOT NULL, where its four siblings are nullable ───
--
-- Deliberate, not an inconsistency to "correct" later. The trigger's arithmetic is `%I + 1`
-- and `GREATEST(%I - 1, 0)`; NULL + 1 is NULL, so a single NULL would poison the counter
-- permanently with no path back. The siblings predate that reasoning and are left alone —
-- widening them is a separate change with its own blast radius.

BEGIN;

ALTER TABLE public.workspace_content_stats
  ADD COLUMN IF NOT EXISTS rejected_count integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.workspace_content_stats.rejected_count IS
  'ENG-439 — the fifth counter. Its absence made update_workspace_content_stats() raise 42703 on every rejection, aborting the transaction, so no rejection ever persisted before 2026-08-29. Every value in content_outputs_review_status_check must have a matching <status>_count column here; adding a sixth review status without its column reintroduces the same silent break.';

-- ─── Backfill ───
--
-- A no-op by measurement (prod holds zero rejected rows, and could not hold one), written
-- anyway so the column is correct by construction rather than by that coincidence, and so a
-- second hand-run is safe. Scoped to workspaces that already have a stats row: the trigger
-- owns row creation, and inventing rows here would put stats against workspaces the trigger
-- has never seen.

UPDATE public.workspace_content_stats s
   SET rejected_count = COALESCE(c.n, 0)
  FROM (
    SELECT client_workspace_id, count(*) AS n
      FROM public.content_outputs
     WHERE review_status = 'rejected'
       AND client_workspace_id IS NOT NULL
     GROUP BY client_workspace_id
  ) c
 WHERE s.workspace_id = c.client_workspace_id
   AND s.rejected_count IS DISTINCT FROM COALESCE(c.n, 0);

COMMIT;

-- ─── Verify (prod, after hand-apply) ───
-- 1. The column exists with the right shape:
--      SELECT column_name, data_type, column_default, is_nullable
--        FROM information_schema.columns
--       WHERE table_name = 'workspace_content_stats' AND column_name = 'rejected_count';
--      -> one row: integer, 0, NO
--
-- 2. THE CENSUS — every status the CHECK admits has a counter column. This is the assertion
--    that would have caught the defect years ago, and the one to re-run after any new status:
--      SELECT v AS status,
--             to_regclass('public.workspace_content_stats') IS NOT NULL
--               AND EXISTS (SELECT 1 FROM information_schema.columns
--                            WHERE table_name = 'workspace_content_stats'
--                              AND column_name = v || '_count') AS has_column
--        FROM unnest(ARRAY['draft','pending_review','approved','rejected','published']) v;
--      -> five rows, has_column true on every one
--
-- 3. The statement that failed before now succeeds (0 rows, no error):
--      UPDATE public.workspace_content_stats SET rejected_count = rejected_count + 1
--       WHERE workspace_id = '00000000-0000-0000-0000-000000000000'::uuid;
--
-- 4. End to end, inside a transaction that is rolled back so nothing persists:
--      BEGIN;
--        UPDATE public.content_outputs SET review_status = 'rejected'
--         WHERE id = <a pending_review row>;
--        SELECT pending_review_count, rejected_count FROM public.workspace_content_stats
--         WHERE workspace_id = <that row's workspace>;   -> pending -1, rejected +1
--      ROLLBACK;
--
-- 5. Re-running this whole file changes 0 rows.
--
-- ─── Rollback ───
-- DROP COLUMN is safe ONLY while no rejection has yet landed. The moment one does, this column
-- is the only tally of it, and the pending_review_count decrement that accompanied it is not
-- reversed by dropping the column — you would be left with a permanently under-counted
-- pending_review_count and no record of why. Prefer leaving the column in place; it is inert
-- to every reader that does not select it.
