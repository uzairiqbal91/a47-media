-- ENG-552 item 1 — the workspace-archive trigger must not cancel a piece that is already going out.
--
-- APPLIED to staging and production on 2026-09-07, by hand, with
-- `scripts/eng552-apply-migration.sh` (staging first). This file is the record of it.
--
-- Re-running is safe — it is one `CREATE OR REPLACE` — but check first:
-- `scripts/eng552-apply-migration.sh verify` reports `already_spares_publishing`.
--
-- ─── The divergence this closes ───
--
-- `cancelUnexecutedItems` (TypeScript) and `client_workspaces_pause_automations_on_archive()` (SQL)
-- are twins: both stop a routine's unfinished work. ENG-534 taught the TypeScript half that
-- `publishing` is NOT an unfinished state — the row was claimed by `try_claim_post_upload`,
-- `createPost` may already have been called, and the post may be live on the client's account this
-- second. `UNCANCELLABLE_EXECUTION_STATUSES` in `src/lib/editorial/types.ts` is therefore
-- TERMINAL + IN_FLIGHT, and `IN_FLIGHT_EXECUTION_STATUSES` is `['publishing']`.
--
-- The SQL twin never learned it. Verified against production on 2026-09-07: the deployed function
-- still reads `NOT IN ('published','failed','cancelled')`.
--
-- Two things go wrong when it fires on a row in `publishing`:
--
--   1. A FALSE RECORD. The row says the piece was cancelled while the client's followers are
--      looking at it. `daily_plan_items` is the durable account of what the routine did, and this
--      is the one kind of error that account cannot survive.
--   2. A STRANDED SUBMISSION. `runPublishSettlement` only ever looks at `publishing` rows, so
--      moving one to `cancelled` means nothing will ever ask the provider how it ended. The effect
--      is out and its outcome is never recorded — the exact shape the invariant "unknown external
--      effects are observed or escalated, never treated as failed" exists to prevent.
--
-- ─── Why it survived ENG-534 ───
--
-- It was found, understood and deliberately deferred: `migration-source.test.ts` carries the
-- divergence as a ⚠ KNOWN DIVERGENCE comment naming this exact predicate as the fix. The reasoning
-- for deferring was that it fires only on a workspace archive, where the client is gone and there is
-- no card left to be lied to. That is true about the CARD and not about the record, and a durable
-- account of a live post is worth a migration.
--
-- ─── Scope ───
--
-- ONE predicate changes. The function is otherwise reproduced verbatim from
-- `20260905_01_editorial_routines.sql`, because `CREATE OR REPLACE` rewrites the whole body and a
-- paraphrase here would silently become the live definition.

BEGIN;

