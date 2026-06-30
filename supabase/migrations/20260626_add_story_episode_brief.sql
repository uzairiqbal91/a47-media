-- Guided creation (brief gate): a per-episode editable "treatment" the user
-- confirms BEFORE beats are generated, which then seeds the story bible.
-- Nullable → existing episodes + a skipped/absent brief fall back to today's
-- idea-only beat generation, unchanged. Per-episode (not project) so a series'
-- episodes each get their own brief while sharing the project idea/genre/style.
--
-- APPLIED MANUALLY 2026-06-26 (Supabase SQL Editor). This file mirrors that for
-- repo parity — DDL is never run via MCP.

-- 1) The brief payload: { length, ending, tone, answers?, logline, lead, setting, confirmed }.
--    Size-guarded like beat_sheet (64KB is ample for a one-screen treatment).
ALTER TABLE story_episodes
  ADD COLUMN IF NOT EXISTS brief jsonb
  CHECK (brief IS NULL OR pg_column_size(brief) < 65536);

-- 2) New wizard step 'brief', positioned between 'idea' and 'beats'.
ALTER TABLE story_episodes DROP CONSTRAINT IF EXISTS story_episodes_current_step_check;
ALTER TABLE story_episodes ADD CONSTRAINT story_episodes_current_step_check
  CHECK (current_step IN ('idea','brief','beats','script','references','storyboard','shots','done'));

-- Verification:
--   SELECT column_name FROM information_schema.columns
--     WHERE table_name='story_episodes' AND column_name='brief';  -- expect: brief
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint
--     WHERE conname='story_episodes_current_step_check';          -- expect: includes 'brief'
