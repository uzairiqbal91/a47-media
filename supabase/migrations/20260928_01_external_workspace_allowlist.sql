-- External workspace allowlist for ENG-885
-- Allows non-staff external users to access specific workspaces

CREATE TABLE IF NOT EXISTS public.external_workspace_allowlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (email = LOWER(TRIM(email))),
  workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users(id),
  notes text,
  UNIQUE(email, workspace_id)
);

CREATE INDEX idx_external_workspace_allowlist_email ON public.external_workspace_allowlist(email);
CREATE INDEX idx_external_workspace_allowlist_workspace_id ON public.external_workspace_allowlist(workspace_id);

-- RLS: Only staff and service role can read/write allowlist
ALTER TABLE public.external_workspace_allowlist ENABLE ROW LEVEL SECURITY;

CREATE POLICY external_workspace_allowlist_staff_all
  ON public.external_workspace_allowlist
  FOR ALL
  TO authenticated
  USING (is_staff(auth.uid()))
  WITH CHECK (is_staff(auth.uid()));

-- Helper function: check if an email is allowlisted for a workspace
-- Email is normalized (lowercased and trimmed) before comparison
CREATE OR REPLACE FUNCTION public.is_workspace_allowlisted(p_email text, p_workspace_id uuid) 
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM external_workspace_allowlist
    WHERE email = LOWER(TRIM(p_email))
      AND workspace_id = p_workspace_id
  )
$$;

-- Helper function: get allowlisted workspace IDs for an email
CREATE OR REPLACE FUNCTION public.get_allowlisted_workspaces(p_email text)
RETURNS TABLE(workspace_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT workspace_id 
  FROM external_workspace_allowlist
  WHERE email = LOWER(TRIM(p_email))
$$;

-- Service-role only. Both functions are SECURITY DEFINER and take a caller-supplied email,
-- so EXECUTE for anon or authenticated lets any key enumerate allowlisted workspace ids.
-- Supabase default privileges grant EXECUTE to anon and authenticated at CREATE time;
-- REVOKE FROM PUBLIC alone does not remove those grants. The app calls these only
-- through the service-role client (SUPABASE_SERVICE_ROLE_KEY).
ALTER FUNCTION public.is_workspace_allowlisted(text, uuid) OWNER TO postgres;
ALTER FUNCTION public.get_allowlisted_workspaces(text) OWNER TO postgres;
REVOKE EXECUTE ON FUNCTION public.is_workspace_allowlisted(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_allowlisted_workspaces(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_workspace_allowlisted(text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_allowlisted_workspaces(text) TO service_role;

COMMENT ON TABLE public.external_workspace_allowlist IS 'Maps external (non-staff) user emails to workspace IDs they can access. Staff users bypass this allowlist. Email is stored normalized (lowercase, trimmed). Staff/service-only CRUD via SQL for v1 (no admin UI yet).';
COMMENT ON FUNCTION public.is_workspace_allowlisted(text, uuid) IS 'Returns true if the email is allowlisted for the workspace. Case-insensitive email match. EXECUTE is service_role only.';
COMMENT ON FUNCTION public.get_allowlisted_workspaces(text) IS 'Returns all workspace IDs allowlisted for the given email. Email is normalized before lookup. EXECUTE is service_role only.';
