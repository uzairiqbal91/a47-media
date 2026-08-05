-- ENG-197 follow-up: workspace-scoped brand fonts.
--
-- HAND-RUN IN SUPABASE SQL EDITOR. The application does not apply migrations automatically.
-- Font objects live in the private `brand-fonts` bucket at:
--   {client_workspace_id}/{brand_kit_id}/{sha256}.{ext}
-- Uploads and signed URL creation remain service-role-only behind an authorized server route.

BEGIN;

-- Private because client-uploaded fonts may be commercially licensed and must not be exposed
-- through a public object URL. Ten MiB is intentionally generous for a single font face.
INSERT INTO storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
VALUES (
  'brand-fonts',
  'brand-fonts',
  false,
  10485760,
  ARRAY[
    'font/ttf',
    'font/otf',
    'font/woff',
    'font/woff2',
    'application/font-sfnt',
    'application/vnd.ms-opentype',
    'application/octet-stream'
  ]::text[]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE TABLE IF NOT EXISTS public.brand_kit_fonts (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_kit_id        uuid NOT NULL REFERENCES public.brand_kits(id) ON DELETE CASCADE,
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,

  family_name         text NOT NULL CHECK (length(btrim(family_name)) BETWEEN 1 AND 160),
  -- Normalized application lookup key, e.g. "Bebas Neue" -> "bebasneue".
  family_key          text NOT NULL CHECK (family_key ~ '^[a-z0-9]{1,160}$'),
  postscript_name     text,
  detected_aliases    text[] NOT NULL DEFAULT ARRAY[]::text[],
  font_weight         integer NOT NULL DEFAULT 400 CHECK (font_weight BETWEEN 1 AND 1000),
  font_style          text NOT NULL DEFAULT 'normal'
                        CHECK (font_style IN ('normal', 'italic', 'oblique')),

  storage_path        text NOT NULL UNIQUE,
  sha256              text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  mime_type           text NOT NULL CHECK (mime_type IN (
                          'font/ttf',
                          'font/otf',
                          'font/woff',
                          'font/woff2',
                          'application/font-sfnt',
                          'application/vnd.ms-opentype',
                          'application/octet-stream'
                        )),
  file_size_bytes     bigint NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 10485760),

  source_type         text NOT NULL CHECK (source_type IN ('client_upload', 'google_fonts')),
  source_url          text,
  license_name        text NOT NULL,
  license_url         text,
  license_text_path   text,
  license_attested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  license_attested_at timestamptz,

  status              text NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'active', 'quarantined', 'disabled')),
  validation_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT brand_kit_fonts_workspace_storage_path_check
    CHECK (storage_path LIKE client_workspace_id::text || '/' || brand_kit_id::text || '/%'),
  CONSTRAINT brand_kit_fonts_client_license_attestation_check
    CHECK (
      source_type <> 'client_upload'
      OR (license_attested_by IS NOT NULL AND license_attested_at IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS brand_kit_fonts_workspace_idx
  ON public.brand_kit_fonts (client_workspace_id, status, family_key);

CREATE INDEX IF NOT EXISTS brand_kit_fonts_kit_idx
  ON public.brand_kit_fonts (brand_kit_id, status, family_key);

CREATE INDEX IF NOT EXISTS brand_kit_fonts_aliases_gin_idx
  ON public.brand_kit_fonts USING gin (detected_aliases);

-- One selected face for a family/weight/style within a kit. Previous versions may remain disabled
-- for auditability; activating a replacement must disable the old row in the same transaction.
CREATE UNIQUE INDEX IF NOT EXISTS brand_kit_fonts_active_face_uidx
  ON public.brand_kit_fonts (brand_kit_id, family_key, font_weight, font_style)
  WHERE status = 'active';

ALTER TABLE public.brand_kit_fonts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS brand_kit_fonts_staff_select ON public.brand_kit_fonts;
CREATE POLICY brand_kit_fonts_staff_select
  ON public.brand_kit_fonts
  FOR SELECT
  TO authenticated
  USING (public.is_staff((SELECT auth.uid())));

-- Match the existing brand-kit posture: authenticated users receive read-only access narrowed by
-- RLS; all mutations are performed through the service-role client after route authorization.
REVOKE ALL ON public.brand_kit_fonts FROM PUBLIC;
REVOKE ALL ON public.brand_kit_fonts FROM anon;
REVOKE ALL ON public.brand_kit_fonts FROM authenticated;
GRANT SELECT ON public.brand_kit_fonts TO authenticated;
GRANT ALL ON public.brand_kit_fonts TO service_role;

COMMENT ON TABLE public.brand_kit_fonts IS
  'Approved, workspace-scoped font faces for brand-kit rendering. Objects are stored privately in brand-fonts and loaded through authorized server code.';
COMMENT ON COLUMN public.brand_kit_fonts.validation_metadata IS
  'Server-generated font inspection evidence such as parsed names, supported glyph ranges, checksum verification and rejection reason codes.';
COMMENT ON COLUMN public.brand_kit_fonts.license_name IS
  'Required provenance gate. Google Fonts rows record the upstream OFL licence; client uploads require an explicit operator attestation.';

COMMIT;

-- Verification (run after the transaction):
--
-- SELECT id, name, public, file_size_limit, allowed_mime_types
-- FROM storage.buckets
-- WHERE id = 'brand-fonts';
-- Expected: one row, public=false, file_size_limit=10485760.
--
-- SELECT relrowsecurity
-- FROM pg_class
-- WHERE oid = 'public.brand_kit_fonts'::regclass;
-- Expected: true.
--
-- SELECT policyname, roles, cmd
-- FROM pg_policies
-- WHERE schemaname='public' AND tablename='brand_kit_fonts';
-- Expected: brand_kit_fonts_staff_select, authenticated, SELECT.
--
-- SELECT grantee, privilege_type
-- FROM information_schema.role_table_grants
-- WHERE table_schema='public'
--   AND table_name='brand_kit_fonts'
--   AND grantee IN ('anon', 'authenticated', 'service_role')
-- ORDER BY grantee, privilege_type;
-- Expected: authenticated has SELECT only; anon has none; service_role has the table privileges.
