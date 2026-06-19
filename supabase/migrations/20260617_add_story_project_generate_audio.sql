-- Story Studio: per-project "generate audio" render setting.
-- User choice at project creation (Story Studio landing dialog). Controls the
-- video model's NATIVE audio generation at render time:
--   • Seedance 2.0  → maps to the `generate_audio` request flag (routeShot).
--   • HappyHorse R2V → produces native audio regardless (no toggle exposed by
--     DashScope); this column is a no-op for it but kept project-wide for a
--     single, predictable user-facing control.
-- Default TRUE: audio on by default (users were surprised Seedance was silent).
-- Legacy rows backfill to TRUE so existing projects gain audio on next render.
ALTER TABLE story_projects
  ADD COLUMN IF NOT EXISTS generate_audio boolean NOT NULL DEFAULT true;
