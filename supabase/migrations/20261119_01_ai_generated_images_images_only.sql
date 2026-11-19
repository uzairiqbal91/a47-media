-- ENG-2124 item 3 — the ai-generated-images bucket accepts pictures only.
--
-- The bucket holds generated images, chat photos, reference uploads, carousel uploads, video
-- frames and background cut-outs. Every write path sends JPEG, PNG or WebP (videos go to
-- ai_videos). Production on 19 Nov 2026: 7,224 images (JPEG, PNG, WebP) and 8 audio files from
-- July, none over 10 MB. Staging: the same, plus one hand-uploaded proof clip from September.
--
-- The 10 MB file_size_limit is already set on both projects (Andre, 19 Nov: keep 10 MB, images
-- only). This sets it again so a fresh database matches, and adds the type list. GIF is allowed
-- as a picture even though nothing writes one today. Existing files are not touched: the list
-- only applies to new uploads.
--
-- Not billing. Apply on staging, then production.

UPDATE storage.buckets
SET file_size_limit = 10485760,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
WHERE id = 'ai-generated-images';

-- Check:
--   SELECT file_size_limit, allowed_mime_types FROM storage.buckets WHERE id = 'ai-generated-images';
