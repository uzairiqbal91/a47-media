-- ENG-914 follow-up: lock allowlist lookup RPCs to service_role.
--
-- Staging already has public.external_workspace_allowlist, both lookup functions,
-- their indexes and staff RLS policy, and the allowlist rows. This file does not
-- create or replace any of that. REVOKE/GRANT and ALTER OWNER are idempotent, so
-- it is safe where 20260928_01 already ran (including its old GRANT to authenticated)
-- and safe where the corrected 20260928_01 already revoked anon/authenticated.
--
-- Do not add CREATE INDEX or CREATE POLICY here. Those statements in 20260928_01
-- are not idempotent and will fail on staging.

ALTER FUNCTION public.is_workspace_allowlisted(text, uuid) OWNER TO postgres;
ALTER FUNCTION public.get_allowlisted_workspaces(text) OWNER TO postgres;

REVOKE EXECUTE ON FUNCTION public.is_workspace_allowlisted(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_allowlisted_workspaces(text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.is_workspace_allowlisted(text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_allowlisted_workspaces(text) TO service_role;
