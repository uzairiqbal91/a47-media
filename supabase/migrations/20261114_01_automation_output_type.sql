-- Production copy of supabase/migrations/staging/20261113_01_automation_output_type.sql (ENG-2082).
-- Idempotent and non-destructive. Existing rows stay posts: output_type defaults to 'post'.
-- The check allows only 'post' or 'ad'.

BEGIN;

ALTER TABLE public.automations
  ADD COLUMN IF NOT EXISTS output_type text NOT NULL DEFAULT 'post',
  ADD COLUMN IF NOT EXISTS ad_product_url text,
  ADD COLUMN IF NOT EXISTS ad_template text,
  ADD COLUMN IF NOT EXISTS ad_style text,
  ADD COLUMN IF NOT EXISTS ad_duration_sec integer,
  ADD COLUMN IF NOT EXISTS confirmed_run_cents integer,
  ADD COLUMN IF NOT EXISTS last_result_id uuid;

ALTER TABLE public.automations DROP CONSTRAINT IF EXISTS automations_output_type_check;
ALTER TABLE public.automations
  ADD CONSTRAINT automations_output_type_check
  CHECK (output_type = ANY (ARRAY['post'::text, 'ad'::text]));

COMMENT ON COLUMN public.automations.output_type IS
  'What each run makes. post: one unpublished feed draft. ad: one make_ad video saved to the library. Nothing is posted.';
COMMENT ON COLUMN public.automations.confirmed_run_cents IS
  'Per-run usage cents the person confirmed for an ad automation. Null on a post.';
COMMENT ON COLUMN public.automations.last_result_id IS
  'Latest ad generation id. A post draft stays on the agent task.';

COMMIT;
