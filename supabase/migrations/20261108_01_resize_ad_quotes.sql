-- ENG-1920 — one stored quote for resize_ad.
--
-- The quote is bound to the account and the ad. A confirm claims the row with one conditional
-- update, so a second server cannot start the same quote. The finished result stays on the row
-- and a repeat reads it. Service role only: no anon or signed-in access.
--
-- Applied on staging (tizwxetsanhgrwuzldim) on 2026-11-08.
-- Production is still pending written approval. Do not apply it there from this change.
-- The charge itself stays on video_reframes and video_upscales.

BEGIN;

CREATE TABLE IF NOT EXISTS public.resize_ad_quotes (
  quote_id uuid PRIMARY KEY,
  publisher_id uuid NOT NULL REFERENCES public.publishers (id),
  media_id uuid NOT NULL,
  workspace_id uuid,
  aspect_ratio text NOT NULL DEFAULT '' CHECK (aspect_ratio IN ('', '9:16', '1:1', '16:9', '4:5')),
  upscale boolean NOT NULL DEFAULT false,
  cents integer NOT NULL CHECK (cents > 0 AND cents <= 1000000),
  reframe_cents integer NOT NULL CHECK (reframe_cents >= 0 AND reframe_cents <= 1000000),
  upscale_cents integer NOT NULL CHECK (upscale_cents >= 0 AND upscale_cents <= 1000000),
  expires_at timestamptz NOT NULL,
  state text NOT NULL CHECK (state IN ('quoted', 'claimed', 'done')),
  result_text text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT resize_ad_quotes_done_has_result CHECK (state <> 'done' OR result_text IS NOT NULL),
  CONSTRAINT resize_ad_quotes_has_op CHECK (aspect_ratio <> '' OR upscale),
  CONSTRAINT resize_ad_quotes_cents_sum CHECK (cents = reframe_cents + upscale_cents)
);

CREATE INDEX IF NOT EXISTS resize_ad_quotes_publisher_idx
  ON public.resize_ad_quotes (publisher_id, created_at DESC);

ALTER TABLE public.resize_ad_quotes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.resize_ad_quotes FROM PUBLIC;
REVOKE ALL ON public.resize_ad_quotes FROM anon;
REVOKE ALL ON public.resize_ad_quotes FROM authenticated;
GRANT ALL ON public.resize_ad_quotes TO service_role;

COMMENT ON TABLE public.resize_ad_quotes IS
  'ENG-1920: a short-lived resize_ad quote. Service role only. Claim with one conditional update from quoted, while it has not expired.';

COMMIT;
