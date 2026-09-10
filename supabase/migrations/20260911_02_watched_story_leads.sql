-- ENG-606 (ENG-594 U10 step 4) — a watch-list story we are still waiting for the press to report.
--
-- APPLIED 2026-09-11 to PRODUCTION (cfsktcwxalknmohpuocg) and STAGING (tizwxetsanhgrwuzldim).
-- Verified on BOTH: table present, RLS on, one SELECT policy, zero grants to anon/authenticated,
-- partial index present. The verify block at the foot is the query set that was run.
--
-- ⚠ Two older migrations in this directory still claim "NOT APPLIED ANYWHERE YET" for tables that
--   are live. Do not read any such line as evidence — check `to_regclass` first.
--
-- ─── What this is for ───
--
-- U10 step 2 shows a story nobody has reported. This is the payoff: when a paper the client already
-- reads writes it up, the story comes back as an ORDINARY MAKEABLE PIECE, credited —
--
--     "Your accounts had this 2 days before Gulf News."
--
-- Andre's call, 2026-09-11: always credit, never only when the lead was long. That sentence is the
-- whole reason a client pays for a watch list, and it cannot be produced without remembering when
-- we first saw the story — which is a fact about a morning that has already passed.
--
-- ─── Why 3 days ───
--
-- Andre's call, matching the not-a-repeat window the gates already use. After three mornings with
-- no coverage a story is either not a story or has gone cold, and a watch list that accumulates
-- stale rumours forever makes the section unreadable.
--
-- The window runs from `first_seen_at`, NOT from the last sighting. A story re-detected every
-- morning would otherwise renew its own lease and never expire.
--
-- ─── One row per STORY, not per post ───
--
-- A story is a cluster, and the cluster changes between mornings: new posts arrive and
-- `clusterByStory` promotes whichever has the most engagement to lead. So the same story arrives
-- tomorrow under a different permalink.
--
-- Rows are therefore matched by `sameStory` on `title` — ENG-600's matcher, the same one that
-- groups the posts and matches a story to a news article. A second notion of sameness disagrees
-- with the first exactly where nothing tests it. `post_url` is kept for display and for the
-- dismissal join, never as the identity.
--
-- There is deliberately NO unique constraint on the text: two near-identical captions are a
-- clustering near-miss rather than a database error, and a constraint here would turn one into a
-- failed morning.
--
-- ─── `resolved_at` closes a lead; it does not delete it ───
--
-- A resolved lead stops being watched and stops appearing in the section — the press HAS reported
-- it, so "nobody has reported this" would be false about it from that moment, whether or not the
-- model went on to pick the story. The row survives so the credit can be recomputed and so a
-- question about last week is answerable.

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- watched_story_leads — a story the watch list found, waiting for the press.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.watched_story_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,

  -- The lead caption's first line. THE IDENTITY, matched with `sameStory` rather than by equality.
  title text NOT NULL CHECK (title <> ''),

  -- The lead permalink when first seen. Display and dismissal-matching only — see the header.
  -- Always http(s): `applySocialOrigin` refuses anything else before it can reach here.
  post_url text NOT NULL DEFAULT '' CHECK (post_url = '' OR post_url ~ '^https?://'),

  -- Which accounts had it, for the credit sentence. jsonb rather than text[] to match how the same
  -- list is already carried on `daily_plans.context.unreported_social`.
  accounts jsonb NOT NULL DEFAULT '[]'::jsonb,

  -- When the earliest POST landed. NULL when no post carried a time — the credit falls back to
  -- `first_seen_at`, which is our own observation and always present.
  first_posted_at timestamptz,

  -- When WE first saw it. The window runs from here, and so does the credit's fallback.
  first_seen_at timestamptz NOT NULL DEFAULT now(),

  -- Bumped every morning the story is still around. Not the window's basis (see the header) — kept
  -- so a lead that vanished can be told from one still being posted about.
  last_seen_at timestamptz NOT NULL DEFAULT now(),

  -- Set the morning a paper the client reads covers it. NULL means still waiting.
  resolved_at timestamptz,

  -- Which publication caught up, for the credit sentence. NULL while unresolved.
  resolved_publisher text,

  -- When THAT article was published, so the credit measures post → article rather than post → now.
  -- A story watched across a weekend would otherwise report the wrong gap.
  resolved_published_at timestamptz
);

-- The morning's read: this workspace's still-open leads. Partial, because a resolved lead is never
-- queried by the run and the open set is the only one that is hot.
CREATE INDEX IF NOT EXISTS watched_story_leads_open_idx
  ON public.watched_story_leads (client_workspace_id, first_seen_at DESC)
  WHERE resolved_at IS NULL;

COMMENT ON TABLE public.watched_story_leads IS
  'ENG-606 (ENG-594 U10) — a watch-list story waiting for the press. Matched by sameStory on title, never by url: the cluster leads with a different post each morning. Closed by resolved_at when a paper the client reads covers it.';

COMMENT ON COLUMN public.watched_story_leads.first_seen_at IS
  'ENG-606 — the 3-day window runs from HERE, not from last_seen_at. A story re-detected every morning would otherwise renew its own lease and never expire.';

COMMENT ON COLUMN public.watched_story_leads.resolved_published_at IS
  'ENG-606 — when the corroborating article was published. The credit measures post → article; measuring post → now reports the wrong gap for a story watched across a weekend.';

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- Security — the house pattern for editorial tables. RLS on, ONE creator-or-staff SELECT policy
-- scoped through the workspace, REVOKE ALL from anon and authenticated. Reads and writes reach the
-- browser through service-role routes that reauthorise the human actor.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.watched_story_leads ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS watched_story_leads_creator_or_staff_select ON public.watched_story_leads;
CREATE POLICY watched_story_leads_creator_or_staff_select
  ON public.watched_story_leads FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = watched_story_leads.client_workspace_id
         AND w.archived_at IS NULL
         AND (w.created_by = (SELECT auth.uid()) OR public.is_staff((SELECT auth.uid())))
    )
  );
REVOKE ALL ON TABLE public.watched_story_leads FROM anon, authenticated;

COMMIT;

-- ─── Verify (after apply, on each database) ───
-- 1. SELECT to_regclass('public.watched_story_leads');                    -> watched_story_leads
-- 2. SELECT c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
--     WHERE n.nspname='public' AND c.relname='watched_story_leads';       -> true
--    SELECT polname, polcmd FROM pg_policy
--     WHERE polrelid = 'public.watched_story_leads'::regclass;            -> 1 row, polcmd 'r'
-- 3. SELECT grantee FROM information_schema.role_table_grants
--     WHERE table_schema='public' AND table_name='watched_story_leads'
--       AND grantee IN ('anon','authenticated');                          -> 0 rows
-- 4. The partial index exists and is the open-lead one:
--      SELECT indexname FROM pg_indexes
--       WHERE tablename='watched_story_leads';       -> includes watched_story_leads_open_idx
-- 5. After one morning run on a workspace with an unreported story:
--      SELECT title, accounts, first_seen_at, resolved_at IS NULL AS still_waiting
--        FROM public.watched_story_leads ORDER BY first_seen_at DESC LIMIT 5;
