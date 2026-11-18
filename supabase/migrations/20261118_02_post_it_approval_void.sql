-- A newer post_it preview voids older unconsumed previews for the same workspace, account, and post.
-- Not billing. Service role only. Safe to run more than once.

BEGIN;

ALTER TABLE public.post_it_approvals
  DROP CONSTRAINT IF EXISTS post_it_approvals_attempt_status_check;

ALTER TABLE public.post_it_approvals
  ADD CONSTRAINT post_it_approvals_attempt_status_check
  CHECK (attempt_status IS NULL OR attempt_status IN ('live', 'failed', 'not_confirmed', 'voided'));

CREATE OR REPLACE FUNCTION public.claim_post_it_approval(
  p_approval_id uuid,
  p_publisher_id uuid,
  p_workspace_id uuid,
  p_target_kind text,
  p_target_id uuid,
  p_content_version text,
  p_account_id text,
  p_now timestamptz,
  p_day_start timestamptz,
  p_cap integer,
  p_gap_ms integer,
  p_not_confirmed text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.post_it_approvals%ROWTYPE;
  v_count integer;
  v_last timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('post_it:' || p_workspace_id::text || ':' || p_account_id, 0));

  SELECT * INTO v_row
  FROM public.post_it_approvals
  WHERE id = p_approval_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'lost');
  END IF;

  IF v_row.attempt_status = 'voided' THEN
    RETURN jsonb_build_object('outcome', 'voided');
  END IF;

  IF v_row.consumed_at IS NOT NULL THEN
    RETURN jsonb_build_object('outcome', 'consumed', 'row', to_jsonb(v_row));
  END IF;

  IF v_row.publisher_id <> p_publisher_id
     OR v_row.workspace_id <> p_workspace_id
     OR v_row.target_kind <> p_target_kind
     OR v_row.target_id <> p_target_id
     OR v_row.content_version <> p_content_version
     OR v_row.account_id <> p_account_id
     OR v_row.platform <> 'instagram'
     OR v_row.expires_at <= p_now THEN
    RETURN jsonb_build_object('outcome', 'lost');
  END IF;

  SELECT (count(*) FILTER (WHERE consumed_at >= p_day_start))::integer, max(consumed_at)
    INTO v_count, v_last
  FROM public.post_it_approvals
  WHERE workspace_id = p_workspace_id
    AND account_id = p_account_id
    AND platform = 'instagram'
    AND consumed_at IS NOT NULL
    AND attempt_status IN ('live', 'not_confirmed');

  IF v_count >= p_cap THEN
    RETURN jsonb_build_object('outcome', 'capped', 'count', v_count, 'cap', p_cap);
  END IF;

  IF v_last IS NOT NULL
     AND (EXTRACT(EPOCH FROM (p_now - v_last)) * 1000) < p_gap_ms THEN
    RETURN jsonb_build_object('outcome', 'gap', 'last_at', v_last);
  END IF;

  UPDATE public.post_it_approvals
  SET consumed_at = p_now,
      attempt_status = 'not_confirmed',
      result_text = p_not_confirmed
  WHERE id = p_approval_id
  RETURNING * INTO v_row;

  RETURN jsonb_build_object('outcome', 'claimed', 'row', to_jsonb(v_row), 'count', v_count);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_post_it_approval(uuid, uuid, uuid, text, uuid, text, text, timestamptz, timestamptz, integer, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_post_it_approval(uuid, uuid, uuid, text, uuid, text, text, timestamptz, timestamptz, integer, integer, text) TO service_role;

-- Insert and void share this transaction, so a crash cannot leave two live previews.
CREATE OR REPLACE FUNCTION public.create_post_it_approval(
  p_publisher_id uuid,
  p_workspace_id uuid,
  p_target_kind text,
  p_target_id uuid,
  p_content_version text,
  p_account_id text,
  p_handle text,
  p_expires_at timestamptz,
  p_replaced text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.post_it_approvals%ROWTYPE;
BEGIN
  -- Same key as claim_post_it_approval, so a create and a confirm cannot pass each other.
  PERFORM pg_advisory_xact_lock(hashtextextended('post_it:' || p_workspace_id::text || ':' || p_account_id, 0));

  -- clock_timestamp(), not now(): now() is the transaction start, so a create that waited
  -- on the lock would look older than the row that held the lock and would leave both live.
  INSERT INTO public.post_it_approvals (
    publisher_id, workspace_id, target_kind, target_id, content_version,
    account_id, handle, expires_at, created_at
  ) VALUES (
    p_publisher_id, p_workspace_id, p_target_kind, p_target_id, p_content_version,
    p_account_id, p_handle, p_expires_at, clock_timestamp()
  )
  RETURNING * INTO v_row;

  UPDATE public.post_it_approvals
  SET attempt_status = 'voided',
      result_text = p_replaced
  WHERE workspace_id = p_workspace_id
    AND account_id = p_account_id
    AND target_kind = p_target_kind
    AND target_id = p_target_id
    AND consumed_at IS NULL
    AND attempt_status IS NULL
    AND id <> v_row.id
    AND (
      created_at < v_row.created_at
      OR (created_at = v_row.created_at AND id < v_row.id)
    );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.create_post_it_approval(uuid, uuid, text, uuid, text, text, text, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_post_it_approval(uuid, uuid, text, uuid, text, text, text, timestamptz, text) TO service_role;

COMMIT;
