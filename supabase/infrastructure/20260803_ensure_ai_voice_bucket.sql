-- AI Voice Studio — reproducible private bucket for generated voiceovers.
-- Plan: docs/plans/2026-08-03-001-feat-ai-voice-studio-plan.md
--
-- Apply through the Supabase SQL editor or infrastructure deployment lane.
-- Do not move this into supabase/migrations/: the real-Postgres replay harness
-- intentionally contains only the public schema and has no storage.buckets.
--
-- Private, unlike the public voice-samples bucket: these are user-generated
-- voiceovers, served to their owner through signed URLs. Writes are service-role
-- only (createServiceClient bypasses storage RLS) → no storage.objects policies.
--
-- Idempotent.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'ai-voice',
  'ai-voice',
  false,
  26214400,  -- 25 MB; a 10,000-char synthesis at 128kbps mono is well under 10 MB
  ARRAY['audio/mpeg','audio/wav']
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
