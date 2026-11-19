-- Age of a text-host preview, measured only on the database clock.
-- created_at is written with clock_timestamp(). Comparing it to the app clock drifts.
-- Not billing. Service role only. Safe to run more than once.

BEGIN;

CREATE OR REPLACE FUNCTION public.post_it_text_preview_age_ms(p_approval_id uuid)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT floor(extract(epoch FROM (clock_timestamp() - created_at)) * 1000)::bigint
  FROM public.post_it_approvals
  WHERE id = p_approval_id;
$$;

REVOKE ALL ON FUNCTION public.post_it_text_preview_age_ms(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_it_text_preview_age_ms(uuid) TO service_role;

COMMIT;
