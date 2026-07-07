-- Story Studio — camera as a single source of truth (Phase 0)
-- The emotion-decided camera move (decideCameraMove) recorded per shot, echoed by
-- the storyboard LLM from the allowed set and validated against CAMERA_VOCAB keys
-- in the storyboard route. Nullable: legacy shots + any un-echoed shot fall back to
-- parsing the videoPrompt (motion board + render), so no backfill is required.
--
-- MANUAL RUN ONLY — Ken applies this in the Supabase SQL Editor (never apply_migration).
-- LOAD-BEARING: the storyboard insert writes camera_move, so this must be applied
-- before the Phase 2 code runs live or storyboard generation 500s on the missing column.

ALTER TABLE story_shots ADD COLUMN IF NOT EXISTS camera_move text;
