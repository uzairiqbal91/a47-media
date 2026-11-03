-- ENG-1495 — Power Studio "Remove background" (fal BiRefNet): the job table, its own refund
-- guard, the library rows, and WebM in video storage.
--
-- MANUAL RUN ONLY — apply in the STAGING Supabase SQL Editor. Do not apply_migration.
-- Do not run against production: it is a billing change and needs Andre's written OK first.
--
-- 1. public.background_removals — one row per run, photo or video. It is charged with
--    deduct_credits using p_dedupe_id = the row id, so its usage ref is 'dd:<id>'. A video run is
--    NOT an ai_video_generations row while in flight, for the same reason as video_upscales: the
--    queue drainer, the 30-minute stale reaper and the concurrency caps read that table and must
--    not fail, refund or resubmit a fal BiRefNet job.
-- 2. public.refund_background_removal_credits(id, description) — the run's own refund. Its guard
--    is background_removals.credits_refunded; the amount is the row's, never the caller's; and it
--    returns nothing unless the row's deduction exists (usage_give_back credits extra usage when
--    it finds no charge record, so a refund of a never-made charge would hand out free usage).
-- 3. The library rows: ai_image_generations accepts model 'birefnet-v2' and size 'original' (the
--    cut-out keeps the source's size); ai_video_generations accepts model 'birefnet-v2-video'
--    (provider 'fal' is already allowed). credit_cost on those rows is 0: the run paid on its
--    background_removals row.
-- 4. The private ai_videos bucket accepts video/webm, the only browser-playable video type that
--    keeps the transparency.
--
-- ═══ RUN THIS FIRST — the model lists below REPLACE the live lists, they do not append ═══
--
--   SELECT conrelid::regclass, conname, pg_get_constraintdef(oid) AS current_def
--   FROM pg_constraint
--   WHERE conname IN ('ai_image_generations_model_check', 'ai_image_generations_size_check',
--                     'ai_video_generations_model_check');
--   SELECT allowed_mime_types FROM storage.buckets WHERE id = 'ai_videos';
--
-- Diff each against the lists below. Any value in the database and absent here must be ADDED
-- before running. The video list includes staging's live values on 24 Oct 2026
-- (kling-4-0, kling-4-0-omni, producer-assembly). producer-assembly already has rows, so
-- dropping it would fail VALIDATE CONSTRAINT.

BEGIN;

CREATE TABLE public.background_removals (
  id uuid PRIMARY KEY,
  publisher_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  media_kind text NOT NULL CHECK (media_kind IN ('image', 'video')),
  source_image_generation_id uuid REFERENCES public.ai_image_generations(id) ON DELETE SET NULL,
  source_video_generation_id uuid REFERENCES public.ai_video_generations(id) ON DELETE SET NULL,
  source_bucket text NOT NULL CHECK (source_bucket IN ('ai-generated-images', 'ai_videos')),
  source_storage_path text NOT NULL,
  subject text NOT NULL CHECK (subject IN ('product', 'person', 'detail')),
  quality text NOT NULL CHECK (quality IN ('standard', 'high')),
  source_width integer CHECK (source_width > 0),
  source_height integer CHECK (source_height > 0),
  source_frame_rate numeric CHECK (source_frame_rate > 0 AND source_frame_rate <= 30),
  source_duration_sec numeric CHECK (source_duration_sec > 0 AND source_duration_sec <= 30),
  fal_endpoint text NOT NULL CHECK (fal_endpoint IN ('fal-ai/birefnet/v2', 'fal-ai/birefnet/v2/video')),
  fal_request_id text UNIQUE,
  credit_cost integer NOT NULL CHECK (credit_cost > 0),
  credits_refunded boolean NOT NULL DEFAULT false,
  -- charging → submitting → processing → finishing → completed, or failed.
  -- checking: the outcome at fal is unknown; only a status read moves it on, never a timer.
  status text NOT NULL CHECK (status IN ('charging', 'submitting', 'processing', 'checking', 'finishing', 'completed', 'failed')),
  fal_status text,
  error_message text,
  result_image_generation_id uuid REFERENCES public.ai_image_generations(id) ON DELETE SET NULL,
  result_video_generation_id uuid REFERENCES public.ai_video_generations(id) ON DELETE SET NULL,
  processing_started_at timestamptz,
  finishing_started_at timestamptz,
  last_checked_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- A video run knows its length and frame rate before it is charged; a photo run has neither.
  CHECK ((media_kind = 'video') = (source_duration_sec IS NOT NULL AND source_frame_rate IS NOT NULL)),
  CHECK ((media_kind = 'video') = (fal_endpoint = 'fal-ai/birefnet/v2/video')),
  CHECK (source_image_generation_id IS NULL OR source_video_generation_id IS NULL)
);

CREATE INDEX background_removals_active
  ON public.background_removals(status, updated_at)
  WHERE status IN ('charging', 'submitting', 'processing', 'checking', 'finishing');
CREATE INDEX background_removals_owner
  ON public.background_removals(publisher_id, created_at DESC);

ALTER TABLE public.background_removals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.background_removals FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.background_removals TO authenticated;
GRANT ALL ON public.background_removals TO service_role;

CREATE POLICY background_removals_owner_select
  ON public.background_removals FOR SELECT TO authenticated
  USING (publisher_id = auth.uid());

CREATE OR REPLACE FUNCTION public.refund_background_removal_credits(
  p_removal_id uuid,
  p_description text DEFAULT 'Background removal refund'
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_publisher uuid; v_amount integer; v_total integer;
BEGIN
  UPDATE public.background_removals
     SET credits_refunded = true, updated_at = now()
   WHERE id = p_removal_id AND credits_refunded = false
   RETURNING publisher_id, credit_cost INTO v_publisher, v_amount;
  IF NOT FOUND THEN RETURN -1; END IF;

  PERFORM 1 FROM public.credits WHERE publisher_id = v_publisher FOR UPDATE;
  -- Nothing was charged (the deduction never landed): nothing to give back.
  IF NOT EXISTS (
    SELECT 1 FROM public.credit_transactions
     WHERE publisher_id = v_publisher AND type = 'deduction' AND dedupe_id = p_removal_id
  ) THEN RETURN -3; END IF;

  v_total := public.usage_give_back(v_publisher, v_amount, 'dd:' || p_removal_id::text);
  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, balance_after)
  VALUES (v_publisher, 'refund', v_amount, p_description, v_total);
  RETURN v_total;
END;
$function$;

REVOKE ALL ON FUNCTION public.refund_background_removal_credits(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_background_removal_credits(uuid, text) TO service_role;

ALTER TABLE public.ai_image_generations
  DROP CONSTRAINT IF EXISTS ai_image_generations_model_check;
ALTER TABLE public.ai_image_generations
  ADD CONSTRAINT ai_image_generations_model_check CHECK (
    model IN (
      'seedream-5-0-260128', 'dola-seedream-5-0-pro-260628',
      'gpt-image-2', 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst',
      'gemini-3-pro-image', 'gemini-3.1-flash-image',
      'birefnet-v2'
    )
  ) NOT VALID;
ALTER TABLE public.ai_image_generations
  VALIDATE CONSTRAINT ai_image_generations_model_check;

ALTER TABLE public.ai_image_generations
  DROP CONSTRAINT IF EXISTS ai_image_generations_size_check;
ALTER TABLE public.ai_image_generations
  ADD CONSTRAINT ai_image_generations_size_check CHECK (
    size IN (
      '2K', '1:1', '9:16', '16:9', '1024x1024', '1024x1536', '1536x1024', '720x1440', '1440x720',
      'original'
    )
  ) NOT VALID;
ALTER TABLE public.ai_image_generations
  VALIDATE CONSTRAINT ai_image_generations_size_check;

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
      'kling-4-0', 'kling-4-0-omni',
      'genjutsu-motion-transfer', 'genjutsu-object-swap', 'genjutsu-restyle',
      'genjutsu-light-motion-transfer', 'genjutsu-light-object-swap',
      'minimax-h3-max', 'minimax-h3-max-reference',
      'topaz-proteus', 'luma-ray-3-2-reframe', 'reframe-crop-follow',
      'birefnet-v2-video', 'producer-assembly'
    )
  ) NOT VALID;
ALTER TABLE public.ai_video_generations
  VALIDATE CONSTRAINT ai_video_generations_model_check;

-- The `ai_videos` bucket's `video/webm` allowance moved to
-- supabase/infrastructure/20261022_ai_videos_bucket_allows_webm.sql (ENG-1864): the real-Postgres
-- replay has no storage.buckets, so a bucket write here failed fresh-replay. Already applied on
-- staging and production with this file on 24 Oct.

COMMIT;
