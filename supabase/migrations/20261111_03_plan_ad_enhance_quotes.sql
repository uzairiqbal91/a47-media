-- ENG-1945 — one stored quote for plan_ad Enhance.
--
-- The quote is bound to the account and the plan. A confirm claims the row with one
-- conditional update, so a second server cannot charge the same quote. The finished
-- result stays on the row and a repeat reads it. Service role only: no anon or signed-in access.
-- Not applied by this change. Apply on staging Supabase before the route is used there.

BEGIN;

CREATE TABLE IF NOT EXISTS public.plan_ad_enhance_quotes (
  quote_id uuid PRIMARY KEY,
  publisher_id uuid NOT NULL REFERENCES public.publishers (id),
  plan_hash text NOT NULL CHECK (char_length(plan_hash) = 64),
  cents integer NOT NULL CHECK (cents > 0 AND cents <= 1000000),
  expires_at timestamptz NOT NULL,
  state text NOT NULL CHECK (state IN ('quoted', 'claimed', 'done')),
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT plan_ad_enhance_quotes_done_has_result CHECK (state <> 'done' OR result IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS plan_ad_enhance_quotes_publisher_idx
  ON public.plan_ad_enhance_quotes (publisher_id, created_at DESC);

ALTER TABLE public.plan_ad_enhance_quotes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.plan_ad_enhance_quotes FROM PUBLIC;
REVOKE ALL ON public.plan_ad_enhance_quotes FROM anon;
REVOKE ALL ON public.plan_ad_enhance_quotes FROM authenticated;
GRANT ALL ON public.plan_ad_enhance_quotes TO service_role;

COMMENT ON TABLE public.plan_ad_enhance_quotes IS
  'ENG-1945: a short-lived plan_ad Enhance quote. Service role only. Claim with one conditional update from quoted, while it has not expired. A done row is the result of that charge.';

COMMIT;
