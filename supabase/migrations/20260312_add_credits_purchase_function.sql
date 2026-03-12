-- =============================================================
-- Credit Purchase Function (Stripe Checkout fulfillment)
-- add_credits: Atomically adds credits + logs purchase transaction.
-- Idempotent via unique partial index on stripe_payment_id.
-- Called from /api/webhook/stripe after checkout.session.completed.
-- =============================================================

-- 1. Unique partial index for idempotency on stripe_payment_id
CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_transactions_stripe_payment_id
  ON public.credit_transactions (stripe_payment_id)
  WHERE stripe_payment_id IS NOT NULL;

-- 2. Atomic credit purchase function
CREATE OR REPLACE FUNCTION add_credits(
  p_publisher_id UUID,
  p_amount INTEGER,
  p_description TEXT,
  p_stripe_payment_id TEXT
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new_balance INTEGER;
  v_existing_id UUID;
BEGIN
  -- Guard: prevent zero or negative amounts
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be positive';
  END IF;

  -- Fast-path idempotency check: return -1 if already processed
  SELECT id INTO v_existing_id
    FROM credit_transactions
    WHERE stripe_payment_id = p_stripe_payment_id;
  IF FOUND THEN
    RETURN -1;
  END IF;

  -- Update balance (ceiling constraint CHECK (balance <= 100000) on table)
  UPDATE credits
    SET balance = balance + p_amount,
        updated_at = now()
    WHERE publisher_id = p_publisher_id
    RETURNING balance INTO v_new_balance;

  -- Handle missing credits row (upsert for edge case)
  IF NOT FOUND THEN
    INSERT INTO credits (publisher_id, balance)
      VALUES (p_publisher_id, p_amount)
      RETURNING balance INTO v_new_balance;
  END IF;

  -- Log transaction (unique index is safety net for concurrent webhooks)
  BEGIN
    INSERT INTO credit_transactions (
      publisher_id, type, amount, description,
      stripe_payment_id, balance_after
    ) VALUES (
      p_publisher_id, 'purchase', p_amount, p_description,
      p_stripe_payment_id, v_new_balance
    );
  EXCEPTION WHEN unique_violation THEN
    -- Concurrent webhook beat us — the whole transaction rolls back
    RETURN -1;
  END;

  RETURN v_new_balance;
END;
$$;

-- 3. Restrict to service_role only
REVOKE ALL ON FUNCTION add_credits(UUID, INTEGER, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION add_credits(UUID, INTEGER, TEXT, TEXT) FROM anon;
REVOKE ALL ON FUNCTION add_credits(UUID, INTEGER, TEXT, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION add_credits(UUID, INTEGER, TEXT, TEXT) TO service_role;
