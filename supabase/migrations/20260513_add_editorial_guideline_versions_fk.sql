-- ============================================
-- Add editorial_guideline_versions.editorial_guideline_id FK to
-- editorial_guidelines(id).
-- Date: 2026-05-13
-- Plan: code-review residuals (P1 dm-1)
--
-- The original 20260511_create_editorial_guideline_versions.sql migration
-- declared this FK inline, but its filename sorts alphabetically BEFORE
-- 20260511_create_editorial_guidelines.sql ('_' < 's' at position 19 of
-- the basename). A fresh-DB / CI / staging clone / disaster-recovery
-- `supabase db push` applies migrations in lex order — the _versions file
-- runs first, the inline FK references editorial_guidelines (not yet
-- created), and the bootstrap fails with "relation does not exist".
--
-- Prod was unaffected because migrations were applied manually via Supabase
-- MCP in dependency order, but every fresh environment was blocked.
--
-- Fix: drop the inline FK from the _versions migration (now just a NOT NULL
-- column), defer the FK to this migration which lex-sorts after BOTH parent
-- and child table creations.
--
-- Idempotent: on prod the FK already exists with auto-generated name
-- `editorial_guideline_versions_editorial_guideline_id_fkey` (the Postgres
-- default for inline column-level REFERENCES). The IF NOT EXISTS check
-- spans any FK constraint on the column, regardless of name, so prod is a
-- no-op. Fresh DB lands the FK under the explicit name below.
-- ============================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_attribute a
      ON a.attrelid = c.conrelid
     AND a.attnum = ANY(c.conkey)
    WHERE c.conrelid = 'public.editorial_guideline_versions'::regclass
      AND c.contype = 'f'
      AND a.attname = 'editorial_guideline_id'
  ) THEN
    ALTER TABLE public.editorial_guideline_versions
      ADD CONSTRAINT editorial_guideline_versions_editorial_guideline_id_fkey
      FOREIGN KEY (editorial_guideline_id)
      REFERENCES public.editorial_guidelines(id)
      ON DELETE CASCADE;
  END IF;
END $$;

COMMENT ON COLUMN public.editorial_guideline_versions.editorial_guideline_id IS
  'FK to editorial_guidelines(id) with ON DELETE CASCADE. Constraint added '
  'in 20260513_add_editorial_guideline_versions_fk.sql (deferred from the '
  '_versions table-creation migration to fix lex-order bootstrap, dm-1).';
