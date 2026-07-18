-- Story Studio: optional drama sub-type on a project.
-- Only meaningful when genre = 'fictional_drama'; NULL for all other genres and
-- for existing rows. Validated at the app layer (zod enum) — no DB CHECK so new
-- sub-types can be added without a migration. Consumed by the beat/script/
-- reference/storyboard generation prompts (appends a sub-type guidance block).
ALTER TABLE story_projects ADD COLUMN IF NOT EXISTS sub_genre TEXT;

-- Verification:
--   SELECT column_name, data_type, is_nullable
--   FROM information_schema.columns
--   WHERE table_name = 'story_projects' AND column_name = 'sub_genre';
--   -- expect: sub_genre | text | YES
