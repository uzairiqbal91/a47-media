-- ENG-260. Manual apply only.
-- Successful usage reconciliation must not consume ai_video_generations.credits_refunded,
-- which remains reserved for terminal full refunds.

CREATE OR REPLACE FUNCTION public.adjust_ai_video_credits(
  p_publisher_id uuid,
  p_video_gen_id uuid,
  p_amount integer,
  p_description text DEFAULT 'AI Video usage adjustment'
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_new_balance integer;
BEGIN
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be positive';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_video_gen_id::text, 0));

  IF EXISTS (
    SELECT 1 FROM public.credit_transactions
    WHERE dedupe_id = p_video_gen_id
      AND type = 'refund'
  ) THEN
    RETURN -1;
  END IF;

  UPDATE public.ai_video_generations
  SET credit_cost = credit_cost - p_amount
  WHERE id = p_video_gen_id
    AND publisher_id = p_publisher_id
    AND credit_cost >= p_amount;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Generation credit cost cannot be adjusted';
  END IF;

  UPDATE public.credits
  SET balance = balance + p_amount, updated_at = now()
  WHERE publisher_id = p_publisher_id
  RETURNING balance INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Credits row not found for publisher';
  END IF;

  INSERT INTO public.credit_transactions
    (publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES
    (p_publisher_id, 'refund', p_amount, p_description, NULL, p_video_gen_id, v_new_balance);

  RETURN v_new_balance;
END;
$$;

REVOKE ALL ON FUNCTION public.adjust_ai_video_credits(uuid, uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_ai_video_credits(uuid, uuid, integer, text) TO service_role;
