-- ENG-1202 — a reel's spoken words, kept once transcribed (ENG-1180), so a headline, trim or style
-- change re-renders its subtitles without paying for speech-to-text again. In the kept clip's own
-- time, with the span transcribed and the kept file they belong to: {storage_path, from, to, words}.
-- Additive only.
BEGIN;

ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS subtitle_words jsonb;

COMMIT;
