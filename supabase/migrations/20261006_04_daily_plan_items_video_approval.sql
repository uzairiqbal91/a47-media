-- ENG-1039 / ENG-1030 — a video posts only after a PERSON approved the finished video.
--
-- Andre, 5 Oct 2026 (ENG-1030): a finished video is held unless a person approved it, under both
-- routine settings ("post it" and "don't post it"), even when the story pick was kept. Keeping the
-- story is not enough. So the approval of the finished video is its own fact, separate from
-- `decision` (the story) and from `auto_approved` (silence).
--
-- Written only by the card's "Approve video" action, as the signed-in person. The deadline sweep
-- reads it (`decideConfirmation`) and never writes it. Nullable: NULL means nobody approved.

BEGIN;

ALTER TABLE public.daily_plan_items
  ADD COLUMN IF NOT EXISTS video_approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS video_approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.daily_plan_items.video_approved_at IS
  'ENG-1039: when a person approved the FINISHED video. NULL = not approved, so the video is held at confirmation under any routine setting (ENG-1030).';
COMMENT ON COLUMN public.daily_plan_items.video_approved_by IS
  'ENG-1039: the person who approved the finished video. Never the service identity.';

COMMIT;
