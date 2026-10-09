-- ENG-1177 review — the cleaned cover frame (before the brand layer) is kept, so a reviewer's headline
-- or style change re-brands it without paying for a second clean-up. Additive only.
BEGIN;

-- Storage path (ai_videos) of the cleaned frame, its time in the reel's kept source, and what was cleared.
ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS cover_source_path text;
ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS cover_source_seconds numeric;
ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS cover_cleared jsonb;

COMMIT;
