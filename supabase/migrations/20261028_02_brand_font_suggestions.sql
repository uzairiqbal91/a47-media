-- ENG-1552 — "find my fonts": the last run's suggestions for a brand kit, one row per kit.
-- The run reads the brand's posts and reference pictures, crops headline and body text and ranks
-- the closest fonts it can use. Server-owned: written and read only through the service role
-- (the suggestions route checks staff), so no policies.

CREATE TABLE IF NOT EXISTS public.brand_font_suggestions (
  brand_kit_id         uuid PRIMARY KEY REFERENCES public.brand_kits(id) ON DELETE CASCADE,
  client_workspace_id  uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  status               text NOT NULL CHECK (status IN ('running', 'ready', 'failed')),
  error                text,
  pictures_read        integer NOT NULL DEFAULT 0 CHECK (pictures_read >= 0),
  -- { heading | body: { samples: [...], matches: [...] } | null }: storage paths, never signed URLs.
  result               jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_by           uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  started_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS brand_font_suggestions_workspace_idx
  ON public.brand_font_suggestions (client_workspace_id);

ALTER TABLE public.brand_font_suggestions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.brand_font_suggestions FROM anon, authenticated;
