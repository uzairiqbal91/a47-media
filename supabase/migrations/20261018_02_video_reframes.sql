-- ENG-1249 — Power Studio Reframe: the job table, its own refund guard, and the in-house provider.
--
-- MANUAL RUN ONLY — apply in the STAGING Supabase SQL Editor. Do not apply_migration.
-- Do not run against production: it is a billing change and needs Andre's written OK first.
--
-- Same design as Topaz upscale (20261013_04_video_upscales.sql):
-- 1. public.video_reframes — one row per reframe. AI fill is charged with deduct_credits using
--    p_dedupe_id = the row id (usage ref 'dd:<id>'); crop and follow is free (credit_cost 0).
--    It is NOT an ai_video_generations row while in flight: AI fill runs on fal, so in that table
--    it would count against the Kling/H3 fal lanes and the queue drainer, the stale reaper and the
--    concurrency caps could fail, refund or resubmit it.
-- 2. public.refund_video_reframe_credits(id, description) — the reframe's own refund. Its guard is
--    video_reframes.credits_refunded; the amount is the row's, never the caller's; and it returns
--    nothing unless the row's deduction exists (usage_give_back credits extra usage when it finds
--    no charge record, so a refund of a never-made charge would hand out free usage).
-- 3. ai_video_generations accepts provider 'a47' (crop and follow is our own ffmpeg work), so a
--    finished crop lands in the library as an ordinary completed row. Finished AI fill rows use
--    provider 'fal'. Both use credit_cost 0 there: any charge is on the video_reframes row.
--    The model ids were added in 20261018_01_add_reframe_video_models.sql.
--
-- ═══ RUN THIS FIRST — the provider list below REPLACES the live list, it does not append ═══
--
--   SELECT pg_get_constraintdef(oid) AS current_def
--   FROM pg_constraint
--   WHERE conrelid = 'public.ai_video_generations'::regclass
--     AND conname = 'ai_video_generations_provider_check';
--
-- Diff it against the list below. Any value in the database and absent here must be ADDED
-- before running. The list is 20261013_04_video_upscales.sql plus 'a47'. Repo state can lag
-- the database.

BEGIN;

CREATE TABLE public.video_reframes (
  id uuid PRIMARY KEY,
  publisher_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_generation_id uuid REFERENCES public.ai_video_generations(id) ON DELETE SET NULL,
  source_storage_path text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('ai_fill', 'crop_follow')),
  -- The shape the user asked for (any W:H). AI fill renders the closest Luma ratio, then trims.
  aspect_ratio text NOT NULL CHECK (aspect_ratio ~ '^[1-9][0-9]{0,2}:[1-9][0-9]{0,2}$'),
  provider_aspect_ratio text CHECK (provider_aspect_ratio IS NULL OR provider_aspect_ratio IN ('3:4', '4:3', '1:1', '9:16', '16:9', '21:9')),
  resolution text CHECK (resolution IS NULL OR resolution IN ('720p', '1080p')),
  prompt text,
  source_width integer NOT NULL CHECK (source_width > 0),
  source_height integer NOT NULL CHECK (source_height > 0),
  source_frame_rate numeric NOT NULL CHECK (source_frame_rate > 0),
  -- Luma takes at most 10 seconds of source.
  source_duration_sec numeric NOT NULL CHECK (source_duration_sec > 0 AND source_duration_sec <= 10),
  output_width integer NOT NULL CHECK (output_width > 0),
  output_height integer NOT NULL CHECK (output_height > 0),
  -- fal queue request id (AI fill only). Unknown until fal accepts the job.
  fal_request_id text UNIQUE,
  credit_cost integer NOT NULL CHECK (credit_cost >= 0),
  credits_refunded boolean NOT NULL DEFAULT false,
  -- charging → submitting → processing → finishing → completed, or failed.
  -- checking: the outcome at fal is unknown; only a status read moves it on, never a timer.
  status text NOT NULL CHECK (status IN ('charging', 'submitting', 'processing', 'checking', 'finishing', 'completed', 'failed')),
  provider_status text,
  error_message text,
  result_generation_id uuid REFERENCES public.ai_video_generations(id) ON DELETE SET NULL,
  processing_started_at timestamptz,
  finishing_started_at timestamptz,
  last_checked_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- AI fill is paid, picks a Luma ratio and a resolution; crop and follow is free and has neither.
  CONSTRAINT video_reframes_mode_shape CHECK (
    (mode = 'ai_fill' AND credit_cost > 0 AND resolution IS NOT NULL AND provider_aspect_ratio IS NOT NULL)
    OR (mode = 'crop_follow' AND credit_cost = 0 AND resolution IS NULL AND provider_aspect_ratio IS NULL AND fal_request_id IS NULL)
  ),
  -- fal has no 1080p for vertical reframes (422 on 2026-10-18).
  CONSTRAINT video_reframes_vertical_720p CHECK (
    resolution IS DISTINCT FROM '1080p' OR provider_aspect_ratio NOT IN ('9:16', '3:4')
  )
);

CREATE INDEX video_reframes_active
  ON public.video_reframes(status, updated_at)
  WHERE status IN ('charging', 'submitting', 'processing', 'checking', 'finishing');
-- Also serves the crop-and-follow daily cap (count per publisher since midnight).
CREATE INDEX video_reframes_owner
  ON public.video_reframes(publisher_id, created_at DESC);

ALTER TABLE public.video_reframes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.video_reframes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.video_reframes TO authenticated;
GRANT ALL ON public.video_reframes TO service_role;

CREATE POLICY video_reframes_owner_select
  ON public.video_reframes FOR SELECT TO authenticated
  USING (publisher_id = auth.uid());

CREATE OR REPLACE FUNCTION public.refund_video_reframe_credits(
  p_reframe_id uuid,
  p_description text DEFAULT 'Video reframe refund'
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_publisher uuid; v_amount integer; v_total integer;
BEGIN
  UPDATE public.video_reframes
     SET credits_refunded = true, updated_at = now()
   WHERE id = p_reframe_id AND credits_refunded = false AND credit_cost > 0
   RETURNING publisher_id, credit_cost INTO v_publisher, v_amount;
  IF NOT FOUND THEN RETURN -1; END IF;

  PERFORM 1 FROM public.credits WHERE publisher_id = v_publisher FOR UPDATE;
  -- Nothing was charged (the deduction never landed): nothing to give back.
  IF NOT EXISTS (
    SELECT 1 FROM public.credit_transactions
     WHERE publisher_id = v_publisher AND type = 'deduction' AND dedupe_id = p_reframe_id
  ) THEN RETURN -3; END IF;

  v_total := public.usage_give_back(v_publisher, v_amount, 'dd:' || p_reframe_id::text);
  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, balance_after)
  VALUES (v_publisher, 'refund', v_amount, p_description, v_total);
  RETURN v_total;
END;
$function$;

REVOKE ALL ON FUNCTION public.refund_video_reframe_credits(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_video_reframe_credits(uuid, text) TO service_role;

ALTER TABLE public.ai_video_generations
  DROP CONSTRAINT IF EXISTS ai_video_generations_provider_check;
ALTER TABLE public.ai_video_generations
  ADD CONSTRAINT ai_video_generations_provider_check CHECK (
    provider IN ('byteplus', 'dashscope', 'google', 'kling', 'fal', 'higgsfield', 'topaz', 'a47')
  ) NOT VALID;
ALTER TABLE public.ai_video_generations
  VALIDATE CONSTRAINT ai_video_generations_provider_check;

COMMIT;
