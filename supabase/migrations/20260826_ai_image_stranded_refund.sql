-- Give AI Images the same stranded-row backstop AI Voice already has.
--
-- WHY THIS EXISTS. `/api/ai-images` charges upfront and refunds from a per-row `catch` inside the
-- same handler, so anything that stops the handler — the 300s ceiling, a deploy mid-request, an OOM
-- — takes the refund with it and leaves the row `pending`/`processing` forever with the credits
-- gone. Those rows also keep consuming the route's per-user in-flight allowance, so the same user is
-- degraded on every later request. Two rows sat that way in production from 2026-06-16 to
-- 2026-08-25 (70 days) before anyone looked. `reap-stranded-tasks` already sweeps agent_tasks, runs,
-- content_outputs, ai_voice_generations and cloned_voices; ai_image_generations was the one CHARGED
-- table it did not cover.
--
-- WHY A COLUMN AND A DEDICATED RPC. The cron re-runs. The existing generic `refund_credits` only
-- becomes idempotent when `p_video_gen_id` is passed, and its guard hardcodes `ai_video_generations`
-- — so on the image path it is a bare add-and-log and a second sweep would refund the same row
-- again. `refund_image_credits` mirrors `refund_voice_credits`: the flag flip IS the idempotency,
-- and the -1 sentinel means "already refunded", not "failed".
--
-- The route itself is deliberately NOT switched to this RPC. It refunds the batch in one call after
-- marking every failed row, so it has no per-row call to hang a per-row flag on, and it is already
-- correct: a row it refunded is `failed` first, which is a status this sweep does not select. The
-- flag therefore guards sweep-vs-sweep, which is the only race that exists here.
--
-- MANUAL RUN (Supabase SQL Editor). Pre-flight:
--   SELECT count(*) FROM information_schema.columns
--   WHERE table_schema='public' AND table_name='ai_image_generations' AND column_name='credits_refunded';
--   SELECT count(*) FROM ai_image_generations WHERE status IN ('pending','processing');

BEGIN;

-- Additive and backfill-free: every existing row is correctly `false`. Rows already refunded by
-- hand are `failed`/`completed`, which this sweep never selects, so a false flag on them is inert.
ALTER TABLE ai_image_generations
  ADD COLUMN IF NOT EXISTS credits_refunded BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN ai_image_generations.credits_refunded IS
  'Set by refund_image_credits() only. The idempotency token for the reap-stranded-tasks sweep — a second sweep over the same row returns the -1 sentinel instead of refunding twice.';

-- Partial index: the sweep reads exactly this predicate every minute, and the terminal rows it must
-- skip are ~99.9% of the table.
CREATE INDEX IF NOT EXISTS idx_ai_image_generations_stranded
  ON ai_image_generations (created_at)
  WHERE status IN ('pending', 'processing');

CREATE OR REPLACE FUNCTION public.refund_image_credits(
  p_publisher_id uuid,
  p_amount integer,
  p_description text DEFAULT 'AI Image refund'::text,
  p_image_gen_id uuid DEFAULT NULL::uuid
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

  -- Atomic idempotency, scoped to the publisher so a wrong id cannot flip another user's row.
  IF p_image_gen_id IS NOT NULL THEN
    UPDATE public.ai_image_generations
    SET credits_refunded = true
    WHERE id = p_image_gen_id AND credits_refunded = false AND publisher_id = p_publisher_id;
    IF NOT FOUND THEN RETURN -1; END IF;
  END IF;

  UPDATE public.credits
  SET balance = balance + p_amount, updated_at = now()
  WHERE publisher_id = p_publisher_id
  RETURNING balance INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Credits row not found for publisher';
  END IF;

  -- related_run_id intentionally NULL: it is an FK to runs, and image generations are not runs.
  -- The generation id rides in the description instead.
  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'refund', p_amount, p_description, NULL, v_new_balance);

  RETURN v_new_balance;
END;
$function$;

-- Match refund_voice_credits exactly: EXECUTE for service_role only. A SECURITY DEFINER function
-- left executable by `authenticated` lets any signed-in user credit their own balance.
REVOKE ALL ON FUNCTION public.refund_image_credits(uuid, integer, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_image_credits(uuid, integer, text, uuid) TO service_role;

COMMIT;
