-- Enforce file size + MIME limits on the ai_videos bucket server-side.
-- Prevents clients from bypassing the 50MB cap in upload-video/route.ts
-- by lying about fileSize — Supabase rejects the upload at storage layer.
UPDATE storage.buckets
SET
  file_size_limit = 52428800,  -- 50 MB (matches MAX_VIDEO_SIZE in upload-video/route.ts)
  allowed_mime_types = ARRAY[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/bmp',
    'video/mp4',
    'video/quicktime',
    'audio/mpeg',
    'audio/wav',
    'audio/x-wav'
  ]
WHERE id = 'ai_videos';
