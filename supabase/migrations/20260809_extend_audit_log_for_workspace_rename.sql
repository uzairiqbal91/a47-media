-- ============================================
-- Extend client_workspace_audit_log.field CHECK to admit the ENG-266 value:
--   - name
-- Date: 2026-08-09
-- Issue: ENG-266 (a client workspace cannot be renamed after creation)
--
-- WHY THIS MIGRATION EXISTS
-- -------------------------
-- ENG-266 adds the first rename affordance for a client workspace. Both PATCH routes have always
-- ACCEPTED `name`, and `client_workspaces_block_client_writes` deliberately does not cover it — the
-- original migration's own verification script asserts a rename must keep working. So the column was
-- always mutable and a rename was always UNLOGGED: `PROTECTED_FIELDS` in src/lib/clients/audit-log.ts
-- carried only am_user_id, editorial_owner_name and next_refresh_due.
--
-- Renaming a client is exactly the kind of change someone later asks about ("who called them that?"),
-- so it belongs in the audit log. Probed on prod 2026-08-09: the CHECK admits the eight values below
-- and none of them is `name`, so without this widening the audit INSERT is rejected.
--
-- DEPLOY ORDERING — AND WHY GETTING IT WRONG IS *NOT* SAFE HERE
-- ------------------------------------------------------------
-- Widen DB first, then runtime, then TypeScript — never reverse.
--
-- Unlike 20260726 (claim_check_override), the wrong order does NOT fail closed. `logProtectedFieldChanges`
-- is BEST-EFFORT BY DESIGN: the primary mutation has already committed by the time it runs, so a
-- rejected audit INSERT is logged and swallowed. Ship `name` in PROTECTED_FIELDS before this migration
-- and every rename succeeds while its audit row is silently dropped — an affordance that looks audited
-- and is not, which is worse than one that is visibly unaudited.
--
-- So: apply this migration BEFORE deploying the code that adds `name` to PROTECTED_FIELDS. If you are
-- reading this because renames are not appearing in the log, check that this migration is applied on
-- the environment in question before looking anywhere else.
--
-- Idempotency: DROP CONSTRAINT IF EXISTS + ADD CONSTRAINT inside a single transaction, so the table is
-- never briefly without a CHECK.
--
-- Pre-flight (run manually before applying; NOT part of this migration):
--   SELECT DISTINCT field FROM client_workspace_audit_log;
-- Confirm the result is a subset of the new allowed union — all eight existing values are preserved,
-- so every existing row continues to pass.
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
    'name'
  ));

COMMIT;

COMMENT ON COLUMN client_workspace_audit_log.field IS
  'Which client_workspaces-related event was recorded. Original four cover workspaces metadata '
  'changes; the three editorial_guideline_* values cover the editorial-guideline pipeline; '
  'claim_check_override records an operator publishing a piece over a completed adverse '
  'publish-time claim-check verdict (ENG-171 U7) — new_value carries the output id, verdict, score '
  'and a hash of the exact body acknowledged, never the body or excerpt text itself; `name` records '
  'a client workspace rename (ENG-266), old_value and new_value carrying the display names.';
