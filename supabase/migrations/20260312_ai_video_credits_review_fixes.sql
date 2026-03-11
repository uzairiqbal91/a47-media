-- =============================================================
-- Code Review Fixes for AI Video Credits (Findings 207, 210, 218)
-- =============================================================

-- Finding 207: Enable RLS on credits and credit_transactions tables
-- Only SELECT for authenticated users (own rows); all writes via service_role functions.

ALTER TABLE public.credits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credit_transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own credits"
  ON public.credits FOR SELECT
  TO authenticated
  USING (publisher_id = auth.uid());

CREATE POLICY "Users can view own credit transactions"
  ON public.credit_transactions FOR SELECT
  TO authenticated
  USING (publisher_id = auth.uid());

-- Finding 210: refund_credits lacks publisher ownership check on idempotency UPDATE
-- Re-create with AND publisher_id = p_publisher_id to prevent cross-user refund abuse.

CREATE OR REPLACE FUNCTION refund_credits(
  p_publisher_id UUID,
  p_amount INTEGER,
  p_description TEXT DEFAULT 'AI Video refund',
  p_related_id UUID DEFAULT NULL,
  p_video_gen_id UUID DEFAULT NULL  -- optional: atomically set credits_refunded
) RETURNS INTEGER AS $$
DECLARE
  v_new_balance INTEGER;
BEGIN
  -- Guard: prevent negative amounts from deducting via refund
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be positive';
  END IF;

  -- Atomic idempotency: check + set credits_refunded in one statement
  -- If p_video_gen_id is provided and already refunded, return -1 sentinel
  IF p_video_gen_id IS NOT NULL THEN
    UPDATE public.ai_video_generations
    SET credits_refunded = true
    WHERE id = p_video_gen_id AND credits_refunded = false AND publisher_id = p_publisher_id;
    IF NOT FOUND THEN RETURN -1; END IF;
  END IF;

  UPDATE public.credits
  SET balance = balance + p_amount, updated_at = now()
  WHERE publisher_id = p_publisher_id
  RETURNING balance INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Credits row not found for publisher';
  END IF;

  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'refund', p_amount, p_description, p_related_id, v_new_balance);

  RETURN v_new_balance;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Re-apply execution grants (CREATE OR REPLACE resets grants)
REVOKE EXECUTE ON FUNCTION public.refund_credits FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.refund_credits FROM anon;
REVOKE EXECUTE ON FUNCTION public.refund_credits FROM authenticated;
GRANT EXECUTE ON FUNCTION public.refund_credits TO service_role;

-- Finding 218: Add credit balance ceiling to prevent runaway balances
ALTER TABLE public.credits ADD CONSTRAINT credits_balance_ceiling CHECK (balance <= 100000);
