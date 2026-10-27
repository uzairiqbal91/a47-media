-- ENG-1584: urgent ops alerts ring a bell for each recipient, which needs that recipient's auth id.
-- The notifier used to page through every account with auth.admin.listUsers (200 at a time). On
-- production the oldest accounts (Ken, andreteow01) sit on the last page, and that page did not come
-- back, so their bells were silently skipped. Look the few recipients up by email instead.
--
-- Service-role only: the caller passes the fixed recipient list from server code; nothing here is
-- reachable by signed-in or anonymous users.
CREATE OR REPLACE FUNCTION public.ops_alert_recipient_ids(p_emails text[])
RETURNS TABLE (id uuid, email text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id, lower(u.email)::text
  FROM auth.users AS u
  WHERE u.deleted_at IS NULL
    AND lower(u.email) = ANY (SELECT lower(requested) FROM unnest(p_emails) AS requested);
$$;

REVOKE ALL ON FUNCTION public.ops_alert_recipient_ids(text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ops_alert_recipient_ids(text[]) FROM anon;
REVOKE ALL ON FUNCTION public.ops_alert_recipient_ids(text[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.ops_alert_recipient_ids(text[]) TO service_role;
