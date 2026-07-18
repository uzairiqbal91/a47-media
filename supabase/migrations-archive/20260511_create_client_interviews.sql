-- ============================================
-- Create client_interviews — one row per interview session for a client
-- workspace. Refresh cycles append new rows, never overwrite.
-- Date: 2026-05-11
-- Plan: docs/plans/2026-05-11-001-feat-clients-section-house-lens-pipeline-plan.md (U2)
--
-- Holds the AM-finalised question list, captured answers (whether typed
-- manually or extracted from a transcript), and per-field "extracted from
-- transcript" provenance flags. Staff-only RLS — direct authenticated
-- access goes through createStaffWorkspaceClient (U3).
-- ============================================

CREATE TABLE IF NOT EXISTS client_interviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES client_workspaces(id) ON DELETE CASCADE,
  am_user_id uuid REFERENCES publishers(id) ON DELETE SET NULL,
  interview_date timestamptz,
  transcript text, -- nullable when capture is manual (AM types answers directly)
  interview_question_set jsonb NOT NULL DEFAULT '{}'::jsonb,
  captured_answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  field_origin_flags jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

COMMENT ON TABLE client_interviews IS
  'One row per interview session for a client_workspace. Refresh cycles add '
  'new rows, never overwrite — so we keep the full history of how the lens '
  'evolved. Staff-only access; created/read via createStaffWorkspaceClient.';

COMMENT ON COLUMN client_interviews.transcript IS
  'Raw interview transcript (nullable when AM captures answers manually). '
  'Sanitized before passing to any AI prompt — see sanitizeTranscript in U6.';

COMMENT ON COLUMN client_interviews.interview_question_set IS
  'JSONB snapshot of the AM-finalised questions for THIS session (the same '
  'six sections may vary slightly per client). Stored alongside answers so '
  'we know which question each answer responded to.';

COMMENT ON COLUMN client_interviews.captured_answers IS
  'JSONB with the six section fields plus additional_notes. Shape mirrors '
  'interview_question_set keys.';

COMMENT ON COLUMN client_interviews.field_origin_flags IS
  'Per-field boolean — true when the value was auto-extracted from the '
  'transcript (so the UI can render an "extracted" badge that the AM can '
  'override).';

-- Indexes: workspace lookups, with archived rows excluded by default.
CREATE INDEX IF NOT EXISTS idx_client_interviews_workspace_id
  ON client_interviews (client_workspace_id) WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_client_interviews_workspace_active
  ON client_interviews (client_workspace_id, created_at DESC) WHERE archived_at IS NULL;

-- BEFORE UPDATE trigger: bump updated_at. Defined inline (rather than reusing
-- the existing update_updated_at_column helper) so this migration is fully
-- self-contained and obviously safe to re-run.
CREATE OR REPLACE FUNCTION set_client_interview_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_set_client_interview_updated_at ON client_interviews;
CREATE TRIGGER trg_set_client_interview_updated_at
  BEFORE UPDATE ON client_interviews
  FOR EACH ROW
  EXECUTE FUNCTION set_client_interview_updated_at();

-- ─── RLS: staff only ───
ALTER TABLE client_interviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can manage client_interviews" ON client_interviews;
CREATE POLICY "Staff can manage client_interviews" ON client_interviews
  FOR ALL
  TO authenticated
  USING (is_staff(auth.uid()))
  WITH CHECK (is_staff(auth.uid()));
