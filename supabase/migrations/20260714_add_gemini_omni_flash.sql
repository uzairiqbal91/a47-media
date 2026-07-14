-- Gemini Omni Flash — new AI Videos provider (Google Developer API).
-- Widens the model + provider CHECK constraints on ai_video_generations.
-- Additive: keeps every existing value; adds 'gemini-omni-flash' + 'google'.
--
-- MANUAL RUN ONLY — Ken applies this in the Supabase SQL Editor (never apply_migration).
-- LOAD-BEARING: the route inserts model='gemini-omni-flash' / provider='google', so this
-- must be applied before the code runs live or the insert 500s on the CHECK violation.
-- (reupload_status already allows 'completed'; completed_via has no CHECK — no change needed.)

ALTER TABLE ai_video_generations DROP CONSTRAINT IF EXISTS ai_video_generations_model_check;
ALTER TABLE ai_video_generations ADD CONSTRAINT ai_video_generations_model_check CHECK (
  model IN (
    'seedance-1-5', 'seedance-2-0', 'seedance-2-0-fast',
    'wan-2-6-t2v', 'wan2.7-t2v', 'wan2.7-i2v', 'wan2.7-r2v',
    'happyhorse-1.0-t2v', 'happyhorse-1.0-i2v', 'happyhorse-1.0-r2v', 'happyhorse-1.0-video-edit',
    'happyhorse-1.1-t2v', 'happyhorse-1.1-i2v', 'happyhorse-1.1-r2v',
    'gemini-omni-flash'
  )
);

ALTER TABLE ai_video_generations DROP CONSTRAINT IF EXISTS ai_video_generations_provider_check;
ALTER TABLE ai_video_generations ADD CONSTRAINT ai_video_generations_provider_check CHECK (
  provider IN ('byteplus', 'dashscope', 'google')
);
