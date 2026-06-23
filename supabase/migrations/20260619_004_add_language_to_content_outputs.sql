-- ============================================================================
-- Phase A / U1 — content language axis (KTD8 / R8).
-- Date: 2026-06-19
-- Plan: docs/plans/2026-06-19-001-feat-gcc-finance-content-platform-plan.md (U1, U5)
--
-- Metadata-only: a constant (non-volatile) DEFAULT adds NO table rewrite in PG11+,
-- so existing content_outputs rows backfill to 'en' instantly. lock_timeout guards
-- the live table — if it can't grab the brief ACCESS EXCLUSIVE lock within the
-- window it fails fast rather than queueing behind / blocking live writes.
-- ============================================================================

SET lock_timeout = '3s';

ALTER TABLE content_outputs
  ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'en';

COMMENT ON COLUMN content_outputs.language IS
  'BCP-47-ish content language for the generated artifact. v1.0 emits en; forward-'
  'compatible for later locales (ar/ur, Phase D). Constant default ⇒ existing rows '
  'backfill to en with no table rewrite.';

RESET lock_timeout;
