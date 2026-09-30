-- ENG-919. Move a pending Higgsfield overflow row back to BytePlus and return the
-- extra credits in the same transaction.
--
-- The row must still be pending, still on Higgsfield, and not yet accepted
-- (no external task id). A row already processing is left alone and is not refunded.
--
-- adjust_ai_video_credits refuses any later refund whose dedupe_id is the video id.
-- Seedance token reconcile uses that function, so this return stores a different
-- dedupe id and leaves that slot free.

BEGIN;

CREATE OR REPLACE FUNCTION public.return_seedance_overflow_to_byteplus(
  p_publisher_id uuid,
  p_video_gen_id uuid,
  p_amount integer
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_new_balance integer;
  v_media_request_id uuid;
  v_dedupe uuid;
BEGIN
  IF p_publisher_id IS NULL
     OR p_video_gen_id IS NULL
     OR p_amount IS NULL
     OR p_amount < 1 THEN
    RAISE EXCEPTION 'invalid overflow return' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_video_gen_id::text, 0));

  v_dedupe := md5('seedance-overflow-return:' || p_video_gen_id::text)::uuid;

  UPDATE public.ai_video_generations
     SET provider = 'byteplus',
         credit_cost = credit_cost - p_amount
   WHERE id = p_video_gen_id
     AND publisher_id = p_publisher_id
     AND status = 'pending'
     AND provider = 'higgsfield'
     AND external_task_id IS NULL
     AND credit_cost >= p_amount
  RETURNING media_request_id INTO v_media_request_id;

  IF NOT FOUND THEN
    RETURN -1;
  END IF;

  UPDATE public.credits
     SET balance = balance + p_amount,
         updated_at = now()
   WHERE publisher_id = p_publisher_id
  RETURNING balance INTO v_new_balance;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Credits row not found for publisher';
  END IF;

  INSERT INTO public.credit_transactions (
    publisher_id, type, amount, description, related_run_id, dedupe_id, media_request_id, balance_after
  ) VALUES (
    p_publisher_id,
    'refund',
    p_amount,
    'AI Video overflow return — BytePlus slot freed — ' || p_amount || ' credits',
    NULL,
    v_dedupe,
    v_media_request_id,
    v_new_balance
  );

  RETURN v_new_balance;
END;
$function$;

REVOKE ALL ON FUNCTION public.return_seedance_overflow_to_byteplus(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.return_seedance_overflow_to_byteplus(uuid, uuid, integer) TO service_role;

COMMIT;
