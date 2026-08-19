-- Additive phase for private consumer voice-clone originals. Apply through the
-- infrastructure lane; the public-schema migration replay intentionally has no storage
-- schema. Legacy voice-samples policies remain until the new application, manifest copy,
-- and source cleanup have passed their gates. The separately ordered finalizer revokes them.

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
