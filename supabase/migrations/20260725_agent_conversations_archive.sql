-- ENG-119 (plan 2026-07-25-002, U5) · archive / unarchive a workspace chat.
--
-- APPLY TO PROD BY HAND, BEFORE the PR2 code deploys (RUN-ORDER CONTRACT below). This file is the
-- committed record + the source the hand-apply is copied from; it also auto-applies in the
-- integration harness and CI fresh-replay (globbed onto the baseline). Idempotent throughout
-- (ADD COLUMN IF NOT EXISTS / DO-guarded constraint / CREATE INDEX IF NOT EXISTS / CREATE OR REPLACE
-- + DROP TRIGGER IF EXISTS), so re-running is safe and is the intended way to apply it.
--
-- ─── RUN-ORDER CONTRACT (load-bearing) ───
--
-- The PR2 conversations list route SELECTs `archived_at` and filters on it, and the archive routes
-- write both columns. If that code deploys before these columns exist, every chat-switcher open and
-- every archive click 500s across ALL workspaces. So: apply this, probe (recipe at the foot), THEN
-- deploy.
--
-- ─── What this adds ───
--
--  * agent_conversations.archived_at — when the chat was retired. NULL = active. The default list
--    filters `archived_at IS NULL`; the Archived view inverts it. Messages and the row itself are
--    RETAINED (R17) — archive is a visibility change, never a delete.
--  * agent_conversations.archived_by — WHO retired it, FK publishers(id) ON DELETE SET NULL, exactly
--    mirroring `started_by` from 20260719_add_agent_chat_attribution.sql. A deleted account degrades
--    the archive to unattributed rather than blocking the delete or dangling.
--
-- Both nullable + additive, so applying ahead of the code is safe (nothing reads them until PR2).
--
-- ─── PROD DRIFT, verified 2026-07-25 — do NOT read it as "already applied" ───
--
-- `agent_conversations.archived_at` ALREADY EXISTS on prod (timestamptz, nullable, no default), even
-- though it appears in NO committed migration and NOT in supabase/baseline/0001_public_schema.sql —
-- someone added it by hand ahead of this work. Nothing on `main` reads it, and 0 of 88 rows have it
-- set, so there is no behavior riding on it and the new default `archived_at IS NULL` list filter
-- hides nothing an operator expects to see.
--
-- Consequences when applying:
--   * The `ADD COLUMN IF NOT EXISTS archived_at` below is a NO-OP on prod. That is correct — the
--     existing column's type matches this one exactly.
--   * DO NOT conclude from "the column is already there" that this migration has been applied and can
--     be skipped. It has NOT: `archived_by`, the CHECK, the partial index and the extended trigger are
--     all still missing. Skipping leaves the audit column and its write guard off entirely.
--   * The scratch/CI replay builds from the baseline, which lacks the column, so this statement DOES
--     create it there. Both paths converge on the same shape.
--
-- The baseline dump is therefore stale for this table. Out of scope here (regenerating it is its own
-- chore — see supabase/baseline/README); recorded so the next reader is not surprised twice.

BEGIN;

ALTER TABLE public.agent_conversations
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

ALTER TABLE public.agent_conversations
  ADD COLUMN IF NOT EXISTS archived_by uuid REFERENCES public.publishers(id) ON DELETE SET NULL;

-- ─── The invariant, deliberately ONE-DIRECTIONAL (KTD4) ───
--
-- ENG-119 asked for "both NULL or both non-NULL". Do NOT tighten this to that biconditional: it is
-- incompatible with the `ON DELETE SET NULL` foreign key the same issue requires. Deleting a
-- publisher nulls `archived_by` on rows whose `archived_at` is still set, and a biconditional CHECK
-- would abort that DELETE — a deleted account would become undeletable because they once archived a
-- chat. This form blocks the drift that actually matters (an archiver stamped on a NON-archived row,
-- i.e. attribution without an act) while letting a deleted account degrade to an unattributed
-- archive — precisely how `started_by` already behaves for a deleted conversation opener.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.agent_conversations'::regclass
      AND conname = 'agent_conversations_archived_by_requires_archived_at'
  ) THEN
    ALTER TABLE public.agent_conversations
      ADD CONSTRAINT agent_conversations_archived_by_requires_archived_at
      CHECK (archived_by IS NULL OR archived_at IS NOT NULL);
  END IF;
