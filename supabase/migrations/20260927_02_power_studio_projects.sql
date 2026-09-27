-- ENG-826 Phase B2 — Power Studio saved projects.
--
-- COMMENT (API vs client RLS): App writes go through Next.js
-- `/api/power-studio/projects` (user JWT via createClient + publisher_id filter),
-- same pattern as retired Story Studio project/episode routes — not browser
-- PostgREST PATCH. RLS still enforces owner CRUD as defense in depth.
-- Do NOT write Power Studio rows into story_*.
--
-- Apply on staging (tizwxetsanhgrwuzldim) only via the staging-bound PR path.
-- This file is the draft; agents must not apply DDL from cloud sessions.

BEGIN;

CREATE TABLE IF NOT EXISTS public.power_studio_projects (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id  uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  -- Template key for Phase A (e.g. 'ugc_ad'); nullable for blank canvases.
  template_id   text CHECK (template_id IS NULL OR char_length(template_id) BETWEEN 1 AND 64),
  -- Versioned React Flow graph: { version, nodes, edges }. Cap ~512KB.
  graph_state   jsonb NOT NULL DEFAULT '{"version":1,"nodes":[],"edges":[]}'::jsonb
                  CHECK (pg_column_size(graph_state) < 524288),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, publisher_id)
);

CREATE INDEX IF NOT EXISTS idx_power_studio_projects_publisher
  ON public.power_studio_projects (publisher_id, updated_at DESC);

DROP TRIGGER IF EXISTS power_studio_projects_updated_at ON public.power_studio_projects;
CREATE TRIGGER power_studio_projects_updated_at
  BEFORE UPDATE ON public.power_studio_projects
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.power_studio_projects ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS power_studio_projects_select ON public.power_studio_projects;
CREATE POLICY power_studio_projects_select ON public.power_studio_projects
  FOR SELECT USING (auth.uid() = publisher_id);

DROP POLICY IF EXISTS power_studio_projects_insert ON public.power_studio_projects;
CREATE POLICY power_studio_projects_insert ON public.power_studio_projects
  FOR INSERT WITH CHECK (auth.uid() = publisher_id);

DROP POLICY IF EXISTS power_studio_projects_update ON public.power_studio_projects;
CREATE POLICY power_studio_projects_update ON public.power_studio_projects
  FOR UPDATE USING (auth.uid() = publisher_id) WITH CHECK (auth.uid() = publisher_id);

DROP POLICY IF EXISTS power_studio_projects_delete ON public.power_studio_projects;
CREATE POLICY power_studio_projects_delete ON public.power_studio_projects
  FOR DELETE USING (auth.uid() = publisher_id);

-- Default privileges still grant anon/authenticated CRUD without TRUNCATE.
-- Drop anon entirely; keep authenticated CRUD for the user-JWT API path.
REVOKE ALL ON public.power_studio_projects FROM PUBLIC;
REVOKE ALL ON public.power_studio_projects FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.power_studio_projects TO authenticated;
GRANT ALL ON public.power_studio_projects TO service_role;

COMMENT ON TABLE public.power_studio_projects IS
  'ENG-826 Power Studio canvases. Owner-scoped by publisher_id; graph_state holds versioned nodes/edges. Writes via /api/power-studio/projects.';

COMMENT ON COLUMN public.power_studio_projects.graph_state IS
  'JSONB {version,nodes,edges}. App enforces ~512KB; DB CHECK pg_column_size < 524288.';

COMMIT;

-- Verify (staging only — do not apply from agents):
--   SELECT to_regclass('public.power_studio_projects');
--   SELECT polname FROM pg_policy WHERE polrelid = 'public.power_studio_projects'::regclass;
--   SELECT indexname FROM pg_indexes WHERE tablename = 'power_studio_projects';
