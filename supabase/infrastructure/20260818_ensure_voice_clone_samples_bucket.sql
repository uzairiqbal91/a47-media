-- Private consumer voice-clone originals. Apply through the infrastructure lane;
-- the public-schema migration replay intentionally has no storage schema.
-- Writes and signed reads are service-role only, so no storage.objects policies exist.

-- Retire the original authenticated policies that placed clone originals in the public
-- stock-preview bucket. New clone storage is service-managed in voice-clone-samples.
DROP POLICY IF EXISTS "Users can upload cloned voice samples" ON storage.objects;
DROP POLICY IF EXISTS "Users can read cloned voice samples" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete cloned voice samples" ON storage.objects;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'voice-clone-samples',
  'voice-clone-samples',
  false,
  10485760,
  ARRAY[
    'audio/wav',
    'audio/x-wav',
    'audio/mpeg',
    'audio/mp4',
    'audio/x-m4a',
    'audio/webm',
    'audio/aac'
  ]
)
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
