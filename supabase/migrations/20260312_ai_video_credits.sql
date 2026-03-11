-- =============================================================
-- AI Video Credits System
-- deduct_credits: Variable-amount version of deduct_credit (which always deducts 1).
-- refund_credits: Variable-amount version of refund_credit (which always refunds 1).
-- The singular functions (deduct_credit / refund_credit) remain in use
-- by content/refine routes. Do not remove or modify them.
-- =============================================================

-- 1. Variable-amount deduction function
CREATE OR REPLACE FUNCTION deduct_credits(
  p_publisher_id UUID,
  p_amount INTEGER,
  p_description TEXT DEFAULT 'AI Video generation',
  p_related_id UUID DEFAULT NULL
) RETURNS INTEGER AS $$
DECLARE
  v_new_balance INTEGER;
BEGIN
  -- Guard: prevent negative amounts from minting credits
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be positive';
  END IF;

  UPDATE public.credits
  SET balance = balance - p_amount, updated_at = now()
  WHERE publisher_id = p_publisher_id AND balance >= p_amount
  RETURNING balance INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Insufficient credits';
  END IF;

  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'deduction', -p_amount, p_description, p_related_id, v_new_balance);

  RETURN v_new_balance;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 2. Variable-amount refund function (with atomic idempotency guard)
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
    WHERE id = p_video_gen_id AND credits_refunded = false;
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

-- 3. Restrict execution to service_role only (called from API routes via createServiceClient)
REVOKE EXECUTE ON FUNCTION public.deduct_credits FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.deduct_credits FROM anon;
REVOKE EXECUTE ON FUNCTION public.deduct_credits FROM authenticated;
GRANT EXECUTE ON FUNCTION public.deduct_credits TO service_role;

REVOKE EXECUTE ON FUNCTION public.refund_credits FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.refund_credits FROM anon;
REVOKE EXECUTE ON FUNCTION public.refund_credits FROM authenticated;
GRANT EXECUTE ON FUNCTION public.refund_credits TO service_role;

-- 4. Schema changes (metadata-only on PG 15+, no table rewrite)
ALTER TABLE ai_video_generations
ADD COLUMN credit_cost INTEGER NOT NULL DEFAULT 0;

ALTER TABLE ai_video_generations
ADD COLUMN credits_refunded BOOLEAN NOT NULL DEFAULT false;

-- 5. Composite index for transaction history pagination performance
CREATE INDEX IF NOT EXISTS idx_credit_transactions_history
  ON public.credit_transactions(publisher_id, created_at DESC);
