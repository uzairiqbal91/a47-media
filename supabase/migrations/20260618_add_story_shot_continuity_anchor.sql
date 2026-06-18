-- Story Studio: per-shot keyframe continuity anchoring.
-- When true (default), generating this shot's keyframe conditions Seedream on the
-- PREVIOUS shot's keyframe IN THE SAME SCENE (passed as a leading reference +
-- a "match location/lighting/look" directive) so consecutive shots in a scene
-- flow visually. The shot still renders R2V off its own approved keyframe, so
-- character references + parallel rendering are preserved.
--
-- A scene boundary is a natural cut (first shot in a scene has no prior to
-- anchor → fresh look). Set false on a shot to force a fresh look mid-scene
-- (a cutaway, reverse angle, or flashback). Default true = anchored.
ALTER TABLE story_shots
  ADD COLUMN IF NOT EXISTS continuity_anchor boolean NOT NULL DEFAULT true;
