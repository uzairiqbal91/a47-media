-- ENG-2374 — only the server writes video and picture rows, and a generation refund needs a recorded charge.
--
-- STAGING first. BILLING: production needs Andre's explicit written OK.
--
-- Why: `anon` and `authenticated` held INSERT and UPDATE on every column of `ai_video_generations` and
-- `ai_image_generations`, and RLS let the owner use them. A signed-in person could write the status, cost,
-- refund mark, provider, task id and file paths of their own rows. The queue then rendered them, and a
-- cancel or a failure gave their `credit_cost` back.
--
-- 1. Grants and policies. Every app write of these tables runs with the service role (git grep, plus 5 days
--    of production API logs: the only signed-in write was the picture delete below). So the user roles lose
--    INSERT and UPDATE, and the policies that allowed them go too, so a later blanket GRANT reopens nothing.
--    Kept: SELECT, DELETE (as today), and on pictures UPDATE of `deleted_at` and `reference_image_url`, the
--    two columns `DELETE /api/v1/ai-images/[id]` writes with the person's session.
--    Foreign-key actions (ON DELETE SET NULL / CASCADE) run as the table owner: unchanged.
--    The two BEFORE triggers that block billing and brand columns stay as they are.
--
-- 2. Refund guard. `refund_credits` (with a video id) and `refund_image_credits` first flip the row's
--    `credits_refunded`. This trigger refuses that flip, and with it the whole refund, when the ledger has no
--    charge for the row: no `usage_charges` ref (`mr:<media request>` or `dd:<row id>`), and no deduction
--    still held in `credit_transactions` that covers the row's cost (a charge by an account with unlimited
--    usage). `usage_give_back` already caps a refund at what its ref recorded; without a ref it returned the
--    row's own `credit_cost`. The caller gets an error and raises the `refund_failure` staff alert, so a
--    person decides. A charge made before the 7 Oct switch is in old credits and may not cover its cost in
--    cents: production has no such row left open. A trigger, not a new body of the refund functions, so a
--    later migration that redefines one of them cannot drop the guard (ENG-1452). Refunds that pass no row
--    id (Video Enhance, ad checks, prompt chat, chat reels) never reach it. Service-role only tables (voice,
--    music, sound, upscale, reframe, removal) need nothing.
--
-- Deploy order: any. Old code with this database, and new code without it, both work.
-- No data change, no table rewrite, idempotent. The locks are brief; `lock_timeout` gives up and rolls back
-- instead of queueing behind a long read.
-- Rollback: supabase/prepared/ROLLBACK_20261125_01_media_rows_server_written.sql

BEGIN;

SET LOCAL lock_timeout = '3s';

-- A table-level REVOKE also removes any column-level grant of the same kind.
-- TRIGGER and REFERENCES go too: no user role needs either on these tables.
REVOKE INSERT, UPDATE, TRIGGER, REFERENCES ON TABLE public.ai_video_generations FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, TRIGGER, REFERENCES ON TABLE public.ai_image_generations FROM PUBLIC, anon, authenticated;

GRANT UPDATE (deleted_at, reference_image_url) ON TABLE public.ai_image_generations TO authenticated;

DROP POLICY IF EXISTS "Users can insert own ai videos" ON public.ai_video_generations;
DROP POLICY IF EXISTS "Users can update own ai videos" ON public.ai_video_generations;
DROP POLICY IF EXISTS "Users can insert own ai images" ON public.ai_image_generations;
-- "Users can update own ai images" stays: it scopes the two granted columns to the owner.

CREATE OR REPLACE FUNCTION public.media_refund_needs_recorded_charge()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE
  v_held integer;
BEGIN
  -- A recorded usage charge: usage_give_back returns at most what is left of it.
  IF EXISTS (
    SELECT 1 FROM public.usage_charges AS u
     WHERE u.publisher_id = NEW.publisher_id
       AND u.ref IN ('mr:' || NEW.media_request_id::text, 'dd:' || NEW.id::text)
  ) THEN
    RETURN NEW;
  END IF;
  -- On the ledger only: usage_give_back has no record to cap by and would return the row's own cost, so
  -- the ledger must still hold that much. A picture row stores no cost; its amount is the server's price.
  SELECT sum(-t.amount) INTO v_held
    FROM public.credit_transactions AS t
   WHERE t.publisher_id = NEW.publisher_id AND t.type IN ('deduction', 'refund')
     AND (t.media_request_id = NEW.media_request_id OR t.dedupe_id = NEW.id);
  IF v_held > 0 AND v_held >= COALESCE((to_jsonb(NEW) ->> 'credit_cost')::integer, 0) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'No recorded charge for % %', TG_TABLE_NAME, NEW.id;
END;
$$;

REVOKE ALL ON FUNCTION public.media_refund_needs_recorded_charge() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.media_refund_needs_recorded_charge() TO service_role;

CREATE OR REPLACE TRIGGER ai_video_generations_refund_needs_charge_trg
  BEFORE UPDATE OF credits_refunded ON public.ai_video_generations
  FOR EACH ROW
  WHEN (NEW.credits_refunded AND NOT OLD.credits_refunded)
  EXECUTE FUNCTION public.media_refund_needs_recorded_charge();

CREATE OR REPLACE TRIGGER ai_image_generations_refund_needs_charge_trg
  BEFORE UPDATE OF credits_refunded ON public.ai_image_generations
  FOR EACH ROW
  WHEN (NEW.credits_refunded AND NOT OLD.credits_refunded)
  EXECUTE FUNCTION public.media_refund_needs_recorded_charge();

COMMIT;
