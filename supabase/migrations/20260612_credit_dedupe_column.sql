-- Fix for the charge-idempotency design found during Story Studio E2E:
-- credit_transactions.related_run_id has FK → runs(id), so it cannot carry
-- arbitrary dedupe ids (e.g. ai_video_generations ids). This adds a dedicated
-- nullable dedupe column and repoints deduct_credits' idempotency at it.
-- Code currently works WITHOUT this migration (CAS + advisory lock already
-- guarantee charge-once); running it re-enables the belt-and-braces guard.
--
-- This is now the SOLE canonical definition of the 5-arg deduct_credits (the
-- conflicting body in 20260612_story_source_and_credit_dedupe.sql was removed
-- during review). It is order-independent: it drops BOTH the original 4-arg
-- function and any 5-arg variant before recreating, so it lands the correct
-- body no matter which 20260612 migration runs first and never leaves an
-- ambiguous 4-arg/5-arg overload for PostgREST rpc calls.

ALTER TABLE credit_transactions ADD COLUMN IF NOT EXISTS dedupe_id UUID;
CREATE INDEX IF NOT EXISTS idx_credit_transactions_dedupe
  ON credit_transactions (dedupe_id) WHERE dedupe_id IS NOT NULL;

DROP FUNCTION IF EXISTS public.deduct_credits(uuid, integer, text, uuid);
DROP FUNCTION IF EXISTS public.deduct_credits(uuid, integer, text, uuid, uuid);

CREATE FUNCTION public.deduct_credits(
  p_publisher_id uuid,
  p_amount integer,
  p_description text DEFAULT 'AI Video generation'::text,
  p_related_id uuid DEFAULT NULL::uuid,
  p_dedupe_id uuid DEFAULT NULL::uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_new_balance INTEGER;
BEGIN
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be positive';
  END IF;

  -- Idempotency on the dedicated column (NOT related_run_id, which is FK'd to runs)
  IF p_dedupe_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.credit_transactions
    WHERE dedupe_id = p_dedupe_id AND type = 'deduction'
  ) THEN
    RETURN -1;
  END IF;

  UPDATE public.credits
  SET balance = balance - p_amount, updated_at = now()
  WHERE publisher_id = p_publisher_id AND balance >= p_amount
  RETURNING balance INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Insufficient credits';
  END IF;

  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES (p_publisher_id, 'deduction', -p_amount, p_description, p_related_id, p_dedupe_id, v_new_balance);

  RETURN v_new_balance;
END;
$function$;

REVOKE ALL ON FUNCTION public.deduct_credits(uuid, integer, text, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.deduct_credits(uuid, integer, text, uuid, uuid) FROM anon;
REVOKE ALL ON FUNCTION public.deduct_credits(uuid, integer, text, uuid, uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.deduct_credits(uuid, integer, text, uuid, uuid) TO service_role;
