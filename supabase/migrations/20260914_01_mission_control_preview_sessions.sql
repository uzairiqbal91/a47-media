BEGIN;

ALTER TABLE public.client_workspaces
  ADD COLUMN workspace_kind text NOT NULL DEFAULT 'standard'
  CHECK (workspace_kind IN ('standard', 'mission_control_preview'));

CREATE UNIQUE INDEX client_workspaces_one_preview_per_owner
  ON public.client_workspaces (created_by)
  WHERE workspace_kind = 'mission_control_preview' AND archived_at IS NULL;

-- Preserve the full 20260824 guard; preview anchors are another server-owned field.
CREATE OR REPLACE FUNCTION public.client_workspaces_block_client_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.onboarding_status  IS DISTINCT FROM 'onboarding'
        OR NEW.onboarded_at     IS NOT NULL
        OR NEW.onboarded_by     IS NOT NULL
        OR NEW.content_language IS NOT NULL
        OR NEW.is_personal      IS DISTINCT FROM false
        OR NEW.content_languages IS NOT NULL
        OR NEW.website_url      IS NOT NULL
        OR NEW.workspace_kind   IS DISTINCT FROM 'standard'
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    ELSE
      IF NEW.onboarding_status   IS DISTINCT FROM OLD.onboarding_status
        OR NEW.onboarded_at      IS DISTINCT FROM OLD.onboarded_at
        OR NEW.onboarded_by      IS DISTINCT FROM OLD.onboarded_by
        OR NEW.content_language  IS DISTINCT FROM OLD.content_language
        OR NEW.is_personal       IS DISTINCT FROM OLD.is_personal
        OR NEW.content_languages IS DISTINCT FROM OLD.content_languages
        OR NEW.website_url       IS DISTINCT FROM OLD.website_url
        OR NEW.workspace_kind    IS DISTINCT FROM OLD.workspace_kind
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.client_workspaces_block_client_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.client_workspaces_block_client_writes() TO service_role;

ALTER POLICY owner_all ON public.client_workspaces
  USING (
    created_by = (SELECT auth.uid())
    AND public.is_staff((SELECT auth.uid()))
    AND archived_at IS NULL
    AND workspace_kind = 'standard'
  )
  WITH CHECK (
    created_by = (SELECT auth.uid())
    AND public.is_staff((SELECT auth.uid()))
    AND workspace_kind = 'standard'
  );

CREATE TABLE public.mission_control_preview_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  seed_version text NOT NULL,
  state jsonb NOT NULL CHECK (jsonb_typeof(state) = 'object'),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX mission_control_preview_sessions_actor_expiry
  ON public.mission_control_preview_sessions (actor_user_id, expires_at);

CREATE TABLE public.mission_control_preview_mutations (
  session_id uuid NOT NULL REFERENCES public.mission_control_preview_sessions(id) ON DELETE CASCADE,
  mutation_key text NOT NULL,
  patch jsonb NOT NULL,
  committed_revision integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, mutation_key)
);

ALTER TABLE public.mission_control_preview_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mission_control_preview_mutations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.mission_control_preview_sessions FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON public.mission_control_preview_mutations FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mission_control_preview_sessions TO service_role;
GRANT SELECT ON public.mission_control_preview_mutations TO service_role;

CREATE FUNCTION public.commit_mission_control_preview_state(
  p_session_id uuid,
  p_actor_user_id uuid,
  p_mutation_key text,
  p_expected_revision integer,
  p_next_state jsonb,
  p_patch jsonb
) RETURNS TABLE(revision integer, patch jsonb, created boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_session public.mission_control_preview_sessions%ROWTYPE;
  v_mutation public.mission_control_preview_mutations%ROWTYPE;
  v_revision integer;
BEGIN
  SELECT s.* INTO v_session
    FROM public.mission_control_preview_sessions s
    WHERE s.id = p_session_id
    FOR UPDATE;

  -- Check the wall clock after acquiring the lock: a waiting request may have expired.
  IF NOT FOUND
    OR v_session.actor_user_id IS DISTINCT FROM p_actor_user_id
    OR v_session.expires_at <= clock_timestamp()
  THEN
    RAISE EXCEPTION 'preview session is unavailable' USING ERRCODE = '42501';
  END IF;

  IF p_mutation_key IS NULL OR char_length(p_mutation_key) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'mutation key must contain 1 to 200 characters' USING ERRCODE = '22023';
  END IF;
  IF p_next_state IS NULL OR jsonb_typeof(p_next_state) IS DISTINCT FROM 'object'
    OR octet_length(convert_to(p_next_state::text, 'UTF8')) > 262144
  THEN
    RAISE EXCEPTION 'preview state must be an object of at most 262144 UTF-8 bytes' USING ERRCODE = '22023';
  END IF;
  IF p_patch IS NULL OR octet_length(convert_to(p_patch::text, 'UTF8')) > 32768 THEN
    RAISE EXCEPTION 'preview patch must be at most 32768 UTF-8 bytes' USING ERRCODE = '22023';
  END IF;

  SELECT m.* INTO v_mutation
    FROM public.mission_control_preview_mutations m
    WHERE m.session_id = p_session_id AND m.mutation_key = p_mutation_key;
  IF FOUND THEN
    RETURN QUERY SELECT v_mutation.committed_revision, v_mutation.patch, false;
    RETURN;
  END IF;

  IF v_session.revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'preview revision conflict' USING ERRCODE = '40001';
  END IF;

  UPDATE public.mission_control_preview_sessions s
    SET state = p_next_state, revision = s.revision + 1, updated_at = clock_timestamp()
    WHERE s.id = p_session_id AND s.revision = p_expected_revision
    RETURNING s.revision INTO v_revision;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'preview revision conflict' USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.mission_control_preview_mutations (session_id, mutation_key, patch, committed_revision)
    VALUES (p_session_id, p_mutation_key, p_patch, v_revision);

  RETURN QUERY SELECT v_revision, p_patch, true;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.commit_mission_control_preview_state(uuid, uuid, text, integer, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_mission_control_preview_state(uuid, uuid, text, integer, jsonb, jsonb)
  TO service_role;

COMMIT;
