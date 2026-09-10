-- ENG-606 (ENG-594 U10) — a watch-list story the client has told us they are not interested in.
--
-- APPLIED 2026-09-11 to PRODUCTION (cfsktcwxalknmohpuocg) and STAGING (tizwxetsanhgrwuzldim).
-- Verified on BOTH: table present, RLS on, exactly one SELECT policy, zero grants to
-- anon/authenticated. The verify block at the foot is the query set that was run.
--
-- ⚠ Two older migrations in this directory still claim "NOT APPLIED ANYWHERE YET" for tables that
--   are live. Do not read any such line as evidence — check `to_regclass` first.
--
-- ─── What this is for ───
--
-- U10 gives an unreported watch-list story its own section on the card ("Breaking on your watch
-- list"). Andre's call, 2026-09-11: the client can dismiss one, and dismissing stops THAT STORY
-- only. The account keeps being read — a client saying "not this" is not saying "not them".
--
-- ─── Why dismissal cannot be a flag on the plan ───
--
-- The story is not a row. It lives in `daily_plans.context.unreported_social`, which is the record
-- of what one morning saw, and a later human decision does not belong inside it — the context is
-- argued with precisely because it is what the run believed at the time.
--
-- It also has to outlive the plan. The same story is re-detected tomorrow: the watched-account read
-- covers the last 24 hours, so a post from this morning is still in range at the next run. A
-- dismissal recorded on today's plan would be forgotten by the plan that needs it.
--
-- ─── The identity problem, and why BOTH columns exist ───
--
-- A story is a CLUSTER of posts, and the cluster changes between mornings: new posts arrive, and
-- `clusterByStory` picks the highest-engagement one as the lead. So the permalink that identifies
-- the story today may not be the one that identifies it tomorrow.
--
--   post_url  exact, and correct for TODAY. The card filters on it, because the stories on today's
--             card are literally the ones the client is looking at.
--   title     the lead caption's first line, kept so the MORNING RUN can match a re-detected story
--             with `sameStory` — the same matcher ENG-600 uses to group posts and ENG-601 uses to
--             match a story to a news article. A second notion of sameness would disagree with the
--             first exactly where nothing tests it.
--
-- Matching on the url alone would let a dismissed story reappear tomorrow under a new lead post,
-- which is the client's complaint back again. Matching on the caption alone would be slower and
-- fuzzier than it needs to be for the card. Both, each where it is right.
--
-- ─── Append-only, unlike watched_account_checks ───
--
-- The opposite call from that table, deliberately. A check is a question whose answer is only
-- wanted in the present tense, so it upserts. A dismissal is a decision a person made, and the set
-- of them IS the state — there is no "current dismissal" to overwrite. The UNIQUE below stops a
-- double-tap writing twice; it does not make the row mutable.
--
-- Rows are pruned by the 3-day watch window in U10 step 4: a dismissal for a story nothing is
-- watching any more has nothing to suppress. Until then the table grows by at most the number of
-- stories a client actively taps away, which is small and human-paced.

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- watched_story_dismissals — "not this one", per workspace.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.watched_story_dismissals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,

  -- The permalink of the post that led the story when it was dismissed. Always an http(s) url:
  -- `applySocialOrigin` refuses anything else before it reaches the plan, and the route refuses it
  -- again before it reaches here. Empty string is NOT allowed — a story with no permalink cannot be
  -- identified, and a row keyed on '' would suppress every such story at once.
  post_url text NOT NULL CHECK (post_url <> '' AND post_url ~ '^https?://'),

  -- The lead caption's first line, for `sameStory` matching at the next morning run. Not a display
  -- string and never rendered: it exists so a re-detected story is recognised.
  title text NOT NULL CHECK (title <> ''),

  dismissed_at timestamptz NOT NULL DEFAULT now(),

  -- No FK, matching `watched_account_checks.checked_by` and `editorial_routine_events.actor_user_id`:
  -- a deleted account must not delete the record of what it decided while it existed. Stamped from
  -- the actor the route reauthorised, never the service identity.
  dismissed_by uuid,

  -- One dismissal per story per workspace. A double-tap is one decision, not two rows.
  UNIQUE (client_workspace_id, post_url)
);

-- The card's read: every dismissal for one workspace, on every card load. The UNIQUE above already
-- indexes (client_workspace_id, post_url) and serves that prefix, so no second index is added.

COMMENT ON TABLE public.watched_story_dismissals IS
  'ENG-606 (ENG-594 U10) — a watch-list story the client dismissed. Per STORY, never per account: dismissing one does not stop the account being read. Append-only; the UNIQUE stops a double-tap.';

COMMENT ON COLUMN public.watched_story_dismissals.title IS
  'ENG-606 — kept for sameStory matching at the next morning run, so a re-detected story with a different lead post is still suppressed. Never rendered.';

COMMENT ON COLUMN public.watched_story_dismissals.post_url IS
  'ENG-606 — the lead permalink when dismissed. Exact-matched by the card, which is showing those exact stories. CHECKed http(s) and non-empty: a row keyed on empty string would suppress every story with no permalink at once.';

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- Security — the house pattern for editorial tables.
--
-- RLS on, ONE creator-or-staff SELECT policy scoped through the workspace, and REVOKE ALL from anon
-- and authenticated. The policy is inert while the revoke stands (no table grant means
-- `authenticated` never reaches the table, so the policy is never consulted); it is written now so
-- the correct predicate already exists the day a grant is added deliberately. Reads and writes
-- reach the browser through service-role routes that reauthorise the human actor.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.watched_story_dismissals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS watched_story_dismissals_creator_or_staff_select ON public.watched_story_dismissals;
CREATE POLICY watched_story_dismissals_creator_or_staff_select
  ON public.watched_story_dismissals FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = watched_story_dismissals.client_workspace_id
         AND w.archived_at IS NULL
         AND (w.created_by = (SELECT auth.uid()) OR public.is_staff((SELECT auth.uid())))
    )
  );
REVOKE ALL ON TABLE public.watched_story_dismissals FROM anon, authenticated;

COMMIT;

-- ─── Verify (after apply, on each database) ───
-- 1. The table exists:
--      SELECT to_regclass('public.watched_story_dismissals');       -> watched_story_dismissals
-- 2. RLS is on and there is exactly one SELECT policy:
--      SELECT c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
--       WHERE n.nspname='public' AND c.relname='watched_story_dismissals';      -> true
--      SELECT polname, polcmd FROM pg_policy
--       WHERE polrelid = 'public.watched_story_dismissals'::regclass;           -> 1 row, polcmd 'r'
-- 3. anon/authenticated hold NO table privilege:
--      SELECT grantee, privilege_type FROM information_schema.role_table_grants
--       WHERE table_schema='public' AND table_name='watched_story_dismissals'
--         AND grantee IN ('anon','authenticated');                              -> 0 rows
-- 4. The url CHECK rejects an empty string and a non-http scheme:
--      INSERT INTO public.watched_story_dismissals (client_workspace_id, post_url, title)
--      VALUES ('00000000-0000-0000-0000-000000000000','','x');                  -> ERROR 23514
--      INSERT INTO public.watched_story_dismissals (client_workspace_id, post_url, title)
--      VALUES ('00000000-0000-0000-0000-000000000000','javascript:alert(1)','x'); -> ERROR 23514
-- 5. After dismissing one story on the card:
--      SELECT post_url, title, dismissed_by IS NOT NULL AS has_actor
--        FROM public.watched_story_dismissals ORDER BY dismissed_at DESC LIMIT 5;
--                                            -> the story's permalink, its title, has_actor true
