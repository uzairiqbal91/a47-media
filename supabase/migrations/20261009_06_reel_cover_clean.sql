-- ENG-1177 (A7) — the reel's cover: whether it is the AI-cleaned frame, and why not when it is not.
-- Additive only.
BEGIN;

ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS cover_cleaned boolean NOT NULL DEFAULT false;
-- Plain words for the card: "Cover cleaned of text and logos." or why the plain frame was kept.
ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS cover_note text;

COMMIT;
