-- ENG-956: block one email from Mission Control without mapping every coworker.
-- A blocked address loses exact allowlist rows and ENG-954 domain inherit. Staff still skip this table.

CREATE TABLE IF NOT EXISTS public.external_workspace_allowlist_block (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (email = LOWER(TRIM(email))),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users(id),
  notes text,
  UNIQUE(email)
);

CREATE INDEX IF NOT EXISTS idx_external_workspace_allowlist_block_email
  ON public.external_workspace_allowlist_block(email);

ALTER TABLE public.external_workspace_allowlist_block ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS external_workspace_allowlist_block_staff_all
  ON public.external_workspace_allowlist_block;

CREATE POLICY external_workspace_allowlist_block_staff_all
  ON public.external_workspace_allowlist_block
  FOR ALL
  TO authenticated
  USING (is_staff(auth.uid()))
  WITH CHECK (is_staff(auth.uid()));

COMMENT ON TABLE public.external_workspace_allowlist_block IS
  'ENG-956. Exact emails that must not get Mission Control via the allowlist or same-company inherit. One row per person. Does not delete that person''s allowlist mapping — coworkers on the domain still see the client. Staff bypass. Service-role CRUD for v1 (no admin UI yet).';
