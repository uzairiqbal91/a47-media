-- ENG-1781 #1. PRODUCTION BILLING MIGRATION: Andre's explicit written approval
-- is required before applying this, even if staging has passed.
--
-- free_plan_block_reason (and so is_free_plan_eligible) found "an earlier account on the same
-- inbox" by normalising the email of EVERY row in auth.users: a full scan on every
-- ensure_usage_allowance (each balance read and each charge), while holding credits FOR UPDATE.
-- Measured locally: 8 ms at 858 accounts, 834 ms at 100k, 1.9 s at 250k.
--
-- auth.users belongs to supabase_auth_admin, so we cannot index an expression on it. Instead:
-- 1. public.free_plan_inboxes keeps (user_id, normalised inbox, created_at) for every account
--    whose normalize_email_inbox(email) is not NULL, indexed on the inbox. Accounts with a NULL
--    inbox (NULL email) are left out: NULL never equals anything, so they never matched before.
--    Empty or '@'-less emails DO have an inbox ('' or the lowercased text) and are kept, exactly
--    as the old comparison matched them.
-- 2. A trigger on auth.users (insert, change of email or created_at) keeps it current in the same
--    transaction; deleting an account deletes its row (ON DELETE CASCADE). The signup mailbox
--    guard (20261019135319) already uses a trigger on auth.users the same way.
-- 3. The backfill runs with auth.users locked against writes, so no signup or email change can
--    slip in between the copy and the trigger.
-- 4. free_plan_block_reason reads the table instead of scanning auth.users. Same rule, same
--    order: an account o is "earlier" when (o.created_at, o.id) < (u.created_at, u.id), so a
--    NULL created_at never counts as earlier and is never blocked, as before. The account's own
--    inbox still comes from auth.users. is_free_plan_eligible calls it and is unchanged.
--
-- If normalize_email_inbox is ever redefined, rebuild this table in the same migration
-- (TRUNCATE and re-run the backfill below), or the stored inboxes go stale.
--
-- Nobody but the functions below reads the table: RLS on, no policies, no grants.
-- Undo: re-run free_plan_block_reason from 20261027_03_usage_summary_free_usage_block.sql, then
-- DROP TRIGGER free_plan_inbox_sync ON auth.users; DROP FUNCTION public.free_plan_inbox_sync();
-- DROP TABLE public.free_plan_inboxes.
BEGIN;

CREATE TABLE public.free_plan_inboxes (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  inbox text NOT NULL,
  -- A copy of auth.users.created_at. Nullable because GoTrue's column is.
  created_at timestamptz
);
CREATE INDEX free_plan_inboxes_inbox_idx ON public.free_plan_inboxes (inbox, created_at, user_id);

ALTER TABLE public.free_plan_inboxes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.free_plan_inboxes FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.free_plan_inbox_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_inbox text := public.normalize_email_inbox(NEW.email);
BEGIN
  IF v_inbox IS NULL THEN
    DELETE FROM public.free_plan_inboxes WHERE user_id = NEW.id;
  ELSE
    INSERT INTO public.free_plan_inboxes (user_id, inbox, created_at)
      VALUES (NEW.id, v_inbox, NEW.created_at)
      ON CONFLICT (user_id) DO UPDATE SET inbox = EXCLUDED.inbox, created_at = EXCLUDED.created_at;
  END IF;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.free_plan_inbox_sync() FROM PUBLIC, anon, authenticated, service_role;

-- Same lock as 20261019135319: reads go on, signups and email changes wait for this commit.
LOCK TABLE auth.users IN SHARE ROW EXCLUSIVE MODE;

INSERT INTO public.free_plan_inboxes (user_id, inbox, created_at)
  SELECT u.id, public.normalize_email_inbox(u.email), u.created_at
    FROM auth.users AS u
   WHERE public.normalize_email_inbox(u.email) IS NOT NULL;

CREATE TRIGGER free_plan_inbox_sync
  AFTER INSERT OR UPDATE OF email, created_at ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.free_plan_inbox_sync();

ANALYZE public.free_plan_inboxes;

CREATE OR REPLACE FUNCTION public.free_plan_block_reason(p_publisher_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT CASE
    -- Grandfather every account created before the farming started.
    WHEN u.created_at < '2026-10-10T00:00:00Z' THEN NULL
    -- COALESCE: with no 'provider' the test is NULL, and NOT NULL would skip this branch.
    WHEN NOT COALESCE(
      COALESCE(u.raw_app_meta_data -> 'providers', '[]'::jsonb) ? 'google'
      OR u.raw_app_meta_data ->> 'provider' = 'google'
      OR EXISTS (
        SELECT 1 FROM public.email_domain_allowlist AS d
         WHERE d.domain = lower(split_part(u.email, '@', 2))
      ),
      false
    ) THEN 'email_domain'
    -- One free allowance per inbox: an earlier account on the same normalised inbox wins.
    -- ENG-1781: an index lookup in free_plan_inboxes, not a scan of auth.users.
    WHEN EXISTS (
      SELECT 1 FROM public.free_plan_inboxes AS o
       WHERE o.inbox = public.normalize_email_inbox(u.email)
         AND o.user_id <> u.id
         AND (o.created_at, o.user_id) < (u.created_at, u.id)
    ) THEN 'inbox_taken'
  END
    FROM auth.users AS u
   WHERE u.id = p_publisher_id;
$function$;

REVOKE ALL ON FUNCTION public.free_plan_block_reason(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.free_plan_block_reason(uuid) TO service_role;

COMMIT;
