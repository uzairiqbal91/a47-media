-- Story Studio: per-shot ENDING keyframe — for match_cut (Phase 3).
-- A shot a `match_cut` follows needs its own ending still so the next shot can
-- echo its composition, and so the shot can be pinned (first+last) to actually
-- END on it. end_image_prompt is a STATIC closing-frame description (from the
-- storyboard LLM); the keyframe columns mirror the opening keyframe.
-- (continuous needs none of this — it reuses the next shot's opening keyframe.)
ALTER TABLE story_shots
  ADD COLUMN IF NOT EXISTS end_image_prompt text,
  ADD COLUMN IF NOT EXISTS end_keyframe_url text,
  ADD COLUMN IF NOT EXISTS end_keyframe_storage_path text,
  ADD COLUMN IF NOT EXISTS end_keyframe_status text NOT NULL DEFAULT 'none'
    CHECK (end_keyframe_status IN ('none', 'generating', 'ready', 'approved', 'failed'));
