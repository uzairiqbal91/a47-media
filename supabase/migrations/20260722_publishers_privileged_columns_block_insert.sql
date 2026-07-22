-- P0 security fix — close the is_staff / full_platform_access self-grant via INSERT.
--
-- Surfaced by the mandatory adversarial RLS review of
-- 20260722_content_outputs_select_workspace_staff_arm.sql (plan 2026-07-22-001, Gate 1).
-- PRE-EXISTING: ~15 policies already trust is_staff; this file is the fix the review made a
-- condition of shipping in the same release window.
--
-- PENDING PROD APPLICATION — HAND-RUN. Replayed by the integration harness + CI fresh-replay;
-- red/green exploit proofs live in __tests__/integration/rls-smoke.test.ts.
--
-- ─── The hole ───
--
-- `trg_protect_is_staff` / `trg_protect_full_platform_access` are BEFORE **UPDATE** only, and
-- `publishers` is self-INSERTable/self-DELETable (`publishers_insert_own` /
-- `publishers_delete_own`, WITH CHECK/USING `auth.uid() = id`). So the "only service_role may
-- flip is_staff" invariant was enforceably true only for UPDATEs — a non-staff user could:
--
--   DELETE FROM public.publishers WHERE id = '<own>';                 -- allowed
--   INSERT INTO public.publishers (id, display_name, is_staff)
--   VALUES ('<own>', 'me', true);                                     -- allowed — no guard fires
--
-- and emerge staff: every is_staff-armed policy (editorial_guidelines, client_interviews,
-- audit log, workspace_cost_ledger, compliance reads, owner_all-gated agent tables, and now
-- content_outputs cross-workspace SELECT/realtime) opens to a forged JWT. The upsert variant
-- does NOT work (ON CONFLICT DO UPDATE fires the UPDATE guard) — DELETE+INSERT was the gap.
--
-- ─── The fix ───
--
-- Extend both guards to BEFORE INSERT OR UPDATE, mirroring the
-- client_workspaces_block_client_writes precedent: a fresh row may only be born with the
-- DEFAULT (unprivileged) value when the caller carries a non-service JWT. Legit paths are
-- unaffected:
--   * handle_new_user inserts (id, display_name) only — both columns default false → passes.
--   * Harness/ops seeding runs claim-less (auth.role() IS NULL) → skipped by design.
--   * Service-role writes (the only sanctioned staff-promotion path) → allowed.
--
-- `auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL` is the exact
-- predicate of the 20260716 client-workspaces guard: block JWT-bearing users (authenticated,
-- anon), never break claim-less admin/ops sessions.

-- One transaction: the function replaces and the trigger re-attach land atomically — no
-- window where the table sits unguarded.
BEGIN;

CREATE OR REPLACE FUNCTION public.prevent_self_update_is_staff() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      -- There is no OLD on an INSERT, so compare against the value a fresh row may carry:
      -- unprivileged. is_staff is NOT NULL DEFAULT false, so a client that omits it arrives
      -- here already holding false and passes (handle_new_user, self-signup); one that
      -- supplies true is refused.
      IF NEW.is_staff IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'is_staff is not user-mutable; only service_role may flip this column'
          USING ERRCODE = '42501';
      END IF;
    ELSE
      IF NEW.is_staff IS DISTINCT FROM OLD.is_staff THEN
        RAISE EXCEPTION 'is_staff is not user-mutable; only service_role may flip this column'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_self_update_full_platform_access() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.full_platform_access IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'Cannot modify full_platform_access'
          USING ERRCODE = '42501';
      END IF;
    ELSE
      IF NEW.full_platform_access IS DISTINCT FROM OLD.full_platform_access THEN
        RAISE EXCEPTION 'Cannot modify full_platform_access'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.prevent_self_update_is_staff() IS
  'BEFORE INSERT OR UPDATE trigger on publishers. Allowlist: only service_role (or a claim-less ops session) may birth or flip is_staff.';
COMMENT ON FUNCTION public.prevent_self_update_full_platform_access() IS
  'BEFORE INSERT OR UPDATE trigger on publishers. Allowlist: only service_role (or a claim-less ops session) may birth or flip full_platform_access.';

-- Re-attach as BEFORE INSERT OR UPDATE (CREATE TRIGGER has no OR REPLACE).
-- IF EXISTS matches the repo's hand-run convention (20260716_client_onboarding_status_block_writes
-- and siblings) so a retried operator apply doesn't error on the second DROP.
DROP TRIGGER IF EXISTS trg_protect_is_staff ON public.publishers;
CREATE TRIGGER trg_protect_is_staff
  BEFORE INSERT OR UPDATE ON public.publishers
  FOR EACH ROW EXECUTE FUNCTION public.prevent_self_update_is_staff();

DROP TRIGGER IF EXISTS trg_protect_full_platform_access ON public.publishers;
CREATE TRIGGER trg_protect_full_platform_access
  BEFORE INSERT OR UPDATE ON public.publishers
  FOR EACH ROW EXECUTE FUNCTION public.prevent_self_update_full_platform_access();

COMMIT;

-- ─── Verify (prod, after apply) ───
--
-- 1. Both triggers cover INSERT:
--    SELECT tgname, tgtype FROM pg_trigger
--    WHERE tgrelid = 'public.publishers'::regclass AND tgname LIKE 'trg_protect%';
--    -> tgtype odd bits: INSERT(4) + UPDATE(16) both set (BEFORE ROW = 2 => tgtype = 22 or 23).
--
-- 2. Exploit dead (as an authenticated non-staff JWT):
--    INSERT INTO public.publishers (id, is_staff) VALUES (auth.uid(), true);  -> 42501
--    UPDATE public.publishers SET is_staff = true WHERE id = auth.uid();      -> 42501
--    INSERT INTO public.publishers (id) VALUES (auth.uid());                  -> passes (default false)
--
-- 3. Harness seeding unaffected (claim-less session):
--    INSERT INTO public.publishers (id, is_staff) VALUES (gen_random_uuid(), true);  -> passes