END
$$;

-- The default list read is "active chats in this workspace, newest first" — a partial index over
-- exactly that predicate, complementing the existing full idx_agent_conversations_workspace (which
-- the ?archived=1 view and every unfiltered read still use).
CREATE INDEX IF NOT EXISTS idx_agent_conversations_workspace_active
  ON public.agent_conversations USING btree (workspace_id, created_at DESC)
  WHERE archived_at IS NULL;

COMMIT;

-- ─── Make the two new columns SERVER-MANAGED (KTD3) ───
--
-- The threat: an owner who can write these rows through PostgREST could archive a chat while stamping
-- SOMEONE ELSE as the archiver — forged audit attribution on a column whose only purpose is audit
-- attribution. `agent_conversations` carries a FOR-ALL `workspace_owner_all` RLS policy, so RLS alone
-- does not stop that; only the table grant does.
--
-- ─── Measured on prod 2026-07-25: this is DEFENCE IN DEPTH, not the only barrier ───
--
-- The sibling 20260719 migration's comment says this table carries `GRANT ALL TO authenticated`. That
-- is what `supabase/baseline/0001_public_schema.sql:9110-9112` dumps (and therefore what the CI/replay
-- database has), but it is NOT true of prod today: prod grants `authenticated` **SELECT only** on both
-- `agent_conversations` and `agent_messages`, and `anon` nothing. A forged PATCH there fails at the
-- grant with `42501 permission denied for table` before this trigger is ever consulted.
--
-- Keep the trigger anyway, and do not downgrade it to a comment: the grant is one `GRANT UPDATE` away
-- from being restored by someone adding an unrelated feature, and that change would silently reopen
-- the forgery. The trigger is what makes the column safe REGARDLESS of the grant.
--
-- Two consequences worth carrying forward:
--   * The replay/CI database is MORE permissive than prod for these tables. Safe direction (tests are
--     stricter than reality) but the baseline dump is stale on grants as well as on `archived_at`.
--   * A probe run as ROLE authenticated on prod proves nothing about this trigger — it is stopped by
--     the missing grant first. To exercise the trigger itself, keep table privileges and forge only
--     the JWT claim `auth.role()` reads: `set_config('request.jwt.claims','{"role":"authenticated"}',true)`.
--     That is how the verification below was actually run.
--
-- A column-level `REVOKE UPDATE (archived_by) FROM authenticated` does NOT help: the table grant
-- implies every column, and a column REVOKE only removes column-specific grants (established for the
-- sibling started_by / client_workspaces cases). So the guarded set is extended on the EXISTING
-- trigger function rather than adding a second BEFORE trigger to the same table — two triggers on one
-- table fire in name order and are a standing invitation to a partial-guard bug.
--
-- Same NULL-aware `IS DISTINCT FROM` test as `started_by`, so CLEARING is blocked too: un-archiving
-- is as much an audited act as archiving, and an owner who could null `archived_at` directly would
-- resurrect a chat with no record of it.
--
-- The archive/unarchive routes run on the `resolveWorkspaceActor` service-role client
-- (auth.role()='service_role' → exempt), so they are unaffected. `auth.role() IS NOT NULL` keeps
-- direct SQL and hand-run migrations working (no JWT → exempt).

-- One transaction for the function body, the trigger binding and the grant footer. Without it, a
-- replay that fails between `DROP TRIGGER` and `CREATE TRIGGER` leaves the table with NO guard at
-- all — the columns silently become client-writable, which is the exact opposite of this file's
-- purpose and would not be obvious from a half-applied migration's error output.
BEGIN;

