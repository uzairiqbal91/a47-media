-- ENG-2396 / ENG-2397: Reel automation enhancements
--
-- ENG-2396: variety setting for fresh ideas each run
-- ENG-2397: story mode for character-driven Reels with no product page
--
-- Both stored in selection_criteria JSON (no schema change needed):
-- - variety: boolean — generate a fresh episode/concept on each run, taking recent runs into account
-- - story_mode: boolean — story/character mode for Reel automations (no product required, uses brand characters/voices/photos)
--
-- This migration is documentary only. The JSON column already accepts these keys.
-- The application code reads and writes them starting with this PR.

-- No-op migration for documentation
SELECT 1;
