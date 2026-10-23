-- ENG-1617 — a reel may credit a YouTube creator: the clean-copy hunt now searches YouTube too, and the
-- caption credits the earliest poster of the same footage, who may be a YouTube channel. The reel's
-- `platform` is whom it credits ("🎥 @creator on YouTube"); the file is the clean copy kept beside it.
BEGIN;
ALTER TABLE public.editorial_reels DROP CONSTRAINT IF EXISTS editorial_reels_platform_check;
ALTER TABLE public.editorial_reels ADD CONSTRAINT editorial_reels_platform_check CHECK (platform IN ('instagram', 'tiktok', 'x', 'youtube'));
COMMIT;