CREATE OR REPLACE FUNCTION public.client_workspaces_pause_automations_on_archive()
RETURNS trigger AS $$
BEGIN
  -- ── Unchanged from 20260830_01 ──
  -- `status <> 'paused'` keeps the write to the rows that actually change, so an already-paused
  -- automation's `updated_at` is not disturbed (it would otherwise read as "edited when archived").
  UPDATE public.automations
     SET status = 'paused',
         updated_at = now()
   WHERE client_workspace_id = NEW.id
     AND status <> 'paused';

  -- ── ENG-531: the daily editorial routine ──
  -- ARCHIVED, not paused. A paused routine is one a client means to resume; an archived workspace
  -- has no client to resume it.
  UPDATE public.editorial_routines
     SET status = 'archived',
         paused_at = now(),
         pause_reason = 'workspace archived',
         updated_at = now()
   WHERE client_workspace_id = NEW.id
     AND status <> 'archived';

  -- The SQL twin of `cancelUnexecutedItems`. Items first: the plan's own status is what the item
  -- predicate does NOT depend on, so cancelling plans first would leave the items unreachable
  -- through this join.
  --
  -- `pick` and `backup` only — a rejection is a record of a story we passed over, and "cancelled"
  -- says nothing true about it. Terminal execution states are left alone: a piece that already went
  -- out cannot be un-published by a status column.
  --
  -- ENG-552: `publishing` is now spared too, and it is NOT a terminal state — it is an IN-FLIGHT
  -- one. The piece has been handed to Post for Me and only the provider can say how it ended;
  -- `runPublishSettlement` is what finishes it, and it only ever looks at `publishing` rows. This
  -- list must stay equal to `UNCANCELLABLE_EXECUTION_STATUSES` in src/lib/editorial/types.ts.
  UPDATE public.daily_plan_items i
     SET execution_status = 'cancelled',
         failure_reason = 'workspace archived',
         updated_at = now()
    FROM public.daily_plans p
   WHERE p.id = i.plan_id
     AND p.client_workspace_id = NEW.id
     AND i.kind IN ('pick', 'backup')
     AND i.execution_status NOT IN ('published', 'failed', 'cancelled', 'publishing');

  -- `failure_reason` is only written where there is none: a plan that failed for its own reason and
  -- is then swept up by an archive must keep the reason that explains what happened to it.
  --
  -- The PLAN is still cancelled even when it holds an in-flight item. That is deliberate and not an
  -- oversight: the plan is the day's intent and the archive ends it, while the item is the record of
  -- one effect that is already out. Settlement writes the item's own outcome when the provider
  -- answers, and it does not read the plan's status to do it.
  UPDATE public.daily_plans
     SET status = 'cancelled',
         completed_at = now(),
         failure_reason = COALESCE(failure_reason, 'workspace archived'),
         updated_at = now()
   WHERE client_workspace_id = NEW.id
     AND status NOT IN ('completed', 'cancelled', 'empty', 'failed');

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

COMMENT ON FUNCTION public.client_workspaces_pause_automations_on_archive() IS
  'Stops everything a client workspace runs at the moment it is archived: pauses its automations (20260830_01) and archives its editorial routine, cancelling that routine''s unexecuted plans and pieces (ENG-531). ENG-552: a piece already in `publishing` is SPARED — the effect is out and only settlement may record how it ended. One-way by design: unarchiving does not resume. SECURITY DEFINER so the stop lands regardless of which identity performed the archive.';

-- CREATE OR REPLACE re-triggers ALTER DEFAULT PRIVILEGES on this project; keep the function out of
-- the Data API (CLAUDE.md / supabase-secdef-default-privileges). Re-asserted here because the
-- REPLACE above re-grants them.
REVOKE ALL ON FUNCTION public.client_workspaces_pause_automations_on_archive() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.client_workspaces_pause_automations_on_archive() FROM anon;
REVOKE ALL ON FUNCTION public.client_workspaces_pause_automations_on_archive() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.client_workspaces_pause_automations_on_archive() TO service_role;

COMMIT;

-- ─── Verify (prod, after hand-apply) ───
-- 1. The deployed body spares `publishing`:
--      SELECT position('''publishing'')' IN prosrc) > 0 AS spares_publishing
--        FROM pg_proc WHERE proname = 'client_workspaces_pause_automations_on_archive';
--                                                                              -> true
-- 2. It is still out of the Data API (the REPLACE re-grants, so this is the part that rots):
--      SELECT has_function_privilege('anon',
--        'public.client_workspaces_pause_automations_on_archive()', 'EXECUTE')  -> false
--      SELECT has_function_privilege('authenticated',
--        'public.client_workspaces_pause_automations_on_archive()', 'EXECUTE')  -> false
--      SELECT has_function_privilege('service_role',
--        'public.client_workspaces_pause_automations_on_archive()', 'EXECUTE')  -> true
-- 3. Still SECURITY DEFINER with a pinned search_path:
--      SELECT prosecdef, proconfig FROM pg_proc
--       WHERE proname = 'client_workspaces_pause_automations_on_archive';
--                                                      -> true, {search_path=public}
-- 4. The trigger still points at it:
--      SELECT tgname FROM pg_trigger
--       WHERE tgfoid = 'public.client_workspaces_pause_automations_on_archive'::regproc
--         AND NOT tgisinternal;                                                -> 1 row
