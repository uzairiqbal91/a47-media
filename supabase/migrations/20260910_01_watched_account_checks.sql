-- ENG-597 (ENG-594 U3) — the record of checking a watched account's handle.
--
-- APPLIED 2026-09-10 to PRODUCTION (cfsktcwxalknmohpuocg) and STAGING (tizwxetsanhgrwuzldim).
-- Verified on production: table present, RLS on, exactly one SELECT policy, zero grants to
-- anon/authenticated. The verify block at the foot is the query set that was run.
--
-- ⚠ Recorded here because two older migrations in this directory still carry a "NOT APPLIED
-- ANYWHERE YET" header for tables that ARE live. Do not read either line as evidence — check
-- `to_regclass` before applying anything.
--
-- ─── What this is for ───
--
-- Nothing checked a handle before this. A typo, a private account, a deleted account and an account
-- that simply posted nothing all looked identical at setup, and only failed inside a morning run
-- weeks later — where the failure is tolerated BY DESIGN (`loadFootageCandidates` treats a dead
-- handle as an empty result so one bad account cannot cost the morning its others). So a client
-- could finish setup with a list that produced nothing and nobody was told.
--
-- U3 checks the handle at the moment it is added. This table is where that check is recorded.
--
-- ─── Why a table rather than a field on the entry ───
--
-- Two reasons, and the second is the one that pays for the table.
--
-- 1. The check is a SERVER-OBSERVED FACT, exactly like `cleared_footage_accounts.added_by`. It runs
--    in its own request, before the routine is saved, so there is nowhere on the entry to put it at
--    the time it is learned. A `validated_at` the browser sends back in the save is a claim the
--    client makes about itself and proves nothing — the same reason `added_by` has never been read
--    from a request body.
--
-- 2. **Every check is a paid Apify run.** Measured 2026-09-10 against the live actor: $0.0115 for
--    six handles in one run, ~$0.002 each. A client who clicks Add, mistypes, corrects and clicks
--    again pays twice for the same question unless something remembers the answer. The primary key
--    IS the cache key, so a repeat check of a handle this workspace already checked recently is
--    served from here and bills nothing.
--
-- ─── One row per handle, not one per check ───
--
-- Upserted, not appended. This is a paid endpoint a human drives by clicking, and an append-only
-- log of it grows without bound for a question whose answer is only ever wanted in the present
-- tense. `first_ok_at` carries the one piece of history that matters and cannot be recovered from
-- the current row: whether this handle has EVER read clean. A morning that goes quiet on an account
-- with `first_ok_at` set is a source that broke; on one without, it is a source that never worked.
-- Those need different answers and the current status cannot tell them apart.
--
-- ─── `status` has a CHECK, unlike `editorial_routine_events.event_type` ───
--
-- The opposite call from that table, deliberately. `event_type` is an OPEN vocabulary that later
-- work adds to, so a CHECK there means a migration per kind. `status` is a CLOSED set of outcomes
-- for one question — can we read this account — and each member renders a different sentence to a
-- client about somebody else's account. A value outside the set would render no sentence or the
-- wrong one, and that is worth a write failing over. U4's TikTok reader answers the same question
-- and maps onto the same six members; it should not need to widen this.

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- watched_account_checks — the current readability of one handle, for one workspace.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.watched_account_checks (
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,

  -- 'tiktok' is accepted now and written by nothing until U4 (ENG-598). Listing it here rather than
  -- in a later ALTER keeps the CHECK from being the thing that blocks that unit.
  platform text NOT NULL CHECK (platform IN ('instagram', 'tiktok')),

  -- `@handle`, lowercased — `normalizeFootageHandle`'s exact output, so this key and the entry in
  -- `cleared_footage_accounts` are the same string. Two spellings of one handle is how a check gets
  -- recorded against a row nothing ever looks up.
  handle text NOT NULL,

  -- readable   — exists, public, has posts we can list. The only status that lets Add succeed.
  -- not_found  — the actor returned `error: 'not_found'`. A typo, a rename, or a deleted account.
  -- private    — the profile came back with `private: true`.
  -- no_posts   — public, reachable, and has posted nothing. Nothing to search through.
  -- unreadable — the run did not succeed. NEVER to be shown as "they posted nothing".
  -- indeterminate — we stopped listening; it may have run and been charged. Escalated, not failed.
  status text NOT NULL CHECK (
    status IN ('readable', 'not_found', 'private', 'no_posts', 'unreadable', 'indeterminate')
  ),

  -- What was actually seen: postsCount, followersCount, private, the actor's own error string, the
  -- run id and its cost. jsonb because the shape differs per outcome and because freezing today's
  -- rendered sentence into a permanent record is how a copy change rewrites history.
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,

  -- The first time this handle checked out READABLE for this workspace, ever. NULL means it never
  -- has. See the header — this is the column that separates "broke" from "never worked".
  first_ok_at timestamptz,

  checked_at timestamptz NOT NULL DEFAULT now(),

  -- No FK, matching `editorial_routine_events.actor_user_id`: a deleted account must not delete the
  -- record of what it checked while it existed. Stamped from the actor `resolveWorkspaceActor`
  -- verified, never the service identity.
  checked_by uuid,

  -- The cache key IS the identity. One current answer per handle per workspace.
  PRIMARY KEY (client_workspace_id, platform, handle)
);

