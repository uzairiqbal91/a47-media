-- Consumer voice cloning billing and server-managed lifecycle.
-- Deploy gate: apply this public-schema migration before the application changes.

ALTER TABLE public.cloned_voices
  ADD COLUMN IF NOT EXISTS credits_charged integer NOT NULL DEFAULT 0
    CHECK (credits_charged >= 0),
  ADD COLUMN IF NOT EXISTS credits_refunded boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS error_code text
    CHECK (error_code IS NULL OR error_code IN (
      'validation', 'provider', 'timeout', 'credit_indeterminate'
    ));

ALTER TABLE public.ai_voice_generations
  ADD COLUMN IF NOT EXISTS voice_label text;

-- A delete claim makes the clone immediately non-selectable while provider/storage
-- cleanup runs. A failed clone is the only state eligible for a creation refund.
ALTER TABLE public.cloned_voices
  DROP CONSTRAINT IF EXISTS cloned_voices_status_check;
ALTER TABLE public.cloned_voices
  ADD CONSTRAINT cloned_voices_status_check
  CHECK (status IN ('registering', 'ready', 'failed', 'deleting'));

-- Provider IDs, storage paths, error details, and billing fields are server-owned.
-- Authenticated callers reach them only through application APIs that map safe DTOs.
DROP POLICY IF EXISTS "Users can read their own cloned voices" ON public.cloned_voices;
DROP POLICY IF EXISTS "Users can create their own cloned voices" ON public.cloned_voices;
DROP POLICY IF EXISTS "Users can update their own cloned voices" ON public.cloned_voices;
DROP POLICY IF EXISTS "Users can delete their own cloned voices" ON public.cloned_voices;

REVOKE ALL ON TABLE public.cloned_voices FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.cloned_voices TO service_role;

-- The caller supplies its stored amount for observability, but the ledger mutation uses
-- cloned_voices.credits_charged. A matching deduction with clone-id dedupe is mandatory.
-- Locking the eligible failed row makes the state check and idempotency claim atomic.
CREATE OR REPLACE FUNCTION public.refund_clone_credits(
  p_publisher_id uuid,
  p_amount integer,
  p_description text DEFAULT 'Voice clone refund',
  p_clone_id uuid DEFAULT NULL
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_amount integer;
  v_new_balance integer;
BEGIN
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be positive';
  END IF;
  IF p_clone_id IS NULL THEN
    RAISE EXCEPTION 'Clone id is required';
  END IF;

  SELECT cv.credits_charged
    INTO v_amount
    FROM public.cloned_voices AS cv
   WHERE cv.id = p_clone_id
     AND cv.publisher_id = p_publisher_id
     AND cv.status = 'failed'
     AND cv.credits_refunded = false
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN -1;
  END IF;

  IF v_amount <= 0 OR NOT EXISTS (
    SELECT 1
      FROM public.credit_transactions AS ct
     WHERE ct.publisher_id = p_publisher_id
       AND ct.type = 'deduction'
       AND ct.dedupe_id = p_clone_id
       AND ct.amount = -v_amount
  ) THEN
    RAISE EXCEPTION 'Matching clone debit not found';
  END IF;

  UPDATE public.cloned_voices
     SET credits_refunded = true,
         updated_at = now()
   WHERE id = p_clone_id
     AND publisher_id = p_publisher_id
     AND status = 'failed'
     AND credits_refunded = false;

  IF NOT FOUND THEN
    RETURN -1;
  END IF;

  UPDATE public.credits
     SET balance = balance + v_amount,
         updated_at = now()
   WHERE publisher_id = p_publisher_id
   RETURNING balance INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Credits row not found for publisher';
  END IF;

  INSERT INTO public.credit_transactions
    (publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES
    (p_publisher_id, 'refund', v_amount, p_description, NULL, p_clone_id, v_new_balance);

  RETURN v_new_balance;
END;
$$;

REVOKE ALL ON FUNCTION public.refund_clone_credits(uuid, integer, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_clone_credits(uuid, integer, text, uuid)
  TO service_role;
