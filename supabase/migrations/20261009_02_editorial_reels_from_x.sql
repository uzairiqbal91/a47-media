-- ENG-1170 (A0) — a morning video may now come from X (the top-up search, ENG-1172; downloaded free
-- from X's public embed endpoint). Credit stays in the caption ("🎥 @creator on X").
BEGIN;
ALTER TABLE public.editorial_reels DROP CONSTRAINT IF EXISTS editorial_reels_platform_check;
ALTER TABLE public.editorial_reels ADD CONSTRAINT editorial_reels_platform_check CHECK (platform IN ('instagram', 'tiktok', 'x'));
COMMIT;
