-- ============================================
-- Extend client_workspace_audit_log.field CHECK to admit the ENG-436 value:
--   - is_test
-- Date: 2026-08-28
-- Issue: ENG-436 U2 (test-client switch in the add and edit client dialogs)
--
-- APPLIED TO PROD 2026-08-28 — verified in place: the union admits is_test and still carries
-- guideline_gate_override and onboarding_source_skipped. Graduated from supabase/prepared/ the
-- same day.
--
-- WHY THIS MIGRATION EXISTS
-- -------------------------
-- U2 adds `is_test` to `PROTECTED_FIELDS` in src/lib/clients/audit-log.ts, so a staff member
-- flipping the switch leaves an audit row. It belongs there for the same reason `name` does: the
-- flag silently removes a client from the launchpad grid, the health-check counts and the
-- by-the-numbers totals, which is exactly the kind of change someone later asks about ("where did
-- that client go?"). Unlike a rename, the client is still there — it is just no longer where
-- anyone looks — so an unlogged flip is harder to reconstruct, not easier.
--
-- The CHECK admits ELEVEN values today and none of them is `is_test`, so without this widening the
-- audit INSERT is rejected.
--
-- THE UNION BELOW WAS READ OFF THE LIVE CONSTRAINT, NOT COPIED FROM THE LAST WIDENING MIGRATION.
-- DROP + ADD replaces the whole union, so every value omitted here is silently REVOKED. Reading the
-- previous migration (20260809, nine values) would have dropped `guideline_gate_override` and
-- `onboarding_source_skipped` — and the ADD would then have failed outright, because prod already
-- holds `onboarding_source_skipped` rows. Before editing this file again, run:
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint
--    WHERE conname = 'client_workspace_audit_log_field_check';
-- and start from what it returns.
--
-- DEPLOY ORDERING — AND WHY GETTING IT WRONG IS *NOT* SAFE HERE
-- ------------------------------------------------------------
-- Widen DB first, then runtime, then TypeScript — never reverse.
--
-- Exactly the ENG-266 (`name`) situation, and it fails the same way: `writePatchAuditEntries` is
-- BEST-EFFORT BY DESIGN — the PATCH has already committed by the time it runs, so a rejected audit
-- INSERT is logged and swallowed. Ship `is_test` in PROTECTED_FIELDS before this migration and
-- every flip succeeds while its audit row is silently dropped: an affordance that looks audited and
-- is not, which is worse than one that is visibly unaudited.
--
-- So: apply this migration BEFORE deploying the code that adds `is_test` to PROTECTED_FIELDS. If
-- you are reading this because test-flag flips are not appearing in the log, check that this
-- migration is applied on the environment in question before looking anywhere else.
--
-- Note this is a SECOND migration for ENG-436, separate from
-- 20260828_02_client_workspaces_test_flag.sql (the column itself). They gate different code: the
-- column gates the launchpad's read (slice B), this one gates U2's audit write.
--
-- Idempotency: DROP CONSTRAINT IF EXISTS + ADD CONSTRAINT inside a single transaction, so the table
-- is never briefly without a CHECK.
--
-- Pre-flight (run manually before applying; NOT part of this migration):
--   SELECT DISTINCT field FROM client_workspace_audit_log;
-- Confirm the result is a subset of the new allowed union — all eleven existing values are
-- preserved, so every existing row continues to pass. (Run 2026-08-28: seven distinct values in
-- use, including `onboarding_source_skipped`, all present in the union below.)
-- ============================================

BEGIN;

ALTER TABLE client_workspace_audit_log
  DROP CONSTRAINT IF EXISTS client_workspace_audit_log_field_check;

ALTER TABLE client_workspace_audit_log
  ADD CONSTRAINT client_workspace_audit_log_field_check
  CHECK (field IN (
    'am_user_id',
    'editorial_owner_name',
    'next_refresh_due',
    'definitive_transition',
    'editorial_guideline_generated',
    'editorial_guideline_approved',
    'editorial_guideline_rolled_back',
    'claim_check_override',
    'name',
    'guideline_gate_override',
    'onboarding_source_skipped',
    'is_test'
  ));

COMMIT;

COMMENT ON COLUMN client_workspace_audit_log.field IS
  'Which client_workspaces-related event was recorded. Original four cover workspaces metadata '
  'changes; the three editorial_guideline_* values cover the editorial-guideline pipeline; '
  'claim_check_override records an operator publishing a piece over a completed adverse '
  'publish-time claim-check verdict (ENG-171 U7) — new_value carries the output id, verdict, score '
  'and a hash of the exact body acknowledged, never the body or excerpt text itself; `name` records '
  'a client workspace rename (ENG-266), old_value and new_value carrying the display names; '
  'guideline_gate_override and onboarding_source_skipped record their own operator overrides; '
  '`is_test` records a staff member flagging or unflagging a workspace as a test client (ENG-436), '
  'old_value and new_value carrying the booleans — the flip removes the client from the Mission '
  'Control launchpad and its totals, so it is recorded rather than silent.';

-- ─── Verify (after apply) ───
-- 1. The union admits is_test:
--      SELECT pg_get_constraintdef(oid) LIKE '%is_test%'
--        FROM pg_constraint WHERE conname = 'client_workspace_audit_log_field_check';   -> t
-- 2. Every existing row still passes (the constraint was re-added, so this is already proven by a
--    successful COMMIT — the ADD CONSTRAINT validates the whole table).
