-- ============================================================================
-- Phase A / U1 — corrective REVOKE for the U1 SECURITY DEFINER trigger functions.
-- Date: 2026-06-19
--
-- Supabase ships `ALTER DEFAULT PRIVILEGES ... GRANT EXECUTE ON FUNCTIONS TO
-- anon, authenticated, service_role`, so a freshly-created function is EXECUTE-able by
-- anon/authenticated even though the body REVOKEs FROM PUBLIC. A bare REVOKE FROM PUBLIC
-- therefore leaves a SECURITY DEFINER routine authenticated-callable — the exact
-- sec-new-01 / AE15 gap. The 003 migration as first applied to prod only revoked FROM
-- PUBLIC; this migration completes the lockdown (idempotent; 003 has since been corrected
-- in-file too, so a fresh replay is already correct and this is a redundant no-op there).
-- ============================================================================

REVOKE EXECUTE ON FUNCTION enforce_regulated_piece_status() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION enforce_jurisdiction_set_no_exempt_pieces() FROM PUBLIC, anon, authenticated;
