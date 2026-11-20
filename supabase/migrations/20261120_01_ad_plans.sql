-- ENG-2007 part 2 (G4): each video plan from plan_ad is kept, so start_video can burn its captions and
-- end card from the server's copy (nothing the client sends is burned in as is), and Ad review's
-- "How it was made" (ENG-1959) can show its shots and spoken lines.
-- Not billing: nothing here grants, charges or changes a plan. Read and written by the server only
-- (RLS on, no policies). Safe to run more than once.

BEGIN;

CREATE TABLE IF NOT EXISTS public.ad_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  client_workspace_id uuid REFERENCES public.client_workspaces (id) ON DELETE SET NULL,
  -- { brief, plan, prompts: { plan, enhanced } }: the shape save-test-video.ts --plan takes.
  plan jsonb NOT NULL CHECK (jsonb_typeof(plan) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ad_plans_publisher_created_idx
  ON public.ad_plans (publisher_id, created_at DESC);

ALTER TABLE public.ad_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ad_plans FROM anon, authenticated;

COMMENT ON TABLE public.ad_plans IS
  'ENG-2007: a plan_ad video plan, read back by start_video (planId) for its captions and by Ad review. Service role only.';

COMMIT;
