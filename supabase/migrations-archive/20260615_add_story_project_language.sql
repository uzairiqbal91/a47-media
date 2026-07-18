-- Story Studio: project-level spoken-script language.
-- Applies to the scene SCRIPT (the dialogue/narration that becomes voiceover);
-- visual prompts + internal planning stay English by design. NULL/'en' =
-- English. App-validated (zod enum) — no DB CHECK. The script route SELECTs it,
-- so this migration is load-bearing.
ALTER TABLE story_projects ADD COLUMN IF NOT EXISTS language TEXT;

-- Verification:
--   SELECT column_name, data_type, is_nullable
--   FROM information_schema.columns
--   WHERE table_name = 'story_projects' AND column_name = 'language';
--   -- expect: language | text | YES
