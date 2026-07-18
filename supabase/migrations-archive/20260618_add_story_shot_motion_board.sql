-- Story Studio: PER-SHOT motion board. Each shot gets its own sketch pose-sheet
-- built from that shot's (timecoded) motion prompt + the project's character /
-- environment references, to guide that single shot's movement. When present,
-- it's prepended to the shot's R2V references at render. Presence is the opt-in.
-- (Supersedes the earlier episode-level board on story_episodes — those columns
--  are now unused and may be dropped later.)
ALTER TABLE story_shots
  ADD COLUMN IF NOT EXISTS motion_board_url text,
  ADD COLUMN IF NOT EXISTS motion_board_path text;
