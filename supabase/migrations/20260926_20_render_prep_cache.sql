-- ENG-848 (A4 + A1) — render preparation that outlives one render.
--
-- A carousel render redid three kinds of work every time, each a pure function of its key:
--   style_description — a vision description of a brand style reference, keyed by the SHA-256 of
--                       the exact bytes described; model_version names the vision model and a hash
--                       of its prompt, so a prompt or model change is a clean miss.
--   face_boxes        — where the faces are in that same reference (the mosaic is still drawn
--                       from the bytes every time), keyed the same way.
--   source_photo      — the usable photo (or none) behind one cited source page, keyed by the page
--                       URL; prefetched while the pipeline writes its angles, read by the render.
--
-- Only successful results are written. The app reads with a 1.5 s bound and treats a missing row,
-- a stale row (its own max age per kind) or a missing table as "compute it", so this migration can
-- land before or after the code. Service role only: RLS on, no policies, every grant revoked from
-- anon and authenticated (TRUNCATE is not policed by RLS — revoke it explicitly).

BEGIN;

CREATE TABLE IF NOT EXISTS public.render_prep_cache (
  kind text NOT NULL CHECK (kind IN ('style_description', 'face_boxes', 'source_photo')),
  cache_key text NOT NULL CHECK (length(cache_key) BETWEEN 1 AND 2048),
  model_version text NOT NULL,
  value jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, cache_key, model_version)
);

-- For a future sweep of old rows; reads go through the primary key.
CREATE INDEX IF NOT EXISTS render_prep_cache_created_at_idx
  ON public.render_prep_cache (created_at);

ALTER TABLE public.render_prep_cache ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.render_prep_cache FROM PUBLIC;
REVOKE ALL ON public.render_prep_cache FROM anon;
REVOKE ALL ON public.render_prep_cache FROM authenticated;
GRANT ALL ON public.render_prep_cache TO service_role;

COMMENT ON TABLE public.render_prep_cache IS
  'ENG-848 reusable render preparation (style descriptions, face boxes, source photos). Service role only; a miss always recomputes.';

COMMIT;
