-- Blanket REVOKE probe (AE15 / sec-new-01).
--
-- TWO assertions, because this footgun has now bitten in both shapes:
--
--   PART 1 — FUNCTIONS: no SECURITY DEFINER function in `public` is executable by
--            `authenticated` / `PUBLIC`.  (sec-new-01)
--   PART 2 — TABLES:    no table in `public` grants TRUNCATE to `anon` / `authenticated`.
--            (20260715_revoke_truncate_public_grants.sql)
--
-- Returns one row per offending object. EMPTY result = pass.
--
-- ⚠️  THIS PROBE DOES NOT CURRENTLY RUN IN CI.
--
-- `migrations-fresh-replay.yml` gates every step on a naming check
-- (`ls supabase/migrations | grep -vE '^[0-9]{8}'`), and 7 files still fail it — 6 dash-dated
-- (`2026-02-12-automation-execution.sql` …) plus `PREPARED_set_workspace_id_not_null.sql`. The
-- gate emits `::warning::` and sets `skip=true`, so the replay AND this probe are skipped while
-- the job still reports SUCCESS. Verified on main: all three steps `skipped`, conclusion
-- `success`. This is a silent-pass guard, and it is the most likely reason the TRUNCATE grant
-- reached 80 tables unnoticed.
--
-- Rename those 7 files (and confirm the replay actually passes) to give this probe teeth. Until
-- then it is documentation, not enforcement.
--
-- ═══════════════════════════════════════════════════════════════════════════════════════════
-- PART 1 — SECURITY DEFINER functions
-- ═══════════════════════════════════════════════════════════════════════════════════════════
--
-- The sec-new-01 lesson: a SECURITY DEFINER function that takes p_user_id/p_scope as a
-- parameter and is left with the Postgres DEFAULT acl (PUBLIC ⇒ EXECUTE) lets any signed-in
-- user forge audit attribution / bypass the staff gate. Every such function MUST
-- `REVOKE EXECUTE ... FROM authenticated, PUBLIC` and `GRANT ... TO service_role`.
--
-- CRITICAL: a function with NO explicit grants has proacl IS NULL, which means
-- the Postgres default applies — and the default GRANTs EXECUTE to PUBLIC. So a
-- forgotten REVOKE is the dangerous case, and aclexplode(NULL) returns zero rows.
-- This probe therefore treats proacl IS NULL as a failure, not a pass.
--
-- Allow-list: read-only predicate helpers used inside RLS policies legitimately
-- need an authenticated EXECUTE grant and perform no writes.
WITH secdef AS (
  SELECT
    p.oid,
    p.proname,
    pg_get_function_identity_arguments(p.oid) AS args,
    p.proacl
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.prosecdef = true
)
SELECT
  proname AS object_name,
  args AS detail,
  CASE
    WHEN proacl IS NULL THEN 'SECURITY DEFINER fn: DEFAULT acl ⇒ PUBLIC has EXECUTE (missing REVOKE)'
    ELSE 'SECURITY DEFINER fn: explicit EXECUTE grant to anon/authenticated/PUBLIC'
  END AS reason
FROM secdef
WHERE proname NOT IN (
        -- read-only RLS predicate helpers (no writes; safe for authenticated)
        'is_staff',
        'is_workspace_approver'
      )
  AND (
        proacl IS NULL
        OR EXISTS (
          SELECT 1
          FROM aclexplode(proacl) acl
          LEFT JOIN pg_roles r ON r.oid = acl.grantee
          WHERE acl.privilege_type = 'EXECUTE'
            -- grantee = 0 is the PUBLIC pseudo-role: aclexplode emits oid 0, which never
            -- joins pg_roles and has no 'public' rolname, so an explicit GRANT ... TO PUBLIC
            -- would otherwise slip through (the exact sec-new-01 class the probe must catch).
            AND (acl.grantee = 0 OR r.rolname IN ('anon', 'authenticated', 'public'))
        )
      )

UNION ALL

-- ═══════════════════════════════════════════════════════════════════════════════════════════
-- PART 2 — TABLE grants: nothing in `public` may grant TRUNCATE to anon/authenticated
-- ═══════════════════════════════════════════════════════════════════════════════════════════
--
-- TRUNCATE IS NOT SUBJECT TO RLS. It is not a row operation, so no policy is ever consulted —
-- a grantee empties the table straight through every policy on it. Enabling RLS narrows
-- SELECT/INSERT/UPDATE/DELETE; it does not shrink a grant, and it does not police this one.
--
-- `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon,
-- authenticated` means every CREATE TABLE here used to hand over `arwdDxtm` — and the D is
-- TRUNCATE. That reached 80 tables (anon) / 82 (authenticated) before it was caught.
-- 20260715_revoke_truncate_public_grants.sql revokes it and strips D from the default ACL, so a
-- NEW table now arrives clean. This assertion is what stops it coming back.
--
-- Deliberately narrow: we assert ONLY on TRUNCATE. INSERT/UPDATE/DELETE grants to
-- `authenticated` are legitimate and load-bearing here — that is how the browser writes through
-- PostgREST with RLS narrowing each row (81 tables rely on it). service_role is out of scope by
-- design; it is the server's identity and is expected to hold everything.
SELECT
  g.table_name AS object_name,
  g.grantee AS detail,
  'TABLE grants TRUNCATE to ' || g.grantee ||
    ' — RLS does NOT police TRUNCATE; REVOKE it (see 20260715_revoke_truncate_public_grants.sql)' AS reason
FROM information_schema.role_table_grants g
WHERE g.table_schema = 'public'
  AND g.grantee IN ('anon', 'authenticated')
  AND g.privilege_type = 'TRUNCATE'

ORDER BY object_name;
