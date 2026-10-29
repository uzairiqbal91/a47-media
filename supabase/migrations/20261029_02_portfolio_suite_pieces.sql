-- ENG-1783 (round 2) — the videos approved for the Creative Suite showcase (showcase_intake,
-- status 'published') appear on a47media.com/showcase automatically (Andre, 29 Oct). A cron copies
-- each one into the portfolio and remembers where it came from here:
--   source_intake_id  the showcase_intake row
--   source_video_url  the exact video it copied (owned_video_url at the time). A regenerated and
--                     re-approved video has a new URL, so the copy is replaced, never shown stale.
-- The public page shows such a piece only while its intake row is published with that same video,
-- and the cron deletes copies (row and files) whose video is no longer approved.
--
-- portfolio_suite_sync_skips remembers a Suite video that failed to copy, so three bad videos can
-- never hold up the rest: one is tried at most 3 times, an hour apart, until its video changes.
--
-- No foreign keys to showcase_intake: it is applied per environment on its own schedule, and this
-- must work (and stay empty) where it is missing. Service role only, like portfolio_pieces.

BEGIN;

ALTER TABLE public.portfolio_pieces ADD COLUMN IF NOT EXISTS source_intake_id uuid;
ALTER TABLE public.portfolio_pieces ADD COLUMN IF NOT EXISTS source_video_url text;

CREATE UNIQUE INDEX IF NOT EXISTS portfolio_pieces_source_intake_uidx
  ON public.portfolio_pieces (source_intake_id)
  WHERE source_intake_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.portfolio_suite_sync_skips (
  intake_id     uuid PRIMARY KEY,
  video_url     text NOT NULL,
  attempts      integer NOT NULL DEFAULT 1 CHECK (attempts > 0),
  last_error    text NOT NULL DEFAULT '',
  last_tried_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.portfolio_suite_sync_skips ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.portfolio_suite_sync_skips FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.portfolio_suite_sync_skips TO service_role;

COMMIT;
