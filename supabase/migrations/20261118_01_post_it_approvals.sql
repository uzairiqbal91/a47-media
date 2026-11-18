-- Staff post_it approvals. One preview binds one content version, one workspace, and one Instagram account.
-- Confirming consumes the row once. A second confirm reads the stored result and does not post again.
-- Skipped drafts leave the ready queue. This is not billing. Service role only.
-- Apply on staging. Production SQL is applied by hand, not by this migration runner.

BEGIN;

CREATE TABLE IF NOT EXISTS public.post_it_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  target_kind text NOT NULL CHECK (target_kind IN ('content_output', 'ad_video')),
  target_id uuid NOT NULL,
  content_version text NOT NULL CHECK (char_length(content_version) = 64),
  platform text NOT NULL DEFAULT 'instagram' CHECK (platform = 'instagram'),
  account_id text NOT NULL CHECK (char_length(account_id) BETWEEN 1 AND 200),
  handle text NOT NULL CHECK (char_length(handle) BETWEEN 1 AND 200),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  attempt_status text CHECK (attempt_status IS NULL OR attempt_status IN ('live', 'failed', 'not_confirmed')),
  result_text text CHECK (result_text IS NULL OR char_length(result_text) <= 2000),
  live_url text CHECK (live_url IS NULL OR char_length(live_url) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS post_it_approvals_target_idx
  ON public.post_it_approvals (workspace_id, target_id, created_at DESC);

CREATE INDEX IF NOT EXISTS post_it_approvals_account_idx
  ON public.post_it_approvals (workspace_id, account_id, consumed_at DESC)
  WHERE consumed_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.post_it_skips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  target_kind text NOT NULL CHECK (target_kind IN ('content_output', 'ad_video')),
  target_id uuid NOT NULL,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
  skipped_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, target_kind, target_id)
);

ALTER TABLE public.post_it_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_it_skips ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.post_it_approvals FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.post_it_skips FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.post_it_approvals TO service_role;
GRANT ALL ON public.post_it_skips TO service_role;

COMMENT ON TABLE public.post_it_approvals IS
  'One staff post_it preview. Consumed once on confirm. Service role only.';
COMMENT ON TABLE public.post_it_skips IS
  'A ready post a staff member skipped, with the reason. Service role only.';

-- Cap and gap are decided in the same transaction as the claim.
-- The lock is per workspace and Instagram account, so two confirms for that pair cannot both pass.
CREATE OR REPLACE FUNCTION public.post_it_account_stats(
  p_workspace_id uuid,
  p_account_id text,
  p_day_start timestamptz
) RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'count', count(*) FILTER (WHERE consumed_at >= p_day_start),
    'last_at', max(consumed_at)
  )
  FROM public.post_it_approvals
  WHERE workspace_id = p_workspace_id
    AND account_id = p_account_id
    AND platform = 'instagram'
    AND consumed_at IS NOT NULL
    AND attempt_status IN ('live', 'not_confirmed');
$$;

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

REVOKE ALL ON FUNCTION public.post_it_account_stats(uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_post_it_approval(uuid, uuid, uuid, text, uuid, text, text, timestamptz, timestamptz, integer, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_it_account_stats(uuid, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_post_it_approval(uuid, uuid, uuid, text, uuid, text, text, timestamptz, timestamptz, integer, integer, text) TO service_role;

COMMIT;
