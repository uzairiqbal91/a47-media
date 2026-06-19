-- Story Studio: per-shot transition — how this shot FOLLOWS the previous one.
-- The storyboard LLM already produces it but the route discarded it; capture it
-- now so the render can apply continuation behaviour per boundary:
--   cut        — fresh shot, no link (default; existing rows backfill to this)
--   continuous — unbroken action; chain prev shot's last frame → this first frame
--   match_cut  — a cut that echoes the previous shot's composition/framing
ALTER TABLE story_shots
  ADD COLUMN IF NOT EXISTS transition text NOT NULL DEFAULT 'cut'
    CHECK (transition IN ('cut', 'continuous', 'match_cut'));
