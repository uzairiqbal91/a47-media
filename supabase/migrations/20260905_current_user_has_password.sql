-- Return password-credential presence without ever exposing a password hash.
-- This is intentionally service-role-only: application code authenticates the
-- current user first, then passes that server-owned user ID to this function.
CREATE OR REPLACE FUNCTION public.current_user_has_password(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (
      SELECT NULLIF(encrypted_password, '') IS NOT NULL
      FROM auth.users
      WHERE id = p_user_id
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.current_user_has_password(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_user_has_password(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.current_user_has_password(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_has_password(uuid) TO service_role;
