-- ============================================
-- Extend client_workspace_audit_log.field CHECK to admit the ENG-171 U7 value:
--   - claim_check_override
-- Date: 2026-07-26
-- Plan: docs/plans/2026-07-25-005-fix-eng171-claim-check-calibration-plan.md (U7, R6)
--
-- WHY THIS MIGRATION EXISTS
-- -------------------------
-- U7 turns a completed adverse claim-check verdict into an operator confirmation, and R6 requires
-- EVERY use to be recorded — actor, workspace, output, the verdict overridden, and the exact body it
-- applied to. That row goes to client_workspace_audit_log, whose `field` column carries a CHECK
-- constraint enumerating the permitted values (probed on prod 2026-07-25: the seven values below,
-- none of them this one). Without this widening, the audit INSERT is rejected.
--
-- DEPLOY ORDERING, AND WHY GETTING IT WRONG IS SAFE HERE
-- -----------------------------------------------------
-- Widen DB first, then runtime, then TypeScript — never reverse. (Reference:
-- docs/solutions/integration-issues/pr-213-review-followup-cross-user-references-and-three-way-contract-drift.md)
--
-- If the code ships BEFORE this migration, `resolveClaimCheckOverride` refuses the override because
-- the audit write failed — it fails CLOSED by construction (guard 6 in
-- src/lib/content/claim-check-override.ts), so the wrong deploy order disables the new affordance
-- rather than opening a hole. That is deliberate: an override that publishes without leaving a
-- record is indistinguishable from a gate that was never there.
--
-- Idempotency: DROP CONSTRAINT IF EXISTS + ADD CONSTRAINT inside a single transaction so the table
-- is never briefly without a CHECK.
--
-- Pre-flight (run manually before applying; NOT part of this migration):
--   SELECT DISTINCT field FROM client_workspace_audit_log;
-- Confirm the result is a subset of the new allowed union — all seven existing values are preserved,
-- so any existing row continues to pass.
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
    'claim_check_override'
  ));

COMMIT;

COMMENT ON COLUMN client_workspace_audit_log.field IS
  'Which client_workspaces-related event was recorded. Original four cover workspaces metadata '
  'changes; the three editorial_guideline_* values cover the editorial-guideline pipeline; '
  'claim_check_override records an operator publishing a piece over a completed adverse '
  'publish-time claim-check verdict (ENG-171 U7) — new_value carries the output id, verdict, score '
  'and a hash of the exact body acknowledged, never the body or excerpt text itself.';
