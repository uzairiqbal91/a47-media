-- ENG-2212: which accounts came from a ChatGPT ad, and whether they went on to pay.
-- Not billing: nothing here grants, charges or changes a plan. Read by the server only (RLS on, no
-- policies), written by /api/attribution/claim and the Stripe webhook's invoice.paid branch.
-- Safe to run more than once.

BEGIN;

CREATE TABLE IF NOT EXISTS public.ad_attributions (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  source text NOT NULL,
  oppref text,
  utm_campaign text,
  utm_content text,
  landing_path text,
  clicked_at timestamptz NOT NULL,
  signed_up_at timestamptz NOT NULL,
  signup_reported_at timestamptz,
  paid_at timestamptz,
  paid_amount_cents integer,
  paid_currency text,
  paid_invoice_id text,
  paid_reported_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ad_attributions_source_signed_up_idx
  ON public.ad_attributions (source, signed_up_at);

ALTER TABLE public.ad_attributions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ad_attributions FROM anon, authenticated;

COMMENT ON TABLE public.ad_attributions IS
  'ENG-2212: an account created after a ChatGPT ad click, and its first paid plan invoice. Service role only.';

COMMIT;
