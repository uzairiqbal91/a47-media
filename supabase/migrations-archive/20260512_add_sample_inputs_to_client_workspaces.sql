-- Add a JSONB column on client_workspaces to persist the raw writing samples
-- the AM pastes into SampleStep before clicking "Generate Sample Lens".
--
-- Why on client_workspaces and not on lenses: the samples exist before the
-- first Sample Lens version is generated, so there's no lens row yet to hang
-- them on. They're also part of the workspace's onboarding state, alongside
-- the interview transcript draft (which lives on client_interviews.transcript
-- via a separate fix in PATCH /api/clients/[workspaceId]/interview).
--
-- Shape: string[] — each element is one writing sample. v1 cap of 10 samples
-- × ~5KB each = ~50KB per workspace, comfortable in JSONB.
--
-- Idempotent: IF NOT EXISTS makes re-runs safe.

ALTER TABLE client_workspaces
  ADD COLUMN IF NOT EXISTS sample_inputs jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN client_workspaces.sample_inputs IS
  'Raw writing samples (string[]) pasted into the Sample step before lens '
  'generation. Persisted so the AM does not have to re-paste after a page '
  'reload. Cleared independently of lens_versions — the generated lens is '
  'the durable artifact; sample_inputs is a working draft.';
