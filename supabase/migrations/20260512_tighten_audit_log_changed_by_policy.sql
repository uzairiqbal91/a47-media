-- ============================================
-- Tighten client_workspace_audit_log INSERT policy so `changed_by` cannot
-- be forged by staff inserting through the authenticated role.
-- Date: 2026-05-12
-- Plan: B5 / sec-06
--
-- The original policy from 20260511_create_client_workspace_audit_log.sql
-- read:
--   WITH CHECK (is_staff(auth.uid()))
-- which let any staff user INSERT a row with ANY `changed_by` uuid —
-- forging attribution for actions they didn't take. Not reachable through
-- the app UI today (the audit-log helper always passes `auth.uid()`), but
-- staff with direct PostgREST/JWT access could forge.
--
-- New policy:
--   WITH CHECK (is_staff(auth.uid()) AND changed_by = auth.uid())
--
-- This makes `changed_by` non-forgeable from the authenticated role.
-- service_role still bypasses RLS entirely — that's intentional for
-- system-triggered audit inserts (backfills, GDPR scrubs) where
-- `auth.uid() IS NULL`. A future change that loosens this needs to
-- preserve the `changed_by = auth.uid()` invariant for any authenticated-
-- role write path.
--
-- Idempotency: DROP POLICY IF EXISTS + CREATE POLICY inside BEGIN/COMMIT
-- mirrors the pattern from 20260511_extend_audit_log_for_editorial_guideline.sql
-- so the table is never briefly without an INSERT policy.
-- ============================================

BEGIN;

DROP POLICY IF EXISTS "Staff can insert audit log" ON client_workspace_audit_log;

CREATE POLICY "Staff can insert audit log" ON client_workspace_audit_log
  FOR INSERT
  TO authenticated
  WITH CHECK (
    is_staff(auth.uid())
    AND changed_by = auth.uid()
  );

COMMIT;
