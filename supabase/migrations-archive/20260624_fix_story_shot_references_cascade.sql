-- ============================================================
-- Story Studio — fix project deletion (pre-existing bug).
--
-- `story_shot_references.reference_asset_id` → story_reference_assets(id) was
-- ON DELETE NO ACTION, while the sibling `shot_id` FK is ON DELETE CASCADE.
-- Deleting a project cascade-deletes its reference assets, but any shot-link
-- rows still pointing at those assets block the delete → the whole
-- DELETE /api/story-studio/projects/[id] 500s for any project that has
-- references attached to shots (i.e. essentially every real project).
--
-- Fix: make the reference_asset_id FK ON DELETE CASCADE, so a removed reference
-- asset takes its shot-link rows with it (regardless of cascade order). This
-- also lets archive-on-delete actually run (it only fires after a successful
-- row delete).
--
-- ⚠ MANUAL MIGRATION — run by hand in the Supabase SQL Editor.
-- ============================================================

-- IF EXISTS so a fresh-DB / CI replay (where the constraint may carry a
-- differently auto-generated name, or not yet exist) doesn't hard-fail.
ALTER TABLE public.story_shot_references
  DROP CONSTRAINT IF EXISTS story_shot_references_reference_asset_id_fkey;

ALTER TABLE public.story_shot_references
  ADD CONSTRAINT story_shot_references_reference_asset_id_fkey
  FOREIGN KEY (reference_asset_id)
  REFERENCES public.story_reference_assets(id)
  ON DELETE CASCADE;
