-- O1 follow-up · Stop a client forging the onboarding-lifecycle columns via direct PostgREST.
--
-- APPLIED TO PROD 2026-07-16 (ledger: `client_workspaces_block_client_writes`), in two passes.
--
-- Pass 1 applied the BEFORE UPDATE form. Code review then found that form left the INSERT path wide
-- open (see "INSERT is part of the hole" below) — reproduced live: a non-staff user could INSERT a
-- row born already 'onboarded' with a forged approver. Pass 2 applied this file as it now stands,
-- with the BEFORE INSERT arm.
--
-- Prod and this file agree as of 2026-07-16, verified by querying prod directly rather than trusting
-- the apply's success response — the failure mode this whole migration exists to document is a DDL
-- statement that reports success and changes nothing (see "Why a trigger" below):
--   * pg_get_triggerdef → `BEFORE INSERT OR UPDATE ON public.client_workspaces` ✓
--   * function body carries the TG_OP='INSERT' arm and all four column clauses ✓
--   * has_function_privilege: authenticated=f, anon=f, service_role=t ✓ (sec-new-01 footer)
--   * client_workspaces_onboarded_by_fkey present ✓
--   * all 11 live workspaces still `onboarded` — the apply locked nobody out ✓
--
-- The file is idempotent (CREATE OR REPLACE + DROP TRIGGER IF EXISTS + a constraint-guarded DO
-- block), so re-running it is safe and is the intended way to apply it.
--
-- Rollback: `DROP TRIGGER client_workspaces_block_client_writes_trg ON public.client_workspaces;`
-- restores the pre-migration behaviour (the gate columns become client-writable again — you are
-- reopening the hole, not returning to safety). The FK and the function can be left in place.
--
-- Supersedes `20260716_revoke_client_onboarding_column_writes.sql`, which took the obvious
-- column-REVOKE approach. That approach does not work — see "Why a trigger" below. It was applied
-- first (ledger: `revoke_client_onboarding_column_writes`) and changed exactly nothing except
-- adding the FK at the bottom of this file, which is why the FK block is kept here and is
-- idempotent.
--
-- ─── The hole ───
--
-- `20260716_client_onboarding_status.sql` reasoned about table GRANTS and concluded that ADD COLUMN
-- inherits the table's grants, so no grant footer was needed. True, and the wrong half of the
-- picture: `client_workspaces` carries a pre-existing ROW-level policy
--
--     owner_all  FOR ALL  TO authenticated
--       USING (created_by = auth.uid() AND archived_at IS NULL)
--
-- `FOR ALL` covers UPDATE and is column-blind, so the four new columns landed somewhere a
-- workspace's own creator can write them directly, with no route, no CAS, no guideline:
--
--   * `onboarding_status` — self-unlock the O6 hard gate without approving anything, producing the
--     state this release exists to eliminate: an unlocked workspace whose agent has no brand doc.
--   * `onboarded_by` / `onboarded_at` — forge the approval audit trail. The approve route derives
--     the approver from the session server-side precisely so it cannot be forged; an open write
--     path makes that guarantee decorative. sec-new-01 in its table form.
--   * `content_language` — reaches the agent's system prompt verbatim as "WRITE IN <x>". The route
--     bounds it with an ISO-ish regex; a direct write answers to nothing.
--
-- ─── INSERT is part of the hole, not outside it ───
--
-- An earlier draft of this file claimed the residual risk away: "every `client_workspaces` row is
-- created by a staff user — both insert paths are is_staff-gated". That is true of the ROUTES and
-- false of the DATABASE, which is the same reasoning error one level over: #354 reasoned about
-- GRANTs and missed the POLICY; reasoning about the POLICY on UPDATE alone misses it on INSERT.
--
-- `owner_all` is the table's ONLY policy. It is FOR ALL (so it covers INSERT), its WITH CHECK is
-- `created_by = auth.uid()` — no is_staff predicate — and `authenticated` holds a table-level GRANT
-- that includes INSERT. `is_staff` lives only in POST /api/workspaces; PostgREST is reachable
-- without it. So before this trigger grew an INSERT arm, any signed-in NON-staff user could
-- POST /rest/v1/client_workspaces with `created_by = <own uid>, onboarding_status = 'onboarded',
-- onboarded_by = <any staff uid>` and get a workspace born already through the O6 gate, with a
-- forged approver and an unvalidated content_language. Verified live against the integration
-- database: the INSERT succeeded and returned the forged values.
--
-- That is strictly MORE reachable than the UPDATE hole above it: the UPDATE hole needs a workspace
-- you already own (staff-only today), the INSERT hole needs only a signup. Hence the trigger fires
-- BEFORE INSERT OR UPDATE. RLS still confines all of this to the actor's OWN row, so it is own-row
-- tampering defence, not a cross-tenant fix.
--
-- Note the sibling Clients-section tables (client_interviews, editorial_guidelines,
-- editorial_guideline_versions, client_workspace_audit_log) all carry `is_staff(auth.uid())` in
-- their policies, per the CLAUDE.md rule. `client_workspaces` — the parent — is the one exception.
-- Adding an is_staff arm to `owner_all`'s WITH CHECK is the durable root-cause fix and is
-- deliberately NOT done here: it changes a pre-existing policy that also governs `name`, `slug` and
-- `agent_config`, so it wants its own pass with its own tests. This trigger closes the gate columns.
--
-- ─── Why a trigger and NOT a column REVOKE ───
--
-- The obvious fix is `REVOKE UPDATE (onboarding_status, …) FROM authenticated`. It does nothing,
-- and silently: `authenticated` holds TABLE-level UPDATE on this table, which implies every column,
-- and a column-level REVOKE only removes column-specific grants. Postgres accepts the statement and
-- changes not one privilege — verified on prod, where all four columns stayed writable after it ran.
-- Making it work would mean revoking the table grant and re-granting UPDATE column-by-column, which
-- leaves a trap: column grants do not extend to columns added later, so the next ALTER TABLE would
-- silently make its new column un-writable by the owner UI.
--
-- So: mirror the pattern this repo already uses for exactly this problem —
-- `story_studio_block_client_writes` (20260612, extended 20260623): a trigger that rejects a write
-- to a server-managed column unless the writer is service-role. Note the precedent is BEFORE UPDATE
-- only; this one fires BEFORE INSERT OR UPDATE, because on THIS table INSERT is reachable by any
-- signed-in user (see above) — the pattern is borrowed, not copied.
--
-- `auth.role() IS NOT NULL` keeps direct SQL working: a hand-run migration or SQL-Editor statement
-- has no JWT, so the grandfather UPDATE and any future ops fix are unaffected.

