-- ENG-1617 (Andre, 23 Oct) — a morning video may now come from YouTube: the first search tier searches
-- X and YouTube for the brand's topics. The candidate's platform is the post it was found as.
BEGIN;
ALTER TABLE public.editorial_video_candidates DROP CONSTRAINT IF EXISTS editorial_video_candidates_platform_check;
ALTER TABLE public.editorial_video_candidates ADD CONSTRAINT editorial_video_candidates_platform_check CHECK (platform IN ('instagram', 'tiktok', 'x', 'youtube'));
COMMIT;
