-- ENG-793 — staff-only BytePlus real-person library.
-- One scanned person (group) and the photos BytePlus has accepted for that face.
-- Customers cannot read or write these rows. Service role writes after an is_staff check.

BEGIN;

CREATE TABLE IF NOT EXISTS public.byteplus_library_people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES public.publishers(id) ON DELETE CASCADE,
  byted_token text NOT NULL UNIQUE,
  group_id text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'failed')),
  result_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS byteplus_library_people_publisher_idx
  ON public.byteplus_library_people (publisher_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.byteplus_library_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES public.publishers(id) ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES public.byteplus_library_people(id) ON DELETE CASCADE,
  group_id text NOT NULL,
  source_path text NOT NULL,
  asset_type text NOT NULL CHECK (asset_type IN ('image', 'video', 'audio')),
  byteplus_asset_id text,
  status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'active', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (publisher_id, source_path)
);

CREATE INDEX IF NOT EXISTS byteplus_library_assets_person_idx
  ON public.byteplus_library_assets (person_id);

ALTER TABLE public.byteplus_library_people ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.byteplus_library_assets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS byteplus_library_people_staff_select ON public.byteplus_library_people;
CREATE POLICY byteplus_library_people_staff_select
  ON public.byteplus_library_people FOR SELECT TO authenticated
  USING (publisher_id = (SELECT auth.uid()) AND public.is_staff((SELECT auth.uid())));

DROP POLICY IF EXISTS byteplus_library_assets_staff_select ON public.byteplus_library_assets;
CREATE POLICY byteplus_library_assets_staff_select
  ON public.byteplus_library_assets FOR SELECT TO authenticated
  USING (publisher_id = (SELECT auth.uid()) AND public.is_staff((SELECT auth.uid())));

REVOKE ALL ON public.byteplus_library_people, public.byteplus_library_assets FROM PUBLIC;
REVOKE ALL ON public.byteplus_library_people, public.byteplus_library_assets FROM anon;
REVOKE ALL ON public.byteplus_library_people, public.byteplus_library_assets FROM authenticated;
GRANT SELECT ON public.byteplus_library_people, public.byteplus_library_assets TO authenticated;
GRANT ALL ON public.byteplus_library_people, public.byteplus_library_assets TO service_role;

COMMENT ON TABLE public.byteplus_library_people IS
  'ENG-793 one BytePlus face-scan group per staff member who passed the live scan.';
COMMENT ON TABLE public.byteplus_library_assets IS
  'ENG-793 a file BytePlus compared to that scanned face. Active rows are sent to Seedance as asset:// ids.';

COMMIT;
