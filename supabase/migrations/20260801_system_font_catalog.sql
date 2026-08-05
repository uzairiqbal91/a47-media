-- ENG-197 follow-up: shared, licensed font catalog and per-brand role selections.
--
-- HAND-RUN IN SUPABASE SQL EDITOR after 20260731_brand_kit_fonts.sql.
-- This is additive: it does not delete or rewrite existing brand fonts or brand kits.

BEGIN;

CREATE TABLE IF NOT EXISTS public.system_font_catalog (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_name         text NOT NULL CHECK (length(btrim(family_name)) BETWEEN 1 AND 160),
  family_key          text NOT NULL CHECK (family_key ~ '^[a-z0-9]{1,160}$'),
  postscript_name     text,
  font_weight         integer NOT NULL DEFAULT 400 CHECK (font_weight BETWEEN 1 AND 1000),
  font_style          text NOT NULL DEFAULT 'normal' CHECK (font_style IN ('normal', 'italic', 'oblique')),
  category            text NOT NULL CHECK (category IN ('sans', 'condensed_sans', 'serif', 'display', 'multilingual')),
  tags                text[] NOT NULL DEFAULT ARRAY[]::text[],
  storage_path        text NOT NULL UNIQUE CHECK (storage_path LIKE '_catalog/%'),
  sha256              text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  mime_type           text NOT NULL CHECK (mime_type IN ('font/ttf', 'font/otf')),
  file_size_bytes     bigint NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 10485760),
  source_provider     text NOT NULL DEFAULT 'google_fonts' CHECK (source_provider = 'google_fonts'),
  source_url          text NOT NULL,
  source_revision     text NOT NULL,
  license_name        text NOT NULL,
  license_url         text NOT NULL,
  license_text_path   text NOT NULL CHECK (license_text_path LIKE '_catalog/%'),
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  validation_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (family_key, font_weight, font_style)
);

CREATE INDEX IF NOT EXISTS system_font_catalog_category_idx
  ON public.system_font_catalog (category, status, family_key);

ALTER TABLE public.system_font_catalog ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS system_font_catalog_authenticated_select ON public.system_font_catalog;
CREATE POLICY system_font_catalog_authenticated_select ON public.system_font_catalog
  FOR SELECT TO authenticated USING (status = 'active');
REVOKE ALL ON public.system_font_catalog FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.system_font_catalog TO authenticated;
GRANT ALL ON public.system_font_catalog TO service_role;

CREATE TABLE IF NOT EXISTS public.brand_kit_font_selections (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_kit_id        uuid NOT NULL REFERENCES public.brand_kits(id) ON DELETE CASCADE,
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  role                text NOT NULL CHECK (role IN ('heading', 'body', 'accent')),
  system_font_id      uuid REFERENCES public.system_font_catalog(id) ON DELETE RESTRICT,
  uploaded_font_id    uuid REFERENCES public.brand_kit_fonts(id) ON DELETE RESTRICT,
  selection_source    text NOT NULL CHECK (selection_source IN ('manual', 'detector', 'fallback')),
  match_confidence    numeric(5,4) CHECK (match_confidence BETWEEN 0 AND 1),
  detection_metadata  jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT brand_kit_font_selections_exactly_one_font_check CHECK (
    (system_font_id IS NOT NULL)::integer + (uploaded_font_id IS NOT NULL)::integer = 1
  ),
  UNIQUE (brand_kit_id, role)
);

CREATE INDEX IF NOT EXISTS brand_kit_font_selections_workspace_idx
  ON public.brand_kit_font_selections (client_workspace_id, role);

ALTER TABLE public.brand_kit_font_selections ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS brand_kit_font_selections_staff_select ON public.brand_kit_font_selections;
CREATE POLICY brand_kit_font_selections_staff_select ON public.brand_kit_font_selections
  FOR SELECT TO authenticated USING (public.is_staff((SELECT auth.uid())));
REVOKE ALL ON public.brand_kit_font_selections FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.brand_kit_font_selections TO authenticated;
GRANT ALL ON public.brand_kit_font_selections TO service_role;

COMMENT ON TABLE public.system_font_catalog IS
  'One-copy, open-licensed font faces approved for server-side rendering. Objects live under brand-fonts/_catalog.';
COMMENT ON TABLE public.brand_kit_font_selections IS
  'Explicit brand role mapping to either an open system font or a workspace-isolated uploaded font.';

COMMIT;

-- Verification:
-- SELECT table_name FROM information_schema.tables
-- WHERE table_schema='public' AND table_name IN ('system_font_catalog','brand_kit_font_selections');
-- SELECT policyname, tablename FROM pg_policies
-- WHERE schemaname='public' AND tablename IN ('system_font_catalog','brand_kit_font_selections');
