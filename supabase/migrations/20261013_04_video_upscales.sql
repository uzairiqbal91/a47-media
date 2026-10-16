-- ENG-1250 — Topaz video upscale: the job table, its own refund guard, and the library row.
--
-- MANUAL RUN ONLY — apply in the STAGING Supabase SQL Editor. Do not apply_migration.
-- Do not run against production: it is a billing change and needs Andre's written OK first.
--
-- 1. public.video_upscales — one row per upscale. It is charged with deduct_credits using
--    p_dedupe_id = the row id, so its usage ref is 'dd:<id>'. It is NOT an ai_video_generations
--    row while in flight: the queue drainer, the 30-minute stale reaper and the concurrency caps
--    all read that table, and none of them may fail, refund or resubmit a Topaz job.
-- 2. public.refund_video_upscale_credits(id, description) — the upscale's own refund. Its guard is
--    video_upscales.credits_refunded; the amount is the row's, never the caller's; and it returns
--    nothing unless the row's deduction exists (usage_give_back credits extra usage when it finds
--    no charge record, so a refund of a never-made charge would hand out free usage).
-- 3. ai_video_generations accepts provider 'topaz' and model 'topaz-proteus', so a finished
--    upscale lands in the AI Videos library as an ordinary completed row (credit_cost 0: it was
--    paid for on its video_upscales row).
--
-- ═══ RUN THIS FIRST — the model list below REPLACES the live list, it does not append ═══
--
--   SELECT conname, pg_get_constraintdef(oid) AS current_def
--   FROM pg_constraint
--   WHERE conrelid = 'public.ai_video_generations'::regclass
--     AND conname IN ('ai_video_generations_model_check', 'ai_video_generations_provider_check');
--
-- Diff both against the lists below. Any value in the database and absent here must be ADDED
-- before running. The lists are the repo's latest (20261007_02 for models, 20260930_01 for
-- providers) plus 'topaz-proteus' / 'topaz'. Repo state can lag the database.

BEGIN;

CREATE TABLE public.video_upscales (
  id uuid PRIMARY KEY,
  publisher_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_generation_id uuid REFERENCES public.ai_video_generations(id) ON DELETE SET NULL,
  source_storage_path text NOT NULL,
  target text NOT NULL CHECK (target IN ('1080p', '4k')),
  source_width integer NOT NULL CHECK (source_width > 0),
  source_height integer NOT NULL CHECK (source_height > 0),
  source_frame_rate numeric NOT NULL CHECK (source_frame_rate > 0),
  source_duration_sec numeric NOT NULL CHECK (source_duration_sec > 0 AND source_duration_sec <= 60),
  output_width integer NOT NULL CHECK (output_width > 0),
  output_height integer NOT NULL CHECK (output_height > 0),
  topaz_request_id text NOT NULL UNIQUE,
  topaz_credits integer NOT NULL CHECK (topaz_credits > 0),
  credit_cost integer NOT NULL CHECK (credit_cost > 0),
  credits_refunded boolean NOT NULL DEFAULT false,
  -- charging → submitting → processing → finishing → completed, or failed.
  -- checking: the outcome at Topaz is unknown; only a status read moves it on, never a timer.
  status text NOT NULL CHECK (status IN ('charging', 'submitting', 'processing', 'checking', 'finishing', 'completed', 'failed')),
  topaz_status text,
  topaz_progress numeric,
  error_message text,
  result_generation_id uuid REFERENCES public.ai_video_generations(id) ON DELETE SET NULL,
  processing_started_at timestamptz,
  finishing_started_at timestamptz,
  last_checked_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX video_upscales_active
  ON public.video_upscales(status, updated_at)
  WHERE status IN ('charging', 'submitting', 'processing', 'checking', 'finishing');
CREATE INDEX video_upscales_owner
  ON public.video_upscales(publisher_id, created_at DESC);

ALTER TABLE public.video_upscales ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.video_upscales FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.video_upscales TO authenticated;
GRANT ALL ON public.video_upscales TO service_role;

CREATE POLICY video_upscales_owner_select
  ON public.video_upscales FOR SELECT TO authenticated
  USING (publisher_id = auth.uid());

CREATE OR REPLACE FUNCTION public.refund_video_upscale_credits(
  p_upscale_id uuid,
  p_description text DEFAULT 'Video upscale refund'
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_publisher uuid; v_amount integer; v_total integer;
BEGIN
  UPDATE public.video_upscales
     SET credits_refunded = true, updated_at = now()
   WHERE id = p_upscale_id AND credits_refunded = false
   RETURNING publisher_id, credit_cost INTO v_publisher, v_amount;
  IF NOT FOUND THEN RETURN -1; END IF;

  PERFORM 1 FROM public.credits WHERE publisher_id = v_publisher FOR UPDATE;
  -- Nothing was charged (the deduction never landed): nothing to give back.
  IF NOT EXISTS (
    SELECT 1 FROM public.credit_transactions
     WHERE publisher_id = v_publisher AND type = 'deduction' AND dedupe_id = p_upscale_id
  ) THEN RETURN -3; END IF;

  v_total := public.usage_give_back(v_publisher, v_amount, 'dd:' || p_upscale_id::text);
  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, balance_after)
  VALUES (v_publisher, 'refund', v_amount, p_description, v_total);
  RETURN v_total;
END;
$function$;

REVOKE ALL ON FUNCTION public.refund_video_upscale_credits(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_video_upscale_credits(uuid, text) TO service_role;

ALTER TABLE public.ai_video_generations
  DROP CONSTRAINT IF EXISTS ai_video_generations_provider_check;
ALTER TABLE public.ai_video_generations
  ADD CONSTRAINT ai_video_generations_provider_check CHECK (
    provider IN ('byteplus', 'dashscope', 'google', 'kling', 'fal', 'higgsfield', 'topaz')
  ) NOT VALID;
ALTER TABLE public.ai_video_generations
  VALIDATE CONSTRAINT ai_video_generations_provider_check;

ALTER TABLE public.ai_video_generations
  DROP CONSTRAINT IF EXISTS ai_video_generations_model_check;
ALTER TABLE public.ai_video_generations
  ADD CONSTRAINT ai_video_generations_model_check CHECK (
    model IN (
      'seedance-1-5', 'seedance-2-0', 'seedance-2-0-fast', 'seedance-2-0-mini', 'seedance-2-5',
      'wan-2-6-t2v', 'wan2.7-t2v', 'wan2.7-i2v', 'wan2.7-r2v',
      'wan3.0-t2v', 'wan3.0-i2v', 'wan3.0-r2v',
      'happyhorse-1.0-t2v', 'happyhorse-1.0-i2v', 'happyhorse-1.0-r2v', 'happyhorse-1.0-video-edit',
      'happyhorse-1.1-t2v', 'happyhorse-1.1-i2v', 'happyhorse-1.1-r2v',
      'gemini-omni-flash',
      'kling-3-0', 'kling-3-0-turbo', 'kling-3-0-omni', 'kling-3-0-motion',
      'genjutsu-motion-transfer', 'genjutsu-object-swap', 'genjutsu-restyle',
      'minimax-h3-max', 'minimax-h3-max-reference',
      'topaz-proteus'
    )
  ) NOT VALID;
ALTER TABLE public.ai_video_generations
  VALIDATE CONSTRAINT ai_video_generations_model_check;

COMMIT;
