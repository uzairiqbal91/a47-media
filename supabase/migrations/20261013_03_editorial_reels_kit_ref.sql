-- ENG-1288 (V12 M2, parent ENG-1276) — the video style (kit) a morning reel was made in.
--
-- With MORNING_VIDEO_KITS_ENABLED on, a morning reel is drawn in the brand's video style (a kit in
-- `brand_reel_styles`, or a ready-made look `preset:<id>`), and that choice is stamped here so a
-- reviewer's later headline, trim or swap re-renders in the same look. Null = the old reel look
-- (`template` / `style_id`), which a reel made before the switch keeps.
--
-- Additive only; service-role only, as the table already is.

ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS kit_ref text;
