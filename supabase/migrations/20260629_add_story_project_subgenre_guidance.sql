-- Custom drama types (option C): a user can name their own drama "type" and we
-- store an AI-drafted storytelling recipe for it (the equivalent of the built-in
-- DRAMA_SUBGENRE_GUIDANCE paragraphs), injected into every generation prompt.
--
-- story_projects.sub_genre already holds the type: for a built-in it's the enum key
-- (e.g. 'revenge'); for a custom type it's the free-text label (e.g. 'Heist comedy').
-- This adds the recipe that drives generation for custom types (NULL for built-ins,
-- which use the hardcoded guidance). No CHECK — same as sub_genre.
ALTER TABLE story_projects ADD COLUMN IF NOT EXISTS sub_genre_guidance TEXT;

-- Verify:
--   SELECT column_name, data_type, is_nullable FROM information_schema.columns
--   WHERE table_name = 'story_projects' AND column_name = 'sub_genre_guidance';
--   -- expect: sub_genre_guidance | text | YES
