-- D1 (Phase 1.5) — mark a user's PERSONAL (ad-hoc / scratch) workspace, so the provisioner is
-- idempotent ("one personal workspace per user") and C2 can find the workspace that receives a
-- self-serve user's migrated brand kit.
--
-- PENDING PROD APPLICATION — HAND-RUN IN PROD BEFORE THE CODE MERGES (R-S1). The integration harness
-- globs supabase/migrations/ in filename order (global-setup.ts), so this is replayed on top of the
-- baseline there first. This file sorts AFTER 20260716_client_onboarding_status_block_writes.sql
-- (which creates the function it CREATE OR REPLACEs) and after 20260718's owner_all hardening.
--
-- ─── Why a marker column, and why server-managed ───
--
-- Post-#357 (20260718), `owner_all` ANDs is_staff into USING + WITH CHECK, so ONLY staff can write
-- client_workspaces via user-JWT RLS; the service-role provisioner + C2 are the real writers of this
-- flag. A self-serve user, meanwhile, may already have MANY workspaces (workspace-migration created
-- one per lens), so "created_by = user LIMIT 1" is NOT a reliable way to find THE personal one — hence
-- a dedicated boolean + a partial unique (one active personal workspace per creator).
--
-- is_personal is server-managed by the same convention as the onboarding-gate columns: the existing
-- `client_workspaces_block_client_writes` trigger is extended to reject a NON-service-role write that
-- sets/changes it. This mirrors the camera-move precedent (CLAUDE.md): a NEW migration that CREATE OR
-- REPLACEs the WHOLE function (reproducing every existing clause, or they are silently dropped) and
-- re-asserts the REVOKE/GRANT footer (CREATE OR REPLACE re-triggers ALTER DEFAULT PRIVILEGES on this
-- project). Verb scope is unchanged (BEFORE INSERT OR UPDATE — INSERT is reachable on this table). The
-- Add-Client route (authenticated, is_personal unset → DEFAULT false) still passes the INSERT arm
-- (false IS DISTINCT FROM false = false), and a staff UPDATE that doesn't touch is_personal passes the
-- UPDATE arm — both verified against the clause below before writing.

BEGIN;

ALTER TABLE public.client_workspaces
  ADD COLUMN IF NOT EXISTS is_personal boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.client_workspaces.is_personal IS
  'D1 — true for a user''s auto-provisioned personal (ad-hoc/scratch) workspace. Server-managed (only the service-role provisioner sets it; blocked for non-service-role by client_workspaces_block_client_writes). One active per creator (partial unique).';

-- One active personal workspace per creator. The provisioner races on this (23505 → return winner).
CREATE UNIQUE INDEX IF NOT EXISTS client_workspaces_one_personal_per_creator
  ON public.client_workspaces (created_by)
  WHERE is_personal AND archived_at IS NULL;

-- Extend the server-managed-column guard to cover is_personal. FULL body reproduced from
-- 20260716_client_onboarding_status_block_writes.sql + the is_personal clause in BOTH arms.
CREATE OR REPLACE FUNCTION public.client_workspaces_block_client_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.onboarding_status IS DISTINCT FROM 'onboarding'
        OR NEW.onboarded_at     IS NOT NULL
        OR NEW.onboarded_by     IS NOT NULL
        OR NEW.content_language IS NOT NULL
        OR NEW.is_personal      IS DISTINCT FROM false
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    ELSE
      IF NEW.onboarding_status IS DISTINCT FROM OLD.onboarding_status
        OR NEW.onboarded_at    IS DISTINCT FROM OLD.onboarded_at
        OR NEW.onboarded_by    IS DISTINCT FROM OLD.onboarded_by
        OR NEW.content_language IS DISTINCT FROM OLD.content_language
        OR NEW.is_personal     IS DISTINCT FROM OLD.is_personal
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- Trigger binding is unchanged (BEFORE INSERT OR UPDATE); re-assert idempotently to match the
-- 20260716 style. Atomic inside this transaction — no window where the guard is absent.
DROP TRIGGER IF EXISTS client_workspaces_block_client_writes_trg ON public.client_workspaces;
CREATE TRIGGER client_workspaces_block_client_writes_trg
  BEFORE INSERT OR UPDATE ON public.client_workspaces
  FOR EACH ROW EXECUTE FUNCTION public.client_workspaces_block_client_writes();

-- CREATE OR REPLACE re-triggers ALTER DEFAULT PRIVILEGES (grants anon/authenticated) — re-revoke.
REVOKE EXECUTE ON FUNCTION public.client_workspaces_block_client_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.client_workspaces_block_client_writes() TO service_role;

COMMIT;

-- ─── Verify (prod, after hand-apply) ───
-- 1. Column + index:
--      SELECT count(*) FROM information_schema.columns WHERE table_name='client_workspaces' AND column_name='is_personal';  -> 1
--      SELECT indexname FROM pg_indexes WHERE indexname='client_workspaces_one_personal_per_creator';                       -> 1 row
-- 2. Guard blocks a forged is_personal, in an ALWAYS-ROLLED-BACK txn under forged claims (owner row
--    needed so RLS matches — keep the owner connection / SET a `sub` that owns the row; do NOT bare
--    SET ROLE authenticated — see the SET-ROLE false-negative solution doc):
--      BEGIN; SET LOCAL request.jwt.claims = '{"role":"authenticated","sub":"<owner-uid>"}';
--      UPDATE public.client_workspaces SET is_personal = true WHERE id='<own id>';   -> ERROR 42501
--      ROLLBACK;
-- 3. Add-Client INSERT (is_personal unset) still passes; a service-role insert with is_personal=true passes.
--      SELECT has_function_privilege('authenticated','public.client_workspaces_block_client_writes()','EXECUTE'); -> f
