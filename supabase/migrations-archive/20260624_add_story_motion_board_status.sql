-- Pre-generate motion boards: add a lifecycle status so boards can be generated
-- BEFORE render (decoupled from the render submit) and the UI can show progress.
-- Free-text (no CHECK) to match the project's render_model pattern.
ALTER TABLE story_shots
  ADD COLUMN IF NOT EXISTS motion_board_status text NOT NULL DEFAULT 'none';

-- Backfill: any shot that already has a board is 'ready'.
UPDATE story_shots
  SET motion_board_status = 'ready'
  WHERE motion_board_path IS NOT NULL AND motion_board_status = 'none';
