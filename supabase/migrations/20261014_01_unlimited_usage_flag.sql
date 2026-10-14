-- Staff unlimited usage becomes its own switch (Andre, 14 Oct 2026). Part 1 of 2: additive.
--
-- Until now `publishers.is_staff` meant two things: admin access (Mission Control, every client
-- workspace) AND unlimited usage (never blocked or charged). They are split: `is_staff` keeps the
-- admin meaning; `unlimited_usage` is "never blocked or charged".
--
-- This file changes nothing for anyone: every current staff account gets unlimited_usage = true,
-- and no usage function reads the column yet. 20261014_02 switches the usage functions over and
-- turns it off for the staff who lose unlimited — applied at the promotion, after the code that
-- reads this column is live. This one is safe to apply at merge.
--
-- Like is_staff, only service_role may set it (trigger below): a user updating their own
-- publishers row could otherwise give themselves unlimited usage.

BEGIN;

ALTER TABLE public.publishers
  ADD COLUMN IF NOT EXISTS unlimited_usage boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.publishers.unlimited_usage IS
  'Never blocked or charged for usage (usage_take / usage_give_back record nothing). Separate from is_staff, which is admin access. service_role only.';

CREATE OR REPLACE FUNCTION public.prevent_self_update_unlimited_usage()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      -- NOT NULL DEFAULT false: a client that omits it arrives holding false and passes.
      IF NEW.unlimited_usage IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'unlimited_usage is not user-mutable; only service_role may flip this column'
          USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.unlimited_usage IS DISTINCT FROM OLD.unlimited_usage THEN
      RAISE EXCEPTION 'unlimited_usage is not user-mutable; only service_role may flip this column'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_protect_unlimited_usage ON public.publishers;
CREATE TRIGGER trg_protect_unlimited_usage
  BEFORE INSERT OR UPDATE ON public.publishers
  FOR EACH ROW EXECUTE FUNCTION public.prevent_self_update_unlimited_usage();

-- Read inside the SECURITY DEFINER usage functions (20261014_02), so nothing else needs it.
CREATE OR REPLACE FUNCTION public.has_unlimited_usage(uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT unlimited_usage FROM publishers WHERE id = uid), false)
$function$;

REVOKE ALL ON FUNCTION public.has_unlimited_usage(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.has_unlimited_usage(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.prevent_self_update_unlimited_usage() FROM PUBLIC, anon, authenticated;

-- Everyone unlimited today (staff) stays unlimited until 20261014_02.
UPDATE public.publishers
   SET unlimited_usage = true
 WHERE is_staff IS TRUE AND unlimited_usage IS DISTINCT FROM true;

COMMIT;

-- Verify (both databases):
--   SELECT count(*) FILTER (WHERE is_staff) AS staff,
--          count(*) FILTER (WHERE unlimited_usage) AS unlimited,
--          count(*) FILTER (WHERE unlimited_usage AND NOT is_staff) AS unlimited_not_staff  -- expect 0
--     FROM public.publishers;                                                              -- staff = unlimited
--   SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.publishers'::regclass AND tgname = 'trg_protect_unlimited_usage';
--   SELECT has_function_privilege('authenticated', 'public.has_unlimited_usage(uuid)', 'EXECUTE');  -- expect false
