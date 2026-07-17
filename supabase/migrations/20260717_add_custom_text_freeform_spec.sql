-- Seed the "Custom Text" base format spec for free-form agent content (#369).
--
-- APPLIED TO PROD 2026-07-17. This file is the record.
--
-- `runs.format_spec_id` is a NOT-NULL FK, so a free-form text run still needs a
-- real spec row to anchor to. Rather than a per-run ephemeral row (which would
-- grow format_specs unboundedly and can never be pruned — the FK is permanent),
-- every free-form text run points at this single reusable base spec, and the
-- actual per-run format (the operator's verbatim request + length) lives in
-- `runs.metadata.format_intent`. See src/lib/content/format-intent.ts.
--
-- is_active = false: every human format picker filters on is_active = true, so
-- this stays invisible in the settings/create/automation UIs. The agent
-- resolves it by the UNIQUE (format, spec_name) key, not through a picker.
--
-- Idempotent via the UNIQUE (format, spec_name) constraint, so replay is safe.
INSERT INTO public.format_specs (format, spec_name, spec_details, is_active)
VALUES (
  'text',
  'Custom Text',
  '{"notes": "Free-form text — the real format lives in runs.metadata.format_intent"}'::jsonb,
  false
)
ON CONFLICT (format, spec_name) DO NOTHING;
