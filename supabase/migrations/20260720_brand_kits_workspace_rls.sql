-- #344 Stage 3 — retire the per-user (publisher_id) RLS on brand_kits + close the grant footgun.
--
-- PENDING PROD APPLICATION — HAND-RUN, and ONLY AFTER the code (Stage 1/4 readers + writers, all now
-- service-role) has merged AND the Stage-2 data migration (supabase/prepared/) has run. Order matters:
-- the readers must be workspace-first BEFORE these policies change, or a user-JWT read would break —
-- but in practice every brand_kits reader/writer is now SERVICE-ROLE (owner-arm authorized in-route),
-- so this RLS change is defense-in-depth + posture, not a functional dependency of any live reader.
--
-- The integration harness globs supabase/migrations/, so this replays on the baseline there. It nets
-- -3 policies (4 legacy → 1 staff-select); if the global-setup policy-count floor trips, that floor is
-- the stale value, not this migration.
--
-- ─── Two things this fixes ───
--
-- 1. The publisher_id policies are dead after Stage 2 (publisher_id is nulled). `brand_kits` is now a
--    WORKSPACE asset — mirror the sibling `brand_kit_assets` posture: staff-readable via is_staff, every
--    write through the service-role client behind a route check (no authenticated write policy).
-- 2. The grant footgun (verified on prod 2026-07-20): `ALTER DEFAULT PRIVILEGES FOR ROLE postgres`
--    handed anon AND authenticated the FULL grant set (INSERT/UPDATE/DELETE/…) on brand_kits at
--    creation. RLS default-denies anon (no policy matches a null auth.uid()), but the grants are the
--    latent hole (TRUNCATE is not policed by RLS). Revoke to zero, then GRANT SELECT to authenticated
--    (RLS narrows it to staff) + GRANT ALL to service_role (the only writer).

BEGIN;

REVOKE ALL ON public.brand_kits FROM PUBLIC;
REVOKE ALL ON public.brand_kits FROM anon;
REVOKE ALL ON public.brand_kits FROM authenticated;
GRANT SELECT ON public.brand_kits TO authenticated;
GRANT ALL ON public.brand_kits TO service_role;

-- Retire the per-user policies (all keyed on the now-dead publisher_id).
DROP POLICY IF EXISTS brand_kits_select_own ON public.brand_kits;
DROP POLICY IF EXISTS brand_kits_insert_own ON public.brand_kits;
DROP POLICY IF EXISTS brand_kits_update_own ON public.brand_kits;
DROP POLICY IF EXISTS brand_kits_delete_own ON public.brand_kits;

-- Staff-readable. Every reader is service-role behind an owner-arm/route check, so this is
-- defense-in-depth staff visibility (mirrors brand_kit_assets_staff_select). No authenticated write
-- policy by design — the dedupe/create/update all go through the service client.
DROP POLICY IF EXISTS brand_kits_staff_select ON public.brand_kits;
CREATE POLICY brand_kits_staff_select
  ON public.brand_kits FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

COMMIT;

-- ─── UNIQUE(publisher_id) is deliberately KEPT as an inert guard ───
--
-- After Stage 2 every brand_kits.publisher_id is NULL, and NULLs don't collide under a UNIQUE — so
-- brand_kits_publisher_id_key is inert. No code inserts publisher_id anymore (the lazy-create paths
-- were repointed to workspace-scoped kits in Stage 4), so the constraint now only guards against a
-- regression re-introducing a duplicate per-user insert. Left in place on purpose (the plan's
-- "drop/GUARD" — this is the guard). The publisher_id column stays too: the resolver's legacy fallback
-- still reads it until every kit is migrated.

-- Verify (prod, after apply):
--   SELECT polname FROM pg_policy WHERE polrelid='public.brand_kits'::regclass;                 -> brand_kits_staff_select only
--   SELECT grantee, privilege_type FROM information_schema.role_table_grants
--     WHERE table_name='brand_kits' AND grantee IN ('anon','authenticated');                    -> authenticated/SELECT only
--   SET ROLE anon; SELECT * FROM public.brand_kits;                                              -> permission denied
