-- ENG-1918 — one stored quote for check_ad.
--
-- The quote is bound to the account, the clip and the platform. A confirm claims the row with one
-- conditional update, so a second server cannot charge the same quote. The finished result stays on
-- the row and a repeat reads it. Service role only: no anon or signed-in access.

BEGIN;

CREATE TABLE IF NOT EXISTS public.check_ad_quotes (
  quote_id uuid PRIMARY KEY,
  publisher_id uuid NOT NULL REFERENCES public.publishers (id),
  clip_kind text NOT NULL CHECK (clip_kind IN ('media', 'ad')),
  clip_id uuid NOT NULL,
  clip_path text NOT NULL CHECK (char_length(clip_path) BETWEEN 1 AND 2000),
  platform text NOT NULL CHECK (platform IN ('tiktok', 'reels', 'shorts', 'meta_feed')),
  cents integer NOT NULL CHECK (cents > 0 AND cents <= 1000000),
  expires_at timestamptz NOT NULL,
  state text NOT NULL CHECK (state IN ('quoted', 'claimed', 'done')),
  result_text text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT check_ad_quotes_done_has_result CHECK (state <> 'done' OR result_text IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS check_ad_quotes_publisher_idx
  ON public.check_ad_quotes (publisher_id, created_at DESC);

ALTER TABLE public.check_ad_quotes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.check_ad_quotes FROM PUBLIC;
REVOKE ALL ON public.check_ad_quotes FROM anon;
REVOKE ALL ON public.check_ad_quotes FROM authenticated;
GRANT ALL ON public.check_ad_quotes TO service_role;

COMMENT ON TABLE public.check_ad_quotes IS
  'ENG-1918: a short-lived check_ad quote. Service role only. Claim with one conditional update from quoted, while it has not expired.';

COMMIT;
