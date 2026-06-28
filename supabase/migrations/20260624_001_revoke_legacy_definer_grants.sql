-- Revoke over-broad EXECUTE on legacy SECURITY DEFINER functions (issue #270, sec-new-01).
--
-- Per docs/solutions/security-issues/supabase-default-privileges-revoke-public-insufficient.md,
-- Supabase's ALTER DEFAULT PRIVILEGES re-grants EXECUTE to anon/authenticated on every new
-- SECURITY DEFINER function, so a `REVOKE ... FROM PUBLIC`-only migration leaves the explicit
-- role grants intact. A function that takes caller-supplied identity params (p_user_id/
-- p_publisher_id) then lets any signed-in user forge attribution / escalate.
--
-- scripts/compliance/revoke-probe.sql run against green-dog prod (2026-06-24) flagged 11
-- offenders in three classes. All are verified safe to revoke:
--   * Trigger functions: invoked by the trigger mechanism as definer — the invoking role's
--     EXECUTE grant is irrelevant, so revoking changes no behavior.
--   * Identity-param RPCs: the sec-new-01 escalation class; every live caller is service-role
--     (deduct_credit/refund_credit, the legacy singular variants, have zero app callers after #278).
--   * API-lease RPCs: CLAUDE.md mandates service-role-only; called only via withAdvisoryLock().
--
-- REVOKE/GRANT are idempotent. After this runs, revoke-probe.sql returns zero rows.

BEGIN;

-- Trigger functions (5)
REVOKE EXECUTE ON FUNCTION public.broadcast_agent_message() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_graphic_image_upload() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.story_studio_block_client_writes() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.update_workspace_content_stats() FROM PUBLIC, anon, authenticated;

-- Identity-param RPCs (4)
REVOKE EXECUTE ON FUNCTION public.deduct_credit(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.deduct_credit(uuid, uuid, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.refund_credit(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.refund_credit(uuid, uuid, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.promote_master_to_definitive(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.promote_master_to_definitive(uuid, uuid, uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.replace_current_editorial_guideline_version(uuid, jsonb, uuid, boolean, integer) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.replace_current_editorial_guideline_version(uuid, jsonb, uuid, boolean, integer) TO service_role;

-- API-lease RPCs (2)
REVOKE EXECUTE ON FUNCTION public.try_acquire_api_lease(text, integer) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.try_acquire_api_lease(text, integer) TO service_role;
REVOKE EXECUTE ON FUNCTION public.release_api_lease(text) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.release_api_lease(text) TO service_role;

COMMIT;
