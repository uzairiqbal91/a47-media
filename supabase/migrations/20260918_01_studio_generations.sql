-- ENG-721 — Studio: staff-only image and video generation through Higgsfield.
--
-- Three tables. `studio_generations` is the queue AND the audit trail: one row per press of
-- Generate, from `waiting` through `rendering` and `saving` to `ready` (or `failed` / `canceled`).
-- `studio_assets` holds every file we keep — Higgsfield deletes its copy after ~7 days, so a job
-- is only `ready` once its output sits in OUR bucket. `studio_settings` is a single row the
-- admin edits (daily cap, per-person limit, assumed concurrency).
--
-- Access posture mirrors brand_kit_fonts: staff read through RLS, every write goes through the
-- service-role client after route authorization. The bucket itself lives in
-- supabase/infrastructure/20260918_ensure_studio_bucket.sql (the replay harness has no storage).
--
-- Status is plain text with the ladder in code (same convention as ai_video_generations).

BEGIN;

CREATE TABLE IF NOT EXISTS public.studio_generations (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by            uuid NOT NULL REFERENCES public.publishers(id) ON DELETE CASCADE,
  kind                  text NOT NULL CHECK (kind IN ('image', 'video')),
  model_id              text NOT NULL,
  endpoint              text NOT NULL,
  prompt                text NOT NULL,
  prompt_original       text,
  options               jsonb NOT NULL DEFAULT '{}'::jsonb,
  inputs                jsonb NOT NULL DEFAULT '[]'::jsonb,
  status                text NOT NULL DEFAULT 'waiting',
  higgsfield_request_id text,
  status_url            text,
  cancel_url            text,
  webhook_secret        text NOT NULL DEFAULT encode(gen_random_bytes(16), 'hex'),
  cost_estimate_usd     numeric(10, 4) NOT NULL DEFAULT 0,
  cost_actual_usd       numeric(10, 4),
  error_message         text,
  completed_via         text,
  submitted_at          timestamptz,
  completed_at          timestamptz,
  viewed_at             timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS studio_generations_waiting_idx
  ON public.studio_generations (created_at)
  WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS studio_generations_active_idx
  ON public.studio_generations (updated_at)
  WHERE status IN ('rendering', 'saving');
CREATE INDEX IF NOT EXISTS studio_generations_request_idx
  ON public.studio_generations (higgsfield_request_id)
  WHERE higgsfield_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS studio_generations_creator_idx
  ON public.studio_generations (created_by, created_at DESC);
CREATE INDEX IF NOT EXISTS studio_generations_recent_idx
  ON public.studio_generations (created_at DESC);

CREATE TABLE IF NOT EXISTS public.studio_assets (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  generation_id    uuid REFERENCES public.studio_generations(id) ON DELETE SET NULL,
  created_by       uuid NOT NULL REFERENCES public.publishers(id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN ('image', 'video')),
  source           text NOT NULL CHECK (source IN ('generated', 'upload')),
  storage_path     text NOT NULL,
  thumbnail_path   text,
  mime_type        text NOT NULL,
  width            integer,
  height           integer,
  duration_seconds numeric(8, 2),
  bytes            bigint,
  provider_url     text,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS studio_assets_generation_idx
  ON public.studio_assets (generation_id);
CREATE INDEX IF NOT EXISTS studio_assets_creator_idx
  ON public.studio_assets (created_by, created_at DESC);

CREATE TABLE IF NOT EXISTS public.studio_settings (
  id                     smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  daily_cap_usd          numeric(10, 2) NOT NULL DEFAULT 50,
  per_person_max_active  integer NOT NULL DEFAULT 4,
  max_concurrent         integer NOT NULL DEFAULT 20,
  updated_by             uuid REFERENCES public.publishers(id) ON DELETE SET NULL,
  updated_at             timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.studio_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.studio_generations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_assets      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_settings    ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS studio_generations_staff_select ON public.studio_generations;
CREATE POLICY studio_generations_staff_select
  ON public.studio_generations FOR SELECT TO authenticated
  USING (public.is_staff((SELECT auth.uid())));

DROP POLICY IF EXISTS studio_assets_staff_select ON public.studio_assets;
CREATE POLICY studio_assets_staff_select
  ON public.studio_assets FOR SELECT TO authenticated
  USING (public.is_staff((SELECT auth.uid())));

DROP POLICY IF EXISTS studio_settings_staff_select ON public.studio_settings;
CREATE POLICY studio_settings_staff_select
  ON public.studio_settings FOR SELECT TO authenticated
  USING (public.is_staff((SELECT auth.uid())));

REVOKE ALL ON public.studio_generations, public.studio_assets, public.studio_settings FROM PUBLIC;
REVOKE ALL ON public.studio_generations, public.studio_assets, public.studio_settings FROM anon;
REVOKE ALL ON public.studio_generations, public.studio_assets, public.studio_settings FROM authenticated;
GRANT SELECT ON public.studio_generations, public.studio_assets, public.studio_settings TO authenticated;
GRANT ALL ON public.studio_generations, public.studio_assets, public.studio_settings TO service_role;

COMMENT ON TABLE public.studio_generations IS
  'ENG-721 Studio queue and audit trail: one row per generation request to Higgsfield. Status ladder lives in src/lib/studio.';
COMMENT ON COLUMN public.studio_generations.webhook_secret IS
  'Per-job secret carried in the Higgsfield webhook URL; Higgsfield does not sign callbacks.';
COMMENT ON TABLE public.studio_assets IS
  'ENG-721 files kept in the private studio bucket: generated outputs and uploaded references.';
COMMENT ON TABLE public.studio_settings IS
  'ENG-721 single admin-edited row: daily team cap, per-person active limit, assumed Higgsfield concurrency.';

COMMIT;
