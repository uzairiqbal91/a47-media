-- ============================================
-- REVOKE promote_master_to_definitive from authenticated role.
-- Date: 2026-05-13
-- Plan: code-review residuals (P0 sec-new-01)
--
-- The function is SECURITY DEFINER and takes `p_user_id uuid` as a parameter
-- (not auth.uid()), writing changed_by = p_user_id to client_workspace_audit_log
-- and mutating lens_versions.is_definitive across all workspaces.
--
-- Original migrations 20260511_create_promote_master_to_definitive_fn.sql
-- and 20260512_promote_master_to_definitive_require_am.sql both granted
-- EXECUTE TO authenticated "so future RLS-bound callers can use it too".
-- That grant lets any signed-in user call the RPC directly via PostgREST,
-- forging audit attribution with arbitrary changed_by AND bypassing the
-- route-level staff gate (createStaffWorkspaceSession), corrupting Master
-- House Lens definitive state across every workspace.
--
-- Fix: revoke from authenticated. The legitimate caller is the
-- /api/clients/[workspaceId]/master-lens/[lensId]/definitive route via the
-- service-role client, which retains EXECUTE through its service_role grant.
-- The B5 audit-log changed_by = auth.uid() invariant is preserved because
-- the only remaining caller is server-side code that owns the user identity.
-- ============================================

REVOKE EXECUTE ON FUNCTION public.promote_master_to_definitive(uuid, uuid, uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.promote_master_to_definitive(uuid, uuid, uuid) FROM PUBLIC;
-- service_role grant from the original migration is preserved.

COMMENT ON FUNCTION public.promote_master_to_definitive(uuid, uuid, uuid) IS
  'Atomically promote a Master House Lens version to Definitive. Clears any '
  'prior Definitive for the same lens_id, sets is_definitive=true on the '
  'target, points client_workspaces.lens_id at the lens row, and writes an '
  'audit row. Returns status (ok|not_found|stale|already_definitive|no_am) '
  'plus metadata. Called via .rpc() from U7''s Definitive route. '
  'EXECUTE is restricted to service_role — direct authenticated calls would '
  'bypass the route-level staff gate and forge audit attribution (sec-new-01).';
