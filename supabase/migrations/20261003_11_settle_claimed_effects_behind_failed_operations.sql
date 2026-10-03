-- ENG-923 — one-off cleanup: effect rows left `claimed` behind operations that all ended `failed`.
--
-- Before the ENG-923 executor fix, a handler that settled its (first) operation `failed` — a research
-- that found no usable source, a pipeline `prepare` refusal, an image edit on a stale render — left
-- the parent effect `claimed` with its lease expired. A `claimed` effect counts as pending work, so
-- since ENG-1019 a Stop on a task holding one stays `cancelling` forever instead of settling.
--
-- Decision (Andre, 3 Oct): fix the code and settle the existing rows on staging and production.
--
-- The safe rule — an effect is settled `failed` ONLY when ALL of these hold:
--   * the effect is `claimed` and its lease has expired (no live executor holds it);
--   * the effect's own submission never began (`submission_started_at IS NULL`; the ledger refuses
--     `failed` after it, because that outcome is unknown);
--   * it has at least one operation, and EVERY operation is `failed` with no submission begun —
--     none `pending`, `claimed`, `submitted`, `succeeded`, `indeterminate`, `cancel_requested`.
-- Everything else (mixed operations, an `indeterminate` one, a `succeeded` one) is left exactly as it
-- is: unknown effects are observed or escalated, never treated as failed.
--
-- Money: nothing. Only `state`, the claim/lease columns, `completed_at`, `safe_error` (kept, or the
-- failed operation's own error when the effect had none) and `updated_at` change. No credit column is
-- written, no refund path runs, no task row is touched. Idempotent: a second run matches nothing.

WITH stuck AS (
  SELECT e.id
    FROM agent_runtime.effects e
   WHERE e.state = 'claimed'
     AND e.lease_expires_at < now()
     AND e.submission_started_at IS NULL
     AND EXISTS (
           SELECT 1 FROM agent_runtime.effect_operations o WHERE o.effect_id = e.id
         )
     AND NOT EXISTS (
           SELECT 1
             FROM agent_runtime.effect_operations o
            WHERE o.effect_id = e.id
              AND (o.state <> 'failed' OR o.submission_started_at IS NOT NULL)
         )
     FOR UPDATE OF e
)
UPDATE agent_runtime.effects e
   SET state = 'failed',
       safe_error = COALESCE(
         e.safe_error,
         (SELECT o.safe_error
            FROM agent_runtime.effect_operations o
           WHERE o.effect_id = e.id
           ORDER BY o.updated_at DESC
           LIMIT 1)
       ),
       claim_token = NULL,
       lease_expires_at = NULL,
       completed_at = now(),
       updated_at = now()
  FROM stuck
 WHERE e.id = stuck.id
   AND e.state = 'claimed';

-- ─── Dry run (run BEFORE, on both databases; read-only) ───
--
--   SELECT e.tool_name, count(*)
--     FROM agent_runtime.effects e
--    WHERE e.state = 'claimed' AND e.lease_expires_at < now() AND e.submission_started_at IS NULL
--      AND EXISTS (SELECT 1 FROM agent_runtime.effect_operations o WHERE o.effect_id = e.id)
--      AND NOT EXISTS (SELECT 1 FROM agent_runtime.effect_operations o WHERE o.effect_id = e.id
--                       AND (o.state <> 'failed' OR o.submission_started_at IS NOT NULL))
--    GROUP BY 1 ORDER BY 1;
--
-- ─── Verify (run AFTER, on both databases) ───
--
--   The dry-run query above returns no rows, and the credit columns of the settled rows are unchanged
--   (they were all 0 on staging and production when this was written).
