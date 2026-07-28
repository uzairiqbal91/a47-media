-- Forward security fix for environments where
-- 20260724230000_agent_turn_attachments.sql has already been applied.
--
-- SECURITY DEFINER functions receive EXECUTE from PUBLIC by default. Keep the
-- attachment-aware create_agent_turn overloads callable only by the service role.
REVOKE ALL ON FUNCTION public.create_agent_turn(
  uuid,
  uuid,
  uuid,
  uuid,
  text,
  jsonb
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_agent_turn(
  uuid,
  uuid,
  uuid,
  uuid,
  text,
  jsonb
) TO service_role;

REVOKE ALL ON FUNCTION public.create_agent_turn(
  uuid,
  uuid,
  uuid,
  uuid,
  text,
  jsonb,
  text,
  jsonb
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_agent_turn(
  uuid,
  uuid,
  uuid,
  uuid,
  text,
  jsonb,
  text,
  jsonb
) TO service_role;
