-- ENG-811 — staff review queue for public AI-video posts.
--
-- Apply on the Supabase staging branch only (ref tizwxetsanhgrwuzldim).
-- Do not run this against production (ref cfsktcwxalknmohpuocg) until a later step.
--
-- The cron and the staff actions write with the service role, and only after the
-- app has confirmed the connected database is staging. Customers never receive
-- pending rows. review_video_url is not granted to the browser roles at all.

BEGIN;

CREATE TABLE IF NOT EXISTS public.showcase_intake (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'rejected')),
  runnable boolean NOT NULL DEFAULT false,
  job_type text NOT NULL,
  model_key text,
  title text NOT NULL,
  prompt text NOT NULL,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  review_video_url text,
  reference_image_url text,
  likes integer,
  source_published_at timestamptz,
  owned_poster_path text NOT NULL DEFAULT '/inspiration/posters/showcase-recipe.webp',
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT showcase_intake_source_id_key UNIQUE (source_id)
);

CREATE INDEX IF NOT EXISTS showcase_intake_status_created_idx
  ON public.showcase_intake (status, created_at DESC);

REVOKE ALL ON public.showcase_intake FROM PUBLIC;
REVOKE ALL ON public.showcase_intake FROM anon;
REVOKE ALL ON public.showcase_intake FROM authenticated;
GRANT ALL ON public.showcase_intake TO service_role;

ALTER TABLE public.showcase_intake ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.showcase_intake IS
  'ENG-811 staff queue of public AI-video posts. Service-role writes only, and only against staging. Pending and rejected rows are invisible to customer Home. review_video_url stays off the customer card.';

COMMIT;
