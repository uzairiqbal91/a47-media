-- Promo codes on Stripe's checkout page (Andre, 8 Oct): once per customer per coupon.
--
-- Stripe cannot limit a coupon to one use per customer, so A47 remembers every checkout that used
-- one. The first checkout of a (person, coupon) pair is their one real use; a later one is a
-- repeat: a repeat on extra usage credits only what was paid, a repeat on a plan emails Andre.
--
--   promo_redemptions          one row per Stripe Checkout session that used a coupon.
--   record_promo_redemption()  idempotent per session; says whether it is the person's first use.

CREATE TABLE IF NOT EXISTS public.promo_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  coupon_id text NOT NULL,
  promotion_code_id text,
  code text,
  checkout_session_id text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('plan', 'extra_usage')),
  discount_cents integer NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  is_first boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- At most one first use per person and coupon.
CREATE UNIQUE INDEX IF NOT EXISTS promo_redemptions_first_use
  ON public.promo_redemptions (publisher_id, coupon_id) WHERE is_first;
COMMENT ON TABLE public.promo_redemptions IS
  'Checkouts that used a Stripe coupon. is_first marks the person''s one counted use of that coupon; later rows are repeats. Service role only.';
ALTER TABLE public.promo_redemptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.promo_redemptions FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.promo_redemptions TO service_role;

-- Returns { is_first, inserted }. A webhook redelivery of the same session returns the stored
-- is_first with inserted = false, so callers act (credit, email) only once.
CREATE OR REPLACE FUNCTION public.record_promo_redemption(
  p_publisher_id uuid,
  p_coupon_id text,
  p_promotion_code_id text,
  p_code text,
  p_checkout_session_id text,
  p_kind text,
  p_discount_cents integer
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_existing boolean;
  v_first boolean;
BEGIN
  IF p_publisher_id IS NULL OR p_coupon_id IS NULL OR btrim(p_coupon_id) = '' THEN
    RAISE EXCEPTION 'Publisher and coupon are required';
  END IF;
  IF p_checkout_session_id IS NULL OR btrim(p_checkout_session_id) = '' THEN
    RAISE EXCEPTION 'Checkout session is required';
  END IF;

  -- One person + coupon at a time, so two sessions completing together cannot both be first.
  PERFORM pg_advisory_xact_lock(hashtext('promo_redemption:' || p_publisher_id::text || ':' || p_coupon_id));

  SELECT r.is_first INTO v_existing
  FROM public.promo_redemptions AS r
  WHERE r.checkout_session_id = p_checkout_session_id;
  IF FOUND THEN
    RETURN jsonb_build_object('is_first', v_existing, 'inserted', false);
  END IF;

  v_first := NOT EXISTS (
    SELECT 1 FROM public.promo_redemptions AS r
    WHERE r.publisher_id = p_publisher_id AND r.coupon_id = p_coupon_id AND r.is_first
  );
  INSERT INTO public.promo_redemptions
    (publisher_id, coupon_id, promotion_code_id, code, checkout_session_id, kind, discount_cents, is_first)
  VALUES
    (p_publisher_id, p_coupon_id, p_promotion_code_id, left(p_code, 64), p_checkout_session_id, p_kind,
     greatest(0, COALESCE(p_discount_cents, 0)), v_first);
  RETURN jsonb_build_object('is_first', v_first, 'inserted', true);
END;
$$;
REVOKE ALL ON FUNCTION public.record_promo_redemption(uuid, text, text, text, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_promo_redemption(uuid, text, text, text, text, text, integer) TO service_role;
