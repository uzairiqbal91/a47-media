-- Story Studio M1 (part 2): source discriminators + idempotent credit deduction
-- Plan: docs/plans/2026-06-12-feat-story-studio-m1-core-wizard-plan.md
--
-- 1) `source` on ai_image_generations + ai_video_generations so Story Studio
--    artifacts don't pollute the AI Images / AI Videos history pages
--    (both history queries filter source IS DISTINCT FROM 'story-studio').
-- 2) deduct_credits gains an optional p_dedupe_id so a replayed per-shot
--    charge is a no-op (mirrors refund_credits' p_video_gen_id guard).

-- ============================================================
-- 1. Source discriminators (additive, nullable — existing rows untouched)
-- ============================================================

ALTER TABLE ai_image_generations ADD COLUMN IF NOT EXISTS source TEXT;
ALTER TABLE ai_video_generations ADD COLUMN IF NOT EXISTS source TEXT;

COMMENT ON COLUMN ai_image_generations.source IS
  'Origin feature (NULL = ai-images page; ''story-studio'' = Story Studio). History queries filter on this.';
COMMENT ON COLUMN ai_video_generations.source IS
  'Origin feature (NULL = ai-videos page; ''story-studio'' = Story Studio). History queries filter on this.';

-- ============================================================
-- 2. Idempotent deduct_credits
--    NOTE: parameter added via DROP + CREATE (not CREATE OR REPLACE with a
--    new default param, which would create an ambiguous overload for
--    4-arg PostgREST rpc calls).
-- ============================================================

DROP FUNCTION IF EXISTS public.deduct_credits(uuid, integer, text, uuid);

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
  -- Guard: prevent negative amounts from minting credits
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be positive';
  END IF;

  -- Idempotency: if this dedupe id was already charged, no-op (-1 sentinel,
  -- same convention as refund_credits' already-refunded path)
  IF p_dedupe_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.credit_transactions
    WHERE related_run_id = p_dedupe_id AND type = 'deduction'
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

  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'deduction', -p_amount, p_description, COALESCE(p_dedupe_id, p_related_id), v_new_balance);

  RETURN v_new_balance;
END;
$function$;

-- Replicate original grants: service_role only
REVOKE ALL ON FUNCTION public.deduct_credits(uuid, integer, text, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.deduct_credits(uuid, integer, text, uuid, uuid) FROM anon;
REVOKE ALL ON FUNCTION public.deduct_credits(uuid, integer, text, uuid, uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.deduct_credits(uuid, integer, text, uuid, uuid) TO service_role;

-- Dedupe lookup support
CREATE INDEX IF NOT EXISTS idx_credit_transactions_related_run
  ON credit_transactions (related_run_id) WHERE related_run_id IS NOT NULL;
