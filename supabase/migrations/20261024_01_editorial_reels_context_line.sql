-- ENG-1625 (ENG-1620 piece 3; Andre, 24 Oct) — the brand layer on a reposted clip is on-screen text: the
-- headline plus ONE line of context under it, in the same box. The line as written (or as a reviewer set
-- it); null = none. Whether it went on the video is `layout.contextShown`.
BEGIN;
ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS context_line text;
ALTER TABLE public.editorial_reels DROP CONSTRAINT IF EXISTS editorial_reels_context_line_length;
ALTER TABLE public.editorial_reels ADD CONSTRAINT editorial_reels_context_line_length CHECK (context_line IS NULL OR char_length(context_line) <= 200);
COMMIT;
