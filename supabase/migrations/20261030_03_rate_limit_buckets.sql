-- ENG-1781 — a rate limit that holds across serverless instances.
--
-- The in-memory limiters (src/lib/api/rate-limit.ts, src/lib/rateLimit.ts) count per warm instance,
-- so on Vercel they barely limit anything. This is a fixed-window counter in the database, used
-- first by the prompt-enhance routes (they call OpenRouter, and image enhance charges nothing).
--
-- One row per (key, window length, window start). `rate_limit_hit` adds one to the current window
-- in a single INSERT … ON CONFLICT DO UPDATE, so parallel calls never both read the same count.
-- A blocked call still counts; the window simply ends and the next one starts at zero.
--
-- Cleanup: each call deletes its own key's windows that have already ended (an index-prefix delete
-- on the primary key). A key that is never hit again keeps at most one ended row per window
-- length, so the table is bounded by (active keys x window lengths) and never grows with time.
--
-- Only the server touches this, with the service role. Nothing is granted to anon or authenticated.

BEGIN;

CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  key            text        NOT NULL CHECK (char_length(key) BETWEEN 1 AND 200),
  window_seconds integer     NOT NULL CHECK (window_seconds > 0),
  window_start   timestamptz NOT NULL,
  count          integer     NOT NULL DEFAULT 0 CHECK (count >= 0),
  PRIMARY KEY (key, window_seconds, window_start)
);

ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_buckets FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.rate_limit_buckets TO service_role;

-- Count one call against `p_key` in the current `p_window_seconds` window (aligned to the Unix
-- epoch, so a day window starts at 00:00 UTC). Returns
--   { allowed: count <= p_max, count, retry_after_seconds: seconds until this window ends }.
CREATE OR REPLACE FUNCTION public.rate_limit_hit(p_key text, p_window_seconds integer, p_max integer)
RETURNS jsonb AS $$
DECLARE
  v_now          timestamptz := clock_timestamp();
  v_window_start timestamptz;
  v_count        integer;
BEGIN
  IF p_key IS NULL OR char_length(p_key) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'rate_limit_hit: key must be 1-200 characters' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_window_seconds IS NULL OR p_window_seconds <= 0 OR p_max IS NULL OR p_max < 0 THEN
    RAISE EXCEPTION 'rate_limit_hit: window must be positive and max not negative' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  v_window_start := to_timestamp(floor(extract(epoch FROM v_now) / p_window_seconds) * p_window_seconds);

  DELETE FROM public.rate_limit_buckets
   WHERE key = p_key
     AND window_start + make_interval(secs => window_seconds) <= v_now;

  INSERT INTO public.rate_limit_buckets AS b (key, window_seconds, window_start, count)
  VALUES (p_key, p_window_seconds, v_window_start, 1)
  ON CONFLICT (key, window_seconds, window_start) DO UPDATE SET count = b.count + 1
  RETURNING b.count INTO v_count;

  RETURN jsonb_build_object(
    'allowed', v_count <= p_max,
    'count', v_count,
    'retry_after_seconds', greatest(1, ceil(extract(epoch FROM (v_window_start + make_interval(secs => p_window_seconds) - v_now))))::integer
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.rate_limit_hit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rate_limit_hit(text, integer, integer) TO service_role;

COMMIT;
