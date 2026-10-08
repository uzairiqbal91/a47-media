-- ENG-1044 — 480p preview, then 1080p. Home waits for a confirmed logo.
--
-- Apply on the Supabase staging branch only (ref tizwxetsanhgrwuzldim).
-- Do not run this against production (ref cfsktcwxalknmohpuocg) until promote.

BEGIN;

ALTER TABLE public.showcase_intake DROP CONSTRAINT IF EXISTS showcase_intake_status_check;

ALTER TABLE public.showcase_intake
  ADD CONSTRAINT showcase_intake_status_check
  CHECK (status IN ('pending', 'generating', 'preview', 'finalizing', 'held', 'published', 'rejected', 'failed'));

ALTER TABLE public.showcase_intake
  ADD COLUMN IF NOT EXISTS draft_task_id text,
  ADD COLUMN IF NOT EXISTS owned_prompt text,
  ADD COLUMN IF NOT EXISTS preview_video_url text,
  ADD COLUMN IF NOT EXISTS final_video_url text,
  ADD COLUMN IF NOT EXISTS logo_corner text,
  ADD COLUMN IF NOT EXISTS logo_width_ratio numeric,
  ADD COLUMN IF NOT EXISTS logo_margin_px integer;

ALTER TABLE public.showcase_intake DROP CONSTRAINT IF EXISTS showcase_intake_logo_corner_check;
ALTER TABLE public.showcase_intake
  ADD CONSTRAINT showcase_intake_logo_corner_check
  CHECK (logo_corner IS NULL OR logo_corner IN ('bottom-right', 'bottom-left', 'top-right', 'top-left'));

ALTER TABLE public.showcase_intake DROP CONSTRAINT IF EXISTS showcase_intake_logo_width_check;
ALTER TABLE public.showcase_intake
  ADD CONSTRAINT showcase_intake_logo_width_check
  CHECK (logo_width_ratio IS NULL OR (logo_width_ratio >= 0.08 AND logo_width_ratio <= 0.5));

ALTER TABLE public.showcase_intake DROP CONSTRAINT IF EXISTS showcase_intake_logo_margin_check;
ALTER TABLE public.showcase_intake
  ADD CONSTRAINT showcase_intake_logo_margin_check
  CHECK (logo_margin_px IS NULL OR (logo_margin_px >= 8 AND logo_margin_px <= 128));

COMMENT ON TABLE public.showcase_intake IS
  'ENG-1044 staff queue. First approve makes a character sheet and a 480p Seedance draft (preview). Second approve promotes that draft to 1080p (held). Home sees published rows only, after the logo corner, width, and margin are stored and the logo is burned in.';

COMMIT;
