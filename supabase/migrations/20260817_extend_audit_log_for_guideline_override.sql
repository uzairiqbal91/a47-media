-- ============================================
-- Extend client_workspace_audit_log.field CHECK to admit the §15 clearance value:
--   - guideline_gate_override
-- Date: 2026-08-17
-- Plan: docs/plans/2026-08-17-1000-feat-section-15-compliance-enforcement-plan.md (U5, U7, R13)
--
-- WHY THIS MIGRATION EXISTS
-- -------------------------
-- U7 lets a staff operator publish a piece whose §15 verdict refuses, and R13 requires every use to
-- be recorded — actor, workspace, output, the rule broken, and the exact body it applied to. That
-- row goes to client_workspace_audit_log, whose `field` column carries a CHECK constraint
-- enumerating the permitted values. Without this widening the audit INSERT is rejected.
--
-- A DISTINCT VALUE FROM claim_check_override, DELIBERATELY. The two gates refuse for different
-- reasons and diverge on the outage case (KTD7: a §15 judge failure PUBLISHES; a claim-check judge
-- failure is not overridable by anyone). A shared value would make the counts surface unable to
-- say which gate a human waved through — which is exactly the operator-disposition figure U10 has
-- to report.
--
-- DEPLOY ORDERING, AND WHY GETTING IT WRONG IS SAFE HERE
-- -----------------------------------------------------
-- Widen DB first, then runtime, then TypeScript — never reverse. (Reference:
-- docs/solutions/integration-issues/pr-213-review-followup-cross-user-references-and-three-way-contract-drift.md)
--
-- If the code ships BEFORE this migration, the clearance refuses the publish because the audit
-- write failed — it fails CLOSED by construction (the same guard-6 rule as
-- src/lib/content/claim-check-override.ts), so the wrong deploy order disables the new affordance
-- rather than opening a hole. An override that publishes without leaving a record is
-- indistinguishable from a gate that was never there.
--
-- Idempotency: DROP CONSTRAINT IF EXISTS + ADD CONSTRAINT inside a single transaction so the table
-- is never briefly without a CHECK.
--
-- Pre-flight (run manually before applying; NOT part of this migration):
--   SELECT DISTINCT field FROM client_workspace_audit_log;
-- Confirm the result is a subset of the new allowed union — all nine existing values are
-- preserved, so any existing row continues to pass.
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
    'guideline_gate_override'
  ));

COMMIT;

COMMENT ON COLUMN client_workspace_audit_log.field IS
  'Which client_workspaces-related event was recorded. Original four cover workspaces metadata '
  'changes; the three editorial_guideline_* values cover the editorial-guideline pipeline; '
  'claim_check_override records an operator publishing over a completed adverse publish-time '
  'claim-check verdict (ENG-171 U7); name records a workspace rename; guideline_gate_override '
  'records A47 STAFF publishing a piece whose Section-15 compliance verdict refuses — new_value '
  'carries the output id, the rules broken, the operator disposition and a hash of the exact body '
  'acknowledged, never the body or excerpt text itself.';
