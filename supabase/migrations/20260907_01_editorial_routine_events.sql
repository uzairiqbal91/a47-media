-- ENG-560 (ENG-553 U7) — the routine's own change history.
--
-- NOT APPLIED ANYWHERE YET. Apply with `scripts/eng560-apply-migration.sh` (staging first).
--
-- ⚠ `20260905_01_editorial_routines.sql` still carries the same "NOT APPLIED ANYWHERE YET" header,
-- but its six tables ARE live in production (verified 2026-09-07). That header is stale; this one
-- is not. Do not read either as evidence — check `to_regclass` before applying anything.
--
-- ─── What this is for ───
--
-- An unattended cron reads a client's feeds every morning and proposes their day. The rules it
-- follows — which publications, what times, how many pieces, which topics are off limits, whose
-- clips we may use — are rows in `editorial_routines`, and until now they were overwritten in
-- place. Nothing recorded that a rule had changed, when, or who changed it.
--
-- That is a gap with two costs. The small one is support: when a card goes wrong the first question
-- is "what did we change", and the answer did not exist. The large one is that an agent which acts
-- on a client's behalf, unattended, on rules that can be edited silently, is not auditable — and
-- "the settings must have changed" is exactly the kind of claim nobody could confirm or refute.
--
-- ─── Why a table and not `daily_plan_events` ───
--
-- `daily_plan_events` is the obvious neighbour and it is the wrong home: `plan_id` is NOT NULL, so
-- a settings change made on a day with no plan row — a weekend, a paused routine, the evening
-- before a client goes live — has nowhere to land. Silently dropping precisely the changes made
-- while nothing was running would make the trail worse than none, because it would look complete.
--
-- ─── Why `event_type` has no CHECK ───
--
-- Same reason `daily_plan_events.event_type` has none: later work adds kinds of change, and a CHECK
-- here would mean a migration per kind. The vocabulary lives in `ROUTINE_EVENT_TYPES` in
-- src/lib/editorial/types.ts. This is the opposite choice from `client_workspace_audit_log.field`,
-- whose CHECK has needed widening by six separate migrations and has twice silently dropped the
-- audit row it was meant to record.
--
-- ─── One row per changed setting ───
--
-- Not one row per save. A save that changes the deadline and removes a feed is two facts, and a
-- client reading the history wants "the deadline moved to 12:00" as its own line rather than a diff
-- of a jsonb blob. `field` is the setting's name, `before`/`after` its values as jsonb so a number,
-- a string, an array and an object all fit one column without a per-type branch.
--
-- ─── The actor is the verified human, never the service identity ───
--
-- Every write goes through the service client, because these tables are `REVOKE ALL FROM
-- authenticated`. That makes it structurally easy to record the service role as the actor, which
-- would turn the whole trail into a lie. `actor_user_id` is stamped from the actor
-- `resolveWorkspaceActor` already verified, and `actor_kind` says which kind of actor it was.

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- editorial_routine_events — one row per setting changed, append-only.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.editorial_routine_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  -- CASCADE: unlike a plan event, a routine event is not a fact about a day that outlives its
  -- subject. Delete the routine and its settings history is meaningless — there is no second
  -- reading of "the deadline moved to 12:00" once the thing that had a deadline is gone.
  routine_id uuid NOT NULL REFERENCES public.editorial_routines(id) ON DELETE CASCADE,

  -- Denormalised so the SELECT policy below can scope through the workspace WITHOUT a join to
  -- `editorial_routines`, exactly as the other five editorial tables do.
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,

  -- setting_changed, routine_created, routine_reset, … DELIBERATELY NOT A CHECK. See the header.
  event_type text NOT NULL,

  -- The setting's own name — 'deadline_time', 'slot_times', 'off_limits.war_conflict', 'feeds'.
  -- Dotted for a key inside a merged jsonb column, because "off limits changed" is not a sentence a
  -- client can act on and "war and conflict is no longer off limits" is.
  --
  -- NULL for an event that is not about one setting (a reset, a creation).
  field text,

  -- jsonb, not text: `slot_times` is an array, `off_limits` a bool, `max_pieces` a number. Storing
  -- the rendered sentence instead would freeze today's wording into a permanent record.
  before jsonb,
  after jsonb,

  actor_kind text NOT NULL CHECK (actor_kind IN ('human', 'system')),

  -- No FK. `daily_plan_events.actor_user_id` has none either, and for the same reason: a deleted
  -- account must not delete the record of what it changed while it existed.
  actor_user_id uuid,

  -- Room for what the field columns cannot hold — the per-part outcomes of a save, the reason a
  -- reset was run.
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,

  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.editorial_routine_events IS
  'ENG-560 (ENG-553 U7) — append-only history of daily editorial routine settings. One row per changed setting, not per save. actor_user_id is the human resolveWorkspaceActor verified, never the service identity.';

