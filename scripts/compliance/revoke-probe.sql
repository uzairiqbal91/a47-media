-- Blanket REVOKE probe (AE15 / sec-new-01).
--
-- Asserts that NO SECURITY DEFINER function in the public schema is executable
-- by the `authenticated` or `PUBLIC` roles. The sec-new-01 lesson: a
-- SECURITY DEFINER function that takes p_user_id/p_scope as a parameter and is
-- left with the Postgres DEFAULT acl (PUBLIC ⇒ EXECUTE) lets any signed-in user
-- forge audit attribution / bypass the staff gate. Every such function MUST
-- `REVOKE EXECUTE ... FROM authenticated, PUBLIC` and `GRANT ... TO service_role`.
--
-- CRITICAL: a function with NO explicit grants has proacl IS NULL, which means
-- the Postgres default applies — and the default GRANTs EXECUTE to PUBLIC. So a
-- forgotten REVOKE is the dangerous case, and aclexplode(NULL) returns zero rows.
-- This probe therefore treats proacl IS NULL as a failure, not a pass.
--
-- Returns one row per offending (function, reason). EMPTY result = pass.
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
  proname AS function_name,
  args,
  CASE
    WHEN proacl IS NULL THEN 'DEFAULT acl ⇒ PUBLIC has EXECUTE (missing REVOKE)'
    ELSE 'explicit EXECUTE grant to anon/authenticated/PUBLIC'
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
ORDER BY function_name;
