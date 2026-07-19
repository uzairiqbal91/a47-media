-- Story Studio canvas: persist node drag-positions per episode.
-- One canvas per episode; jsonb maps stable node keys → {x,y}:
--   { "beat:<uuid>": {x,y}, "scene:<uuid>": {x,y}, "shot:<uuid>": {x,y},
--     "reference:<uuid>": {x,y}, "project:<id>": {x,y}, "episode-output": {x,y} }
-- Nullable, no default: a node without a saved key falls back to deterministic
-- auto-layout (build-graph). Orphan keys (after regeneration changes ids) are
-- tolerated/lazy-pruned. App caps the payload (~64KB) before PATCH.
-- No RLS change: story_episodes rows are already owner-scoped (publisher_id).

ALTER TABLE story_episodes ADD COLUMN IF NOT EXISTS positions JSONB;
