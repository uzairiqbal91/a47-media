-- Story Studio: project-level visual art-direction style (the look-lock).
-- Applies to ALL genres (unlike sub_genre). NULL for existing rows = no style
-- injected (preserves current look); new projects default to 'cinematic' at the
-- create route. Validated at the app layer (zod enum) — no DB CHECK so new
-- styles can be added without a migration. Consumed by the reference-image and
-- keyframe generation prompts (prepends a style directive) to keep every
-- character/environment/keyframe in one consistent rendering style.
ALTER TABLE story_projects ADD COLUMN IF NOT EXISTS visual_style TEXT;

-- Verification:
--   SELECT column_name, data_type, is_nullable
--   FROM information_schema.columns
--   WHERE table_name = 'story_projects' AND column_name = 'visual_style';
--   -- expect: visual_style | text | YES