CREATE OR REPLACE FUNCTION public.client_workspaces_block_client_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
-- Pin search_path on every SECURITY DEFINER function (project convention —
-- 20260512_harden_helper_functions_search_path.sql).
SET search_path = public
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      -- There is no OLD on an INSERT, so the comparison is against the values a *fresh* row is
      -- allowed to carry: locked, unapproved, no language. `onboarding_status` is NOT NULL DEFAULT
      -- 'onboarding', so a client that omits it arrives here already holding the default and passes;
      -- one that supplies 'onboarded' is rejected. This keeps POST /api/workspaces working — it
      -- inserts with a USER-SCOPED client and explicitly sets onboarding_status = 'onboarding' —
      -- while refusing a row that tries to be born already through the gate.
      IF NEW.onboarding_status IS DISTINCT FROM 'onboarding'
        OR NEW.onboarded_at     IS NOT NULL
        OR NEW.onboarded_by     IS NOT NULL
        OR NEW.content_language IS NOT NULL
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    ELSE
      IF NEW.onboarding_status IS DISTINCT FROM OLD.onboarding_status
        OR NEW.onboarded_at    IS DISTINCT FROM OLD.onboarded_at
        OR NEW.onboarded_by    IS DISTINCT FROM OLD.onboarded_by
        OR NEW.content_language IS DISTINCT FROM OLD.content_language
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS client_workspaces_block_client_writes_trg ON public.client_workspaces;
CREATE TRIGGER client_workspaces_block_client_writes_trg
  BEFORE INSERT OR UPDATE ON public.client_workspaces
  FOR EACH ROW EXECUTE FUNCTION public.client_workspaces_block_client_writes();

