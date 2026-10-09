-- ENG-1172 (A2) — watch list first, then X, then wider.
--
-- 1. A brand's "never repost from" list (Andre, 9 Oct): an account a takedown or a bad experience
--    put off-limits is never used for a morning video, from any source — watch list, X search or the
--    wider search. People add and remove entries; the agent never adds one by itself. Its own table
--    (one row per account) rather than a column on the routine: `cleared_footage_accounts` is
--    replaced wholesale on every routine save, and a list that matters for takedowns must not be
--    lost to a stale form.
-- 2. The hunt gains a `searching` stage (one slot holds a top-up search) and remembers which tiers it
--    has already searched, so a tier is never paid for twice.
--
-- Service-role only, like the hunt tables; the API route re-checks the human.

BEGIN;

CREATE TABLE IF NOT EXISTS public.editorial_never_repost (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  platform            text NOT NULL CHECK (platform IN ('instagram', 'tiktok', 'x')),
  -- `@handle`, lowercase.
  handle              text NOT NULL CHECK (handle ~ '^@[a-z0-9._]{1,60}$'),
  reason              text,
  added_by            uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_workspace_id, platform, handle)
);

ALTER TABLE public.editorial_never_repost ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.editorial_never_repost FROM anon, authenticated;

ALTER TABLE public.editorial_video_hunts DROP CONSTRAINT IF EXISTS editorial_video_hunts_stage_check;
ALTER TABLE public.editorial_video_hunts ADD CONSTRAINT editorial_video_hunts_stage_check CHECK (stage IN ('watching', 'searching', 'choosing', 'done'));
ALTER TABLE public.editorial_video_hunts ADD COLUMN IF NOT EXISTS tiers_done text[] NOT NULL DEFAULT '{}';

COMMIT;
