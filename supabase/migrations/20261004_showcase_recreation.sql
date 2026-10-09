-- Staff approve no longer publishes the source clip. The row stays off Home
-- until our still and our Seedance video are stored.

BEGIN;

ALTER TABLE public.showcase_intake DROP CONSTRAINT IF EXISTS showcase_intake_status_check;

ALTER TABLE public.showcase_intake
  ADD CONSTRAINT showcase_intake_status_check
  CHECK (status IN ('pending', 'generating', 'published', 'rejected', 'failed'));

ALTER TABLE public.showcase_intake
  ADD COLUMN IF NOT EXISTS owned_video_url text,
  ADD COLUMN IF NOT EXISTS byteplus_task_id text,
  ADD COLUMN IF NOT EXISTS generation_error text,
  ADD COLUMN IF NOT EXISTS generation_claimed_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS showcase_intake_byteplus_task_id_key
  ON public.showcase_intake (byteplus_task_id)
  WHERE byteplus_task_id IS NOT NULL;

COMMENT ON TABLE public.showcase_intake IS
  'ENG-811 staff queue of public AI-video posts. Service-role writes only. Approve sets generating and recreates a still plus a Seedance 2.5 video. Home sees published rows only, and only our video.';

COMMIT;
