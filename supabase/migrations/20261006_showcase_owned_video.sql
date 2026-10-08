-- Customer Home plays our copy of an approved Seedance clip.
-- review_video_url stays the source file for the reviewer page only.
-- ai_videos and ai-generated-images are private; the app signs playback URLs.

ALTER TABLE public.showcase_intake
  ADD COLUMN IF NOT EXISTS owned_video_url text,
  ADD COLUMN IF NOT EXISTS preview_video_url text,
  ADD COLUMN IF NOT EXISTS final_video_url text;

COMMENT ON COLUMN public.showcase_intake.review_video_url IS
  'Source clip for Showcase review only. Customer Home must not select this column.';

COMMENT ON COLUMN public.showcase_intake.owned_video_url IS
  'Durable pointer to our copy in the private ai_videos bucket at showcase/<id>.mp4. Home signs it.';
