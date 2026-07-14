-- Revoke TRUNCATE from anon and authenticated on every table in `public`.
--
-- APPLIED TO PROD 2026-07-15. This file is the record of what was run.
--
-- ═══ The bug ═══
--
-- This project carries
--
--     ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
--       GRANT ALL ON TABLES TO anon, authenticated;
--
-- and migrations run AS `postgres`. So every `CREATE TABLE` in `public` has silently handed
-- `anon` and `authenticated` the full set — `arwdDxtm`, where the **D is TRUNCATE**.
--
-- Measured against prod before this ran:
--
--     TRUNCATE granted to anon           →  80 tables
--     TRUNCATE granted to authenticated  →  82 tables
--
-- `credits`. `publishers`. `compliance_audit_log`. `social_connections`. `runs`. All of them.
--
-- ═══ Why RLS did not save us ═══
--
-- Because **TRUNCATE IS NOT A ROW OPERATION.** RLS policies are consulted per row, so no policy
-- is ever evaluated for a TRUNCATE — a grantee empties the table straight through every policy
-- on it. Enabling RLS narrows SELECT/INSERT/UPDATE/DELETE. It does not shrink a grant, and it
-- does not police this one.
--
-- Reviewing the policies is not reviewing the grant. The repo already learned this for
-- SECURITY DEFINER *functions* (sec-new-01) and for two brand-kit *tables*
-- (20260715_harden_brand_kit_ingest_grants.sql). It is the same lesson, and it was never
-- generalised — those two tables were the only clean ones in the entire schema.
--
-- ═══ Why this is latent and not live — and why we are fixing it anyway ═══
--
-- PostgREST exposes no TRUNCATE verb, so a browser holding the anon key cannot reach it today.
-- That is the ONLY thing standing in front of it. A grant that is safe only because of a
-- property of the HTTP layer above it is not a grant worth keeping: it stops being safe the
-- moment anything else reaches that connection (a direct DSN, pg_net, dblink, a SECURITY INVOKER
-- function taking user input, or any future Supabase data path).
--
-- ═══ Why this is surgical, and cannot break the app ═══
--
-- It removes exactly ONE privilege: the one RLS cannot police and the app never uses.
--
--   * INSERT / UPDATE / DELETE are KEPT — 81 tables genuinely need them; that is how the
--     browser writes through PostgREST, with RLS narrowing each row. Revoking those would
--     break the product.
--   * SELECT is KEPT.
--   * `service_role` and `postgres` are UNTOUCHED — they keep TRUNCATE (85 tables). The
--     service client is how every admin/server path already works.
--
-- The second statement is the one that makes this durable. Without it the REVOKE rots on the
-- very next `CREATE TABLE`, because the default privilege would grant TRUNCATE right back.

BEGIN;

REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM anon, authenticated;

-- Stop the bleeding at the source. Migrations run as `postgres`, so this is the grantor that
-- governs our own DDL. New tables in `public` now arrive WITHOUT TRUNCATE for anon/authenticated
-- instead of needing a per-table REVOKE footer that someone will eventually forget.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE TRUNCATE ON TABLES FROM anon, authenticated;

COMMIT;

-- ─── Verified against prod immediately after apply ───
--
--   tables granting TRUNCATE to anon .................. 80 → 0
--   tables granting TRUNCATE to authenticated ......... 82 → 0
--   tables granting INSERT/UPDATE/DELETE to authenticated ... 81 → 81   (app unaffected)
--   service_role TRUNCATE ............................. 85 → 85         (untouched)
--   default ACL for postgres .......................... anon=arwdDxtm → anon=arwdxtm
--                                                       (the D is gone; new tables are clean)
--   has_table_privilege('authenticated','credits','TRUNCATE') ......... false
--   has_table_privilege('authenticated','story_projects','INSERT') .... true
--
-- Re-verify at any time:
--
--   SELECT grantee, count(DISTINCT table_name)
--     FROM information_schema.role_table_grants
--    WHERE table_schema = 'public'
--      AND grantee IN ('anon','authenticated')
--      AND privilege_type = 'TRUNCATE'
--    GROUP BY grantee;                                  -- expect ZERO rows
