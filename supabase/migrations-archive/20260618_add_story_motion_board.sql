-- Story Studio: per-episode "motion board" — an optional sketch storyboard sheet
-- (the FLOW-STATE-FROZEN-STORM technique) generated from the episode's shots and
-- conditioned on the project's character + environment references. When present,
-- it's passed to each shot's R2V render as an extra reference to bias motion /
-- staging / consistency. Presence IS the opt-in: no board → render unchanged.
--   motion_board_url  : public display URL (ai-generated-images bucket)
--   motion_board_path : storage path, bridged into the R2V-accessible bucket at render
ALTER TABLE story_episodes
  ADD COLUMN IF NOT EXISTS motion_board_url text,
  ADD COLUMN IF NOT EXISTS motion_board_path text;
