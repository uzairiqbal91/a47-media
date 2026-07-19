-- Staff Mission Control · make the chat-attribution columns SERVER-MANAGED.
--
-- APPLY TO PROD BY HAND, after 20260719_add_agent_chat_attribution.sql and BEFORE the U9–U12 code
-- deploys. This file is the record + hand-apply source; it also auto-applies in the integration
-- harness + CI fresh-replay. Idempotent (CREATE OR REPLACE + DROP TRIGGER IF EXISTS), so re-running
-- is safe and is the intended way to apply it.
--
-- ─── Why a trigger (not a column REVOKE) ───
--
-- `agent_conversations` and `agent_messages` each carry `GRANT ALL TO authenticated` + a FOR-ALL
-- `workspace_owner_all` RLS policy, so a workspace's own creator can write these tables directly via
-- PostgREST. A column-level `REVOKE UPDATE (started_by) FROM authenticated` does nothing: the table
-- grant implies every column, and a column REVOKE only removes column-specific grants (verified for
-- the sibling client_workspaces case). So mirror the repo's server-managed-column pattern
-- (client_workspaces_block_client_writes / story_studio_block_client_writes): a BEFORE INSERT OR
-- UPDATE trigger that rejects a write of the guarded column unless the writer is service-role.
--
-- ─── Why NULL-aware, and why an INSERT arm (KTD6) ───
--
--  * UPDATE arm uses `NEW.<col> IS DISTINCT FROM OLD.<col>` — NULL-aware, so it blocks CLEARING to
--    NULL too. This is the subtle bypass: the chat route treats a NULL `started_by` as open (legacy
--    threads must not hard-lock), so if a staffer could run `UPDATE … SET started_by = NULL` on the
--    client's conversation, the NULL-open rule would then let them post — defeating R13. Blocking the
--    clear closes that hole.
--  * INSERT arm rejects any non-service-role insert that SUPPLIES the column (a fresh row must carry
--    NO attribution; only the service role stamps it). Without it the owner could INSERT a
--    conversation/message with a forged started_by/sender_id.
--
-- Safe for every real write path: the ONLY inserts to these tables are the chat route + agent loop,
-- both on the service-role client (auth.role()='service_role' → exempt). The user-scoped RLS client
-- never inserts here (unlike the story storyboard route — verb scope re-derived per table, not copied).
-- `auth.role() IS NOT NULL` keeps direct SQL / hand-run migrations working (no JWT → exempt), so the
-- U7 backfill and any ops fix are unaffected. RLS still confines all of this to the actor's OWN
-- workspace rows: this is own-row tampering defence, not a cross-tenant fix.

CREATE OR REPLACE FUNCTION public.agent_conversations_block_attribution_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
-- Pin search_path on every SECURITY DEFINER function (project convention).
SET search_path = public
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.started_by IS NOT NULL THEN
        RAISE EXCEPTION 'started_by is server-managed' USING ERRCODE = '42501';
      END IF;
    ELSE
      -- NULL-aware: blocks setting AND clearing (NULL-clear is the R13 bypass).
      IF NEW.started_by IS DISTINCT FROM OLD.started_by THEN
        RAISE EXCEPTION 'started_by is server-managed' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS agent_conversations_block_attribution_writes_trg ON public.agent_conversations;
CREATE TRIGGER agent_conversations_block_attribution_writes_trg
  BEFORE INSERT OR UPDATE ON public.agent_conversations
  FOR EACH ROW EXECUTE FUNCTION public.agent_conversations_block_attribution_writes();

CREATE OR REPLACE FUNCTION public.agent_messages_block_attribution_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.sender_id IS NOT NULL THEN
        RAISE EXCEPTION 'sender_id is server-managed' USING ERRCODE = '42501';
      END IF;
    ELSE
      IF NEW.sender_id IS DISTINCT FROM OLD.sender_id THEN
        RAISE EXCEPTION 'sender_id is server-managed' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS agent_messages_block_attribution_writes_trg ON public.agent_messages;
CREATE TRIGGER agent_messages_block_attribution_writes_trg
  BEFORE INSERT OR UPDATE ON public.agent_messages
  FOR EACH ROW EXECUTE FUNCTION public.agent_messages_block_attribution_writes();

-- Trigger functions are invoked internally by Postgres and never need an EXECUTE grant for
-- non-service-role principals. On this Supabase project `REVOKE … FROM PUBLIC` alone is insufficient
-- — ALTER DEFAULT PRIVILEGES re-grants anon/authenticated at CREATE time — so revoke by name and
-- re-assert on every re-apply (CREATE OR REPLACE re-triggers the default-privilege grant).
REVOKE EXECUTE ON FUNCTION public.agent_conversations_block_attribution_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_conversations_block_attribution_writes() TO service_role;
REVOKE EXECUTE ON FUNCTION public.agent_messages_block_attribution_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_messages_block_attribution_writes() TO service_role;

-- ─── Verify (rolled-back DO under a forged authenticated OWNER — NOT SET ROLE; see the false-negative
--     solution doc: a SET-ROLE probe with no owning `sub` filters the row out so the BEFORE UPDATE
--     trigger never fires and reports a working guard as broken) ───
--
-- 1. Forged UPDATE of started_by by the owner (authenticated) → ERROR 42501.
-- 2. Forged UPDATE started_by = NULL by the owner → ERROR 42501 (the NULL-clear bypass).
-- 3. Forged INSERT supplying started_by / sender_id → ERROR 42501.
-- 4. A normal title / content write by the owner still succeeds (not a blanket write block).
-- 5. The real service-role insert (with started_by / sender_id set) still succeeds.