CREATE OR REPLACE FUNCTION public.agent_conversations_block_attribution_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
-- Pin search_path on every SECURITY DEFINER function (project convention).
SET search_path = public
AS $function$
DECLARE
  -- True when the OLD referent no longer exists, i.e. this UPDATE is the FK's ON DELETE SET NULL
  -- referential action rather than a client write. See the UPDATE arm below.
  is_ri_detach boolean;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.started_by IS NOT NULL THEN
        RAISE EXCEPTION 'started_by is server-managed' USING ERRCODE = '42501';
      END IF;
      IF NEW.archived_at IS NOT NULL OR NEW.archived_by IS NOT NULL THEN
        RAISE EXCEPTION 'archived_at/archived_by are server-managed' USING ERRCODE = '42501';
      END IF;
    ELSE
      -- NULL-aware: blocks setting AND clearing (NULL-clear is the R13 bypass for started_by — the
      -- conversations route reads `canReply: … || conv.started_by == null`, so nulling it grants
      -- reply rights on someone else's chat — and the un-audited un-archive for archived_at).
      --
      -- `is_ri_detach` is the ONE exception, and it is not a loophole a client can fake. Both
      -- attribution columns are `REFERENCES publishers(id) ON DELETE SET NULL`, so deleting a
      -- publisher makes Postgres run the referential action as a real
      -- `UPDATE ONLY public.agent_conversations SET <col> = NULL` — which this BEFORE UPDATE trigger
      -- sees, and used to reject, aborting the publisher DELETE with 42501. `publishers_delete_own`
      -- deliberately allows a user to delete their own row (it is the first half of the documented
      -- DELETE+re-INSERT exploit chain that dies at the INSERT guard), so that abort broke a
      -- supported capability for anyone who had started or archived a chat.
      --
      -- The RI action is identifiable by shape: it only ever sets the column to NULL, and by the time
      -- it fires the referenced publisher row is already gone. A client cannot reproduce that — to
      -- null the column it would have to first delete a publisher that still exists, and then the RI
      -- action would have nulled it anyway. So this admits exactly the cascade and nothing else.
      is_ri_detach := NOT EXISTS (SELECT 1 FROM public.publishers p WHERE p.id = OLD.started_by);

      IF NEW.started_by IS DISTINCT FROM OLD.started_by
         AND NOT (NEW.started_by IS NULL AND OLD.started_by IS NOT NULL AND is_ri_detach) THEN
        RAISE EXCEPTION 'started_by is server-managed' USING ERRCODE = '42501';
      END IF;

      IF NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN
        RAISE EXCEPTION 'archived_at is server-managed' USING ERRCODE = '42501';
      END IF;

      is_ri_detach := NOT EXISTS (SELECT 1 FROM public.publishers p WHERE p.id = OLD.archived_by);

      IF NEW.archived_by IS DISTINCT FROM OLD.archived_by
         AND NOT (NEW.archived_by IS NULL AND OLD.archived_by IS NOT NULL AND is_ri_detach) THEN
        RAISE EXCEPTION 'archived_by is server-managed' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- ─── The same RI-detach carve-out for agent_messages.sender_id ───
--
-- `agent_messages.sender_id` is ALSO `REFERENCES publishers(id) ON DELETE SET NULL` with the same
-- bare `IS DISTINCT FROM` guard (20260719), so it has the identical defect: deleting a publisher who
-- ever SENT a message aborts at this trigger instead. Fixing only `agent_conversations` above just
-- moves the 42501 one table over — the integration suite catches exactly that, which is how this was
-- found. Same shape, same reasoning: admit only a NULL-ing whose referent is already gone.
CREATE OR REPLACE FUNCTION public.agent_messages_block_attribution_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  is_ri_detach boolean;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.sender_id IS NOT NULL THEN
        RAISE EXCEPTION 'sender_id is server-managed' USING ERRCODE = '42501';
      END IF;
    ELSE
      is_ri_detach := NOT EXISTS (SELECT 1 FROM public.publishers p WHERE p.id = OLD.sender_id);

      IF NEW.sender_id IS DISTINCT FROM OLD.sender_id
         AND NOT (NEW.sender_id IS NULL AND OLD.sender_id IS NOT NULL AND is_ri_detach) THEN
        RAISE EXCEPTION 'sender_id is server-managed' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.agent_messages_block_attribution_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_messages_block_attribution_writes() TO service_role;

-- Re-assert the trigger by name (the function body changed, the binding did not) so a fresh replay
-- and a re-apply both land on exactly one trigger.
DROP TRIGGER IF EXISTS agent_conversations_block_attribution_writes_trg ON public.agent_conversations;
CREATE TRIGGER agent_conversations_block_attribution_writes_trg
  BEFORE INSERT OR UPDATE ON public.agent_conversations
  FOR EACH ROW EXECUTE FUNCTION public.agent_conversations_block_attribution_writes();

-- On this Supabase project `REVOKE … FROM PUBLIC` alone is insufficient — ALTER DEFAULT PRIVILEGES
-- re-grants anon/authenticated at CREATE time — so revoke by name.
--
-- Correction (measured on PG17 against prod `proacl`, 2026-07-25 / PR #442): a plain
-- `CREATE OR REPLACE` of an EXISTING function PRESERVES its ACL — the default-privilege footgun
-- fires on a fresh `CREATE` and on `DROP`+`CREATE` (i.e. a signature change), NOT on a replace. The
-- footer is re-asserted unconditionally anyway because it is idempotent and it IS load-bearing on a
-- fresh replay and on any future signature change. Do not re-copy the older, disproven claim that a
-- replace re-triggers the grant.
REVOKE EXECUTE ON FUNCTION public.agent_conversations_block_attribution_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_conversations_block_attribution_writes() TO service_role;


COMMIT;

-- ─── Verify (run after applying; BEFORE letting the PR2 code deploy) ───
--
-- 1. Both columns, with the FK:
--    SELECT column_name, data_type, is_nullable FROM information_schema.columns
--    WHERE table_schema='public' AND table_name='agent_conversations'
--      AND column_name IN ('archived_at','archived_by');
--    SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--    WHERE conrelid='public.agent_conversations'::regclass AND contype='f';
--
-- 2. The one-directional CHECK:
--    SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--    WHERE conrelid='public.agent_conversations'::regclass
--      AND conname='agent_conversations_archived_by_requires_archived_at';
--    -- expect: CHECK ((archived_by IS NULL) OR (archived_at IS NOT NULL))
--
-- 3. The partial index:
--    SELECT indexname, indexdef FROM pg_indexes
--    WHERE schemaname='public' AND tablename='agent_conversations';
--    -- expect idx_agent_conversations_workspace_active … WHERE (archived_at IS NULL)
--
-- 4. Exactly ONE trigger on the table (the replaced one, not two):
--    SELECT tgname FROM pg_trigger
--    WHERE tgrelid='public.agent_conversations'::regclass AND NOT tgisinternal;
--
-- 5. FORGED-OWNER PROBE — run as a rolled-back block under a forged `authenticated` JWT claim set:
--
--      SELECT set_config('request.jwt.claims','{"sub":"<owner uuid>","role":"authenticated"}', true);
--      SET LOCAL ROLE authenticated;
--
--    NOT under a bare `SET ROLE authenticated`. Without the owning `sub` claim the row is filtered out
--    by RLS, the BEFORE UPDATE trigger never fires, the UPDATE reports `UPDATE 0`, and the probe
--    reports a WORKING guard as broken (see the false-negative solution doc).
--
--    TWO more ways to get the same false negative — verified while writing this migration:
--      * the probe user's `publishers.is_staff` must be TRUE. `client_workspaces.owner_all` gates on
--        `created_by = auth.uid() AND is_staff(auth.uid())`, and `agent_conversations.workspace_owner_all`
--        resolves its workspace through that policy — so a non-staff owner sees zero conversations.
--      * `psql -q` SUPPRESSES the `UPDATE n` command tag, so a silently-filtered UPDATE looks
--        identical to a clean pass. Select `count(*)` first and confirm the row is visible.
--
--    Expect, for a conversation in a workspace the forged user owns:
--      a. UPDATE … SET archived_by = <other user>          → ERROR 42501
--      b. UPDATE … SET archived_at = now()                 → ERROR 42501
--      c. UPDATE … SET archived_at = NULL (on an archived row) → ERROR 42501 (the un-audited unarchive)
--      d. UPDATE … SET title = 'still writable'            → SUCCEEDS (not a blanket write block)
--      e. the real service-role archive UPDATE             → SUCCEEDS
--
-- 6. The `is_ri_detach` carve-out actually admits the FKs' ON DELETE SET NULL.
--
--    First confirm the grant this depends on is INTACT — `authenticated` MUST still hold DELETE on
--    `publishers`. `publishers_delete_own` grants self-delete deliberately, and that DELETE is step 1
--    of the documented DELETE + re-INSERT escalation chain which is supposed to survive until it dies
--    at the INSERT guard (see the exploit test in `__tests__/integration/rls-smoke.test.ts`).
--
--    Revoking it was tried during review and REVERTED. It appears to fix the RI abort — a
--    service_role-only DELETE always takes the guard's exempt arm — but it does so by removing a
--    capability an RLS policy grants, and it turns that exploit test's step-1 pass into a 42501 for
--    an unrelated reason, so the test stops proving the chain dies in the right place.
--
--    SELECT grantee, privilege_type FROM information_schema.table_privileges
--    WHERE table_schema='public' AND table_name='publishers' AND privilege_type IN ('DELETE','TRUNCATE')
--    ORDER BY grantee;
--    -- expect (verified on prod 2026-07-25): anon and authenticated hold DELETE and NOT TRUNCATE;
--    -- postgres and service_role hold both. If anon/authenticated are missing DELETE, the revoke has
--    -- been reapplied — put it back rather than "fixing" this step.
--
--    Then the referential action itself. It MUST run under a forged `authenticated` claim set, exactly
--    as step 5 does — this is the part that is easy to get wrong. Run as `postgres`, or from any
--    claim-less session, the guard's `auth.role() IS NOT NULL` arm exempts the statement outright, so
--    the DELETE succeeds whether or not the carve-out exists. That is a false pass: it certifies
--    nothing about the fix.
--
--      BEGIN;
--        SELECT set_config('request.jwt.claims','{"sub":"<owner uuid>","role":"authenticated"}', true);
--        SET LOCAL ROLE authenticated;
--        -- a publisher that started, archived, or sent a message in at least one chat
--        DELETE FROM public.publishers WHERE id = '<owner uuid>';
--        -- expect: SUCCEEDS (pre-fix: ERROR 42501 'started_by is server-managed')
--        RESET ROLE;   -- see below before reading anything back
--        -- expect: the conversation KEEPS archived_at, with archived_by AND started_by nulled (KTD4),
--        -- and any agent_messages.sender_id it wrote nulled too
--      ROLLBACK;
--
--    The `RESET ROLE` is load-bearing, not tidiness: deleting the owner's `publishers` row makes
--    `is_staff(auth.uid())` false, so `workspace_owner_all` now filters the conversation out and the
--    verification READ would see zero rows — the same false negative step 5 warns about, arriving by a
--    different route. The DELETE has already run under the guard by that point, so resetting the role
--    only restores visibility; it does not weaken what was proven.
--
--    Pinned in CI by `__tests__/integration/rls-smoke.test.ts`
--    ("a publisher who STARTED and ARCHIVED a chat can still be deleted (RI action not blocked)"), which
--    exercises all three columns across both trigger functions in one DELETE.
