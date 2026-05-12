-- ============================================
-- Promote idx_editorial_guideline_versions_current to a UNIQUE partial index.
-- Date: 2026-05-12
-- Plan: code-review residual dm-2 (P2)
--
-- The original definition in 20260511_create_editorial_guideline_versions.sql
-- created a non-unique partial index on `(editorial_guideline_id) WHERE
-- is_current = true`. That speeds up the current-version lookup but does NOT
-- protect against two concurrent INSERTs both flipping is_current = true on
-- their own row (the application's flip-prior-then-insert sequence is racy
-- under MVCC: both transactions can see "no other row with is_current=true"
-- before either commits, then both INSERT with is_current=true).
--
-- The optimistic-lock `version` token on each row protects in-place edits
-- against lost updates, but it does NOT serialize the insert path. Making
-- the partial index UNIQUE pushes the invariant into the database — the
-- second concurrent insert will fail with 23505 and the application can
-- retry.
--
-- Idempotent: DROP INDEX IF EXISTS / CREATE UNIQUE INDEX IF NOT EXISTS,
-- wrapped in a single transaction so the table is never briefly without the
-- integrity guard. The table is tens of rows in production — standard
-- (non-CONCURRENTLY) CREATE inside a transaction is safe and CONCURRENTLY
-- cannot run inside a transaction anyway.
-- ============================================

BEGIN;

DROP INDEX IF EXISTS idx_editorial_guideline_versions_current;

CREATE UNIQUE INDEX IF NOT EXISTS idx_editorial_guideline_versions_current
  ON editorial_guideline_versions (editorial_guideline_id)
  WHERE is_current = true;

COMMIT;

COMMENT ON INDEX idx_editorial_guideline_versions_current IS
  'UNIQUE partial index — at most one row per editorial_guideline_id may '
  'have is_current=true. DB-level guarantee against concurrent-insert races '
  'in addition to the application-side flip-prior-then-insert sequence.';