COMMENT ON TABLE public.watched_account_checks IS
  'ENG-597 (ENG-594 U3) — can we read this watched account? One current row per handle per workspace, upserted. Doubles as the cache that stops a repeated Add billing Apify twice for one question.';

COMMENT ON COLUMN public.watched_account_checks.first_ok_at IS
  'ENG-597 — first time this handle read clean for this workspace. NULL means never. Separates a source that broke from one that never worked; the current status cannot.';

COMMENT ON COLUMN public.watched_account_checks.status IS
  'ENG-597 — CHECKed deliberately, unlike editorial_routine_events.event_type: a closed set of outcomes where each member renders a different sentence to a client about someone else''s account.';

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- Security — the house pattern for editorial tables.
--
-- RLS on, ONE creator-or-staff SELECT policy scoped through the workspace, and REVOKE ALL from anon
-- and authenticated. The policy is inert while the revoke stands (no table grant means
-- `authenticated` never reaches the table, so the policy is never consulted); it is written now so
-- the correct predicate already exists the day a grant is added deliberately. Reads reach the
-- browser through service-role routes that reauthorise the human actor.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.watched_account_checks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS watched_account_checks_creator_or_staff_select ON public.watched_account_checks;
CREATE POLICY watched_account_checks_creator_or_staff_select
  ON public.watched_account_checks FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = watched_account_checks.client_workspace_id
         AND w.archived_at IS NULL
         AND (w.created_by = (SELECT auth.uid()) OR public.is_staff((SELECT auth.uid())))
    )
  );
REVOKE ALL ON TABLE public.watched_account_checks FROM anon, authenticated;

COMMIT;

-- ─── Verify (after apply, on each database) ───
-- 1. The table exists:
--      SELECT to_regclass('public.watched_account_checks');            -> watched_account_checks
-- 2. RLS is on and there is exactly one SELECT policy:
--      SELECT c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
--       WHERE n.nspname='public' AND c.relname='watched_account_checks';        -> true
--      SELECT polname, polcmd FROM pg_policy
--       WHERE polrelid = 'public.watched_account_checks'::regclass;             -> 1 row, polcmd 'r'
-- 3. anon/authenticated hold NO table privilege:
--      SELECT grantee, privilege_type FROM information_schema.role_table_grants
--       WHERE table_schema='public' AND table_name='watched_account_checks'
--         AND grantee IN ('anon','authenticated');                              -> 0 rows
-- 4. The status CHECK rejects a value outside the set:
--      INSERT INTO public.watched_account_checks (client_workspace_id, platform, handle, status)
--      VALUES ('00000000-0000-0000-0000-000000000000','instagram','@x','maybe'); -> ERROR 23514
-- 5. After checking one handle in the setup UI:
--      SELECT handle, status, first_ok_at IS NOT NULL AS ever_ok, checked_by IS NOT NULL AS has_actor
--        FROM public.watched_account_checks ORDER BY checked_at DESC LIMIT 5;
--                                            -> status 'readable', ever_ok true, has_actor true
