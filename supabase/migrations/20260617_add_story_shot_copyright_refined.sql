-- Story Studio: track whether a shot's motion prompt has already been rewritten
-- by the copyright refiner. Drives escalation: a copyright failure with
-- copyright_refined = false → offer "Refine prompt & retry" (prompt is the
-- likely trigger); a copyright failure with copyright_refined = true → the
-- prompt is already clean, so the KEYFRAME or a REFERENCE IMAGE is the trigger
-- and the UI points the user at regenerating the image instead.
--
-- Reset to false on every fresh render attempt (submitShotRender CAS claim);
-- set true only by the refine-copyright route after it re-queues the rewrite.
ALTER TABLE story_shots
  ADD COLUMN IF NOT EXISTS copyright_refined boolean NOT NULL DEFAULT false;