COMMENT ON COLUMN public.editorial_routine_events.field IS
  'ENG-560 — the setting name, dotted for a key inside a merged jsonb column (off_limits.war_conflict). NULL when the event is not about one setting.';

COMMENT ON COLUMN public.editorial_routine_events.actor_kind IS
  'ENG-560 — human or system. No ''silence'' member: a routine setting is never changed by the 11:00 sweep, so offering the value would invite a false one.';

-- The history screen's only query: this routine's changes, newest first.
CREATE INDEX IF NOT EXISTS editorial_routine_events_routine_created_idx
  ON public.editorial_routine_events (routine_id, created_at DESC);

-- "What changed to this setting over time" — the question asked when one setting looks wrong.
CREATE INDEX IF NOT EXISTS editorial_routine_events_field_idx
  ON public.editorial_routine_events (routine_id, field, created_at DESC)
  WHERE field IS NOT NULL;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- Security — the house pattern for editorial tables.
--
-- RLS on, ONE creator-or-staff SELECT policy scoped through the workspace, and REVOKE ALL from anon
-- and authenticated. The policy is intentionally INERT while the revoke stands (no table grant means
-- `authenticated` never reaches the table and the policy is never consulted); it is written now so
-- that the day a grant is added deliberately, the correct predicate already exists. Reads reach the
-- browser through service-role routes that reauthorise the human actor.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.editorial_routine_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS editorial_routine_events_creator_or_staff_select ON public.editorial_routine_events;
CREATE POLICY editorial_routine_events_creator_or_staff_select
  ON public.editorial_routine_events FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = editorial_routine_events.client_workspace_id
         AND w.archived_at IS NULL
         AND (w.created_by = (SELECT auth.uid()) OR public.is_staff((SELECT auth.uid())))
    )
  );
REVOKE ALL ON TABLE public.editorial_routine_events FROM anon, authenticated;

COMMIT;

-- ─── Verify (prod, after hand-apply) ───
-- 1. The table exists:
--      SELECT to_regclass('public.editorial_routine_events');                  -> editorial_routine_events
-- 2. RLS is on and there is exactly one SELECT policy:
--      SELECT c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
--       WHERE n.nspname='public' AND c.relname='editorial_routine_events';     -> true
--      SELECT polname, polcmd FROM pg_policy
--       WHERE polrelid = 'public.editorial_routine_events'::regclass;          -> 1 row, polcmd 'r'
-- 3. anon/authenticated hold NO table privilege:
--      SELECT grantee, privilege_type FROM information_schema.role_table_grants
--       WHERE table_schema='public' AND table_name='editorial_routine_events'
--         AND grantee IN ('anon','authenticated');                             -> 0 rows
-- 4. Both indexes exist:
--      SELECT indexname FROM pg_indexes WHERE schemaname='public'
--        AND tablename='editorial_routine_events' ORDER BY 1;                  -> 2 rows
-- 5. The trail records a human, not the service role. After changing one setting in the UI:
--      SELECT field, before, after, actor_kind, actor_user_id IS NOT NULL AS has_actor
--        FROM public.editorial_routine_events ORDER BY created_at DESC LIMIT 5;
--                                                          -> actor_kind 'human', has_actor true
