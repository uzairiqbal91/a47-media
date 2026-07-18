-- ============================================
-- Extend client_workspace_audit_log.field CHECK to admit three new values
-- emitted by the editorial-guideline pipeline:
--   - editorial_guideline_generated
--   - editorial_guideline_approved
--   - editorial_guideline_rolled_back
-- Date: 2026-05-11
-- Plan: docs/plans/2026-05-11-004-feat-editorial-guideline-pipeline-plan.md (U1)
--
-- The CHECK constraint in 20260511_create_client_workspace_audit_log.sql is
-- the broadest contract — widen DB first, then runtime, then TypeScript,
-- never reverse. (Reference:
-- docs/solutions/integration-issues/pr-213-review-followup-cross-user-references-and-three-way-contract-drift.md)
--
-- Idempotency: DROP CONSTRAINT IF EXISTS + ADD CONSTRAINT inside a single
-- transaction so the table is never briefly without a CHECK. (Reference:
-- the same solution doc — a non-transactional drop+add leaves a window
-- where rows could be inserted with values neither the old nor the new
-- constraint would permit.)
--
-- Pre-flight (run manually before applying; NOT part of this migration):
--   SELECT DISTINCT field FROM client_workspace_audit_log;
-- Confirm the result is a subset of the new allowed union (the existing
-- four values are all preserved, so any existing row will continue to pass).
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
    'editorial_guideline_rolled_back'
  ));

COMMIT;

COMMENT ON COLUMN client_workspace_audit_log.field IS
  'Which client_workspaces-related event was recorded. Original four '
  'cover workspaces metadata changes; the three editorial_guideline_* '
  'values cover the editorial-guideline pipeline (generation, approval, '
  'rollback).';
