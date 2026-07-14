-- Corrective. `20260715_brand_kit_ingest.sql` had already been applied to production when this
-- was caught, so the fix ships as its own migration rather than an edit to a migration that ran.
-- (The source file was fixed too, so a fresh apply reaches this state in one step and re-running
-- this one is a no-op. Both are idempotent.)
--
-- ─── What was wrong ───
--
-- The original revoked `anon` and stopped there. But on THIS project,
-- `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public` grants ALL to anon AND
-- authenticated on every table a migration creates in `public`. Verified against prod after the
-- apply: `authenticated` held DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on
-- both new tables.
--
-- ─── Why RLS was not already enough ───
--
-- RLS was on, with one staff-only SELECT policy per table and no write policy, so PostgREST
-- INSERT/UPDATE/DELETE were default-denied. But **TRUNCATE IS NOT SUBJECT TO RLS.** A role
-- holding TRUNCATE empties the table straight through every policy on it. PostgREST exposes no
-- TRUNCATE verb, so nothing could reach it from a browser today — this was latent, not live. It
-- stops being latent the moment any other path reaches that connection, and a grant that is only
-- safe because of a property of the HTTP layer above it is not a grant worth keeping.
--
-- The rule, restated: enabling RLS does not shrink a grant. REVOKE to zero, then grant back
-- exactly what the RLS-mediated path needs — here, SELECT, which the policy then narrows to
-- staff. Every write goes through the service-role client behind a route check.

BEGIN;

REVOKE ALL ON public.brand_kit_ingest_runs FROM anon, authenticated;
REVOKE ALL ON public.brand_kit_assets      FROM anon, authenticated;

GRANT SELECT ON public.brand_kit_ingest_runs TO authenticated;
GRANT SELECT ON public.brand_kit_assets      TO authenticated;

COMMIT;

-- Verify (expect exactly one row per table, grantee=authenticated, privs=SELECT):
--
--   select table_name, grantee, string_agg(distinct privilege_type, ',') as privs
--   from information_schema.role_table_grants
--   where grantee in ('anon','authenticated','PUBLIC')
--     and table_name in ('brand_kit_ingest_runs','brand_kit_assets')
--   group by table_name, grantee;