-- Trigger functions are invoked internally by Postgres and never need an EXECUTE grant for
-- non-service-role principals. On this Supabase project `REVOKE … FROM PUBLIC` alone is
-- insufficient — ALTER DEFAULT PRIVILEGES re-grants anon/authenticated at CREATE time — so revoke
-- them by name (docs/solutions/security-issues: supabase-default-privileges-revoke-public-insufficient).
REVOKE EXECUTE ON FUNCTION public.client_workspaces_block_client_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.client_workspaces_block_client_writes() TO service_role;

-- `onboarded_by` records a real person; match the FK discipline brand_research_runs.actor_user_id
-- already uses, so a deleted account cannot leave a dangling approver id in the audit trail.
--
-- The FK and the trigger above interact, and it is worth recording so a future 42501 here is not
-- debugged as a mystery: ON DELETE SET NULL performs an internal UPDATE of `onboarded_by`, which
-- the trigger inspects. `auth.role()` reads the `request.jwt.claims` GUC — session state that the
-- RI trigger does NOT clear — so a `DELETE FROM auth.users` issued on a connection carrying
-- authenticated claims would cascade into a rejected UPDATE and fail the delete. Harmless today:
-- GoTrue deletes users on its own connection as supabase_auth_admin with no JWT claims, so
-- auth.role() is NULL and the escape hatch lets the cascade through; a service-role delete takes
-- the service_role arm. If a self-serve "delete my account" path is ever added under an
-- authenticated session, this trigger needs a pg_trigger_depth() > 0 exemption.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'client_workspaces_onboarded_by_fkey'
      AND conrelid = 'public.client_workspaces'::regclass
  ) THEN
    ALTER TABLE public.client_workspaces
      ADD CONSTRAINT client_workspaces_onboarded_by_fkey
      FOREIGN KEY (onboarded_by) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END $$;

-- ─── Verify ───
--
-- 1. A client write to a gate column is rejected (expect ERROR 42501 'column is server-managed'):
--      SET LOCAL request.jwt.claims = '{"role":"authenticated"}';
--      UPDATE public.client_workspaces SET onboarding_status='onboarded' WHERE id='<some id>';
--
-- 2. A client write to a NORMAL column still works (expect UPDATE 1) — the trigger must not become
--    a blanket write block:
--      SET LOCAL request.jwt.claims = '{"role":"authenticated"}';
--      UPDATE public.client_workspaces SET name = name WHERE id='<some id>';
--
-- 3. Direct SQL (no JWT) still writes, so the grandfather UPDATE and ops fixes are unaffected:
--      UPDATE public.client_workspaces SET onboarding_status='onboarded' WHERE id='<some id>';
--
-- 4. The FK exists:
--      SELECT conname FROM pg_constraint WHERE conname='client_workspaces_onboarded_by_fkey';
--
-- 5. A client cannot INSERT a row born through the gate (expect ERROR 42501):
--      SET LOCAL request.jwt.claims = '{"role":"authenticated","sub":"<uid>"}';
--      INSERT INTO public.client_workspaces (name, slug, created_by, onboarding_status)
--        VALUES ('x', 'x-1', '<uid>', 'onboarded');
--
-- 6. A client CAN still INSERT a normal, locked workspace — Add Client must keep working
--    (expect INSERT 1):
--      SET LOCAL request.jwt.claims = '{"role":"authenticated","sub":"<uid>"}';
--      INSERT INTO public.client_workspaces (name, slug, created_by, onboarding_status)
--        VALUES ('x', 'x-2', '<uid>', 'onboarding');
