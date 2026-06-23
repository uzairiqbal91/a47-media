-- Story Studio: per-scene voiceover narration (the connective-tissue audio).
-- The scene script is TTS'd server-side (Qwen3-TTS via DashScope), hosted in
-- Supabase, and its URL referenced by the agent-handover assembly prompt.
-- narration_voice is a project-level VoiceConfig (jsonb), e.g. {"type":"stock","voiceId":"Vincent"}.
ALTER TABLE story_projects
  ADD COLUMN IF NOT EXISTS narration_voice jsonb;

ALTER TABLE story_scenes
  ADD COLUMN IF NOT EXISTS narration_audio_url text,
  ADD COLUMN IF NOT EXISTS narration_storage_path text,
  ADD COLUMN IF NOT EXISTS narration_status text NOT NULL DEFAULT 'none'
    CHECK (narration_status IN ('none', 'generating', 'ready', 'failed'));

-- DEPLOY ORDER: hand-run this in the Supabase SQL Editor BEFORE the code deploys.
-- The state route + project page unconditionally SELECT these columns, so a deploy
-- ahead of the migration 500s the whole Story Studio surface (not just narration).
--
-- ROLLBACK (apply only AFTER reverting + redeploying the code that reads these):
--   ALTER TABLE story_projects DROP COLUMN IF EXISTS narration_voice;
--   ALTER TABLE story_scenes
--     DROP COLUMN IF EXISTS narration_audio_url,
--     DROP COLUMN IF EXISTS narration_storage_path,
--     DROP COLUMN IF EXISTS narration_status;
