-- Add preview video URL column for hover-to-play on template cards
ALTER TABLE public.video_overlay_templates
ADD COLUMN IF NOT EXISTS preview_video_url TEXT;
