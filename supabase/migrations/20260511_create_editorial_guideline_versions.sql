-- ============================================
-- Create editorial_guideline_versions — append-only version log for the
-- per-client editorial guideline.
-- Date: 2026-05-11
-- Plan: docs/plans/2026-05-11-004-feat-editorial-guideline-pipeline-plan.md (U1)
--
-- Shape mirrors lens_versions, with two material differences:
--
--   1. `version_number` (human-facing monotonic counter) is distinct from
--      `version` (CAS optimistic-lock token). version_number increments only
--      on generation / extraction-merge / rollback — i.e. when a NEW row is
--      inserted. `version` bumps on every in-place draft edit (debounced
--      auto-save, manual field edits, transcript-draft writes). This matches
--      client_workspaces.version semantics for in-place edits, and diverges
--      from master-lens-saver.ts which uses version_number for both roles.
--      Required because R16 wants per-edit optimistic locking on the current
--      draft, while R4 + Key Decisions require version_number stability
--      across in-place edits.
--
--   2. `version_at_approval` snapshots `version` at the most recent approval,
--      so the "Edits since approval" indicator (R18) is read-cheap:
--      indicator visible iff `is_approved = true AND version > version_at_approval`.
--
-- `is_current` and `is_approved` are independent flags. Only one row per
-- parent has is_current=true. Multiple historical rows can have
-- is_approved=true — the export endpoint returns the row that is BOTH
-- is_current AND is_approved when present, falling back to the most recent
-- is_approved row otherwise (see U5 for the export logic).
--
-- `approved_by_name` is a snapshot of the approver's display name at
-- approval time — preserves the audit trail even if the publisher row is
-- later renamed or archived. Mirrors the audit-log capture pattern.
--
-- `rendered_markdown` is null on draft rows; computed and persisted at
-- Approve time by U3's editorial-guideline-approve helper.
--
-- RLS: staff-only, single FOR ALL policy (mutable via saver + approve +
-- rollback). service_role bypasses RLS automatically.
-- ============================================

-- The FK on editorial_guideline_id → editorial_guidelines(id) is added in a
-- separate migration (20260513_add_editorial_guideline_versions_fk.sql)
-- because this file sorts alphabetically BEFORE
-- 20260511_create_editorial_guidelines.sql ('_' < 's' at position 19), so a
-- fresh-DB / CI / staging clone replay would fail with "relation
-- editorial_guidelines does not exist" if the FK were inline here. The
-- deferred FK migration is idempotent — prod already has the FK from the
-- original inline definition (applied via manual Supabase MCP push) and the
-- check skips re-creation there.
CREATE TABLE IF NOT EXISTS editorial_guideline_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  editorial_guideline_id uuid NOT NULL,
  version_number int NOT NULL,
  json_payload jsonb NOT NULL,
  rendered_markdown text,
  is_current boolean NOT NULL DEFAULT false,
  is_approved boolean NOT NULL DEFAULT false,
  approved_by uuid REFERENCES publishers(id) ON DELETE SET NULL,
  approved_at timestamptz,
  approved_by_name text,
  version_at_approval int,
  version int NOT NULL DEFAULT 1,
  created_by uuid REFERENCES publishers(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT editorial_guideline_versions_version_number_unique
    UNIQUE (editorial_guideline_id, version_number)
);

COMMENT ON TABLE editorial_guideline_versions IS
  'Append-only version log for editorial_guidelines. version_number is the '
  'human-facing monotonic counter (incremented on generation / extraction-merge / '
  'rollback). version is the CAS token bumped on every in-place draft edit.';

COMMENT ON COLUMN editorial_guideline_versions.version_number IS
  'Human-facing monotonic counter (1, 2, 3, …). Increments only when a NEW '
  'row is inserted — generation, extraction-merge, or rollback. Stable '
  'across in-place draft edits.';

COMMENT ON COLUMN editorial_guideline_versions.json_payload IS
  'Structured form state — sections, status markers, transcript draft, '
  'question set. Shape governed by EditorialGuidelinePayload in '
  'src/lib/clients/editorial-guideline-types.ts.';

COMMENT ON COLUMN editorial_guideline_versions.rendered_markdown IS
  'Generated at Approve time from json_payload. Null on draft rows. '
  'The export endpoint returns this column verbatim.';

COMMENT ON COLUMN editorial_guideline_versions.is_current IS
  'Exactly one row per editorial_guideline_id has is_current=true at any '
  'time. Saver/insert helpers must mark prior rows is_current=false before '
  'flipping this flag on a new row.';

COMMENT ON COLUMN editorial_guideline_versions.is_approved IS
  'Multiple historical rows may have is_approved=true. The export endpoint '
  'prefers the row that is BOTH is_current AND is_approved; if none exists, '
  'it falls back to the most recent is_approved row.';

COMMENT ON COLUMN editorial_guideline_versions.approved_by_name IS
  'Snapshot of the approver''s display name at approval time. Preserved '
  'even if the publisher row is later renamed or archived.';

COMMENT ON COLUMN editorial_guideline_versions.version_at_approval IS
  'Snapshot of `version` at the most recent approval. Used to compute the '
  '"Edits since approval" indicator (R18): visible iff is_approved=true '
  'AND version > version_at_approval.';

COMMENT ON COLUMN editorial_guideline_versions.version IS
  'CAS optimistic-lock token, bumped on every in-place draft edit '
  '(debounced auto-save, manual field edits). Distinct from version_number '
  '(human-facing monotonic counter).';

-- Read index for the version-history list query (most callers paginate
-- non-archived versions in reverse-chrono order).
CREATE INDEX IF NOT EXISTS idx_editorial_guideline_versions_parent_active
  ON editorial_guideline_versions (editorial_guideline_id)
  WHERE archived_at IS NULL;

-- Read index for the current-version lookup
-- (WHERE editorial_guideline_id = X AND is_current = true).
CREATE INDEX IF NOT EXISTS idx_editorial_guideline_versions_current
  ON editorial_guideline_versions (editorial_guideline_id)
  WHERE is_current = true;

-- BEFORE UPDATE trigger: bump updated_at. Defined inline (rather than
-- reusing the existing update_updated_at_column helper) so this migration
-- is fully self-contained and obviously safe to re-run. Mirrors
-- trg_set_client_interview_updated_at.
CREATE OR REPLACE FUNCTION public.set_editorial_guideline_version_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_set_editorial_guideline_version_updated_at
  ON editorial_guideline_versions;
CREATE TRIGGER trg_set_editorial_guideline_version_updated_at
  BEFORE UPDATE ON editorial_guideline_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_editorial_guideline_version_updated_at();

-- ─── RLS: staff only ───
ALTER TABLE editorial_guideline_versions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can manage editorial_guideline_versions"
  ON editorial_guideline_versions;
CREATE POLICY "Staff can manage editorial_guideline_versions"
  ON editorial_guideline_versions
  FOR ALL
  TO authenticated
  USING (is_staff(auth.uid()))
  WITH CHECK (is_staff(auth.uid()));
