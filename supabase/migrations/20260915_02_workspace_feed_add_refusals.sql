-- ENG-646 (U8) — count the pasted sites we still cannot read, before building a page reader.
--
-- The ticket's own gate: after U1 (ENG-640, the publisher catalogue and path discovery) and U3
-- (ENG-610, the recommendation) shipped on 2026-09-14, count how many pasted sites still fail over
-- two weeks; if it is rare, the front-page reader waits. Nothing recorded a refusal until now —
-- the feeds route answered 422 with a sentence and forgot it — so there was nothing to count.
--
-- One row per refused paste: the workspace, the site's HOST (never the full address — a pasted
-- URL can carry a session token or a search a client typed), the refusal code from
-- `addWorkspaceFeed`, and when. Only the codes that mean "a site we could not read as a feed"
-- are written (`unreachable`, `not_a_feed`, `empty_feed`, `frozen_feed`); a bad URL, a duplicate,
-- or our own store failure is not a site that failed.
--
-- Written through the service client (the feeds route already holds it); REVOKE ALL from anon
-- and authenticated, the house pattern for editorial tables. Read by hand:
--   select host, code, count(*) from workspace_feed_add_refusals
--    where created_at >= '2026-09-15' group by 1, 2 order by 3 desc;

BEGIN;

CREATE TABLE IF NOT EXISTS public.workspace_feed_add_refusals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  host text NOT NULL CHECK (char_length(host) BETWEEN 1 AND 253),
  code text NOT NULL CHECK (code IN ('unreachable', 'not_a_feed', 'empty_feed', 'frozen_feed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.workspace_feed_add_refusals IS
  'ENG-646 — one row per pasted site the feeds route refused as unreadable (host + code), so the two-week count that gates the front-page reader exists.';

CREATE INDEX IF NOT EXISTS workspace_feed_add_refusals_created_idx
  ON public.workspace_feed_add_refusals (created_at DESC);

ALTER TABLE public.workspace_feed_add_refusals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_feed_add_refusals_creator_or_staff_select ON public.workspace_feed_add_refusals;
CREATE POLICY workspace_feed_add_refusals_creator_or_staff_select
  ON public.workspace_feed_add_refusals FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = workspace_feed_add_refusals.client_workspace_id
         AND w.archived_at IS NULL
         AND (w.created_by = (SELECT auth.uid()) OR public.is_staff((SELECT auth.uid())))
    )
  );
REVOKE ALL ON TABLE public.workspace_feed_add_refusals FROM anon, authenticated;

COMMIT;
