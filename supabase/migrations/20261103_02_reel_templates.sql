-- ENG-1854 — the reel template gallery.
--
-- `reel_templates`: templates the A47 team made from one example reel (ENG-1855). They are shared:
-- any brand can use one, in its own colours, fonts and logo. The six ready-made templates live in code
-- (`src/lib/clip-reel/reel-template-presets.ts`), not here. Staff-only, through server routes: no
-- client role can read or write the table.
--
-- `brand_reel_styles.template_ref`: a brand's copy of a template remembers where it came from
-- (`template:<preset id>` or `template:<uuid>`), with origin 'template'. The copy is a normal video
-- style: its own kit, topic tags and default flag, so the reel renderers and story matching read it as
-- they read every other style.

BEGIN;

CREATE TABLE IF NOT EXISTS public.reel_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  kit jsonb NOT NULL,
  description text CHECK (description IS NULL OR char_length(description) <= 600),
  -- The example it was learned from, and what the reader left out or we built ourselves.
  source_url text CHECK (source_url IS NULL OR char_length(source_url) <= 500),
  left_out text[] NOT NULL DEFAULT '{}',
  made_by_us text[] NOT NULL DEFAULT '{}',
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_in uuid REFERENCES public.client_workspaces(id) ON DELETE SET NULL,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS reel_templates_live_idx ON public.reel_templates (created_at DESC) WHERE archived_at IS NULL;

ALTER TABLE public.reel_templates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.reel_templates FROM anon, authenticated;

ALTER TABLE public.brand_reel_styles
  ADD COLUMN IF NOT EXISTS template_ref text CHECK (template_ref IS NULL OR template_ref ~ '^template:[a-z0-9_-]{1,64}$');

ALTER TABLE public.brand_reel_styles
  DROP CONSTRAINT IF EXISTS brand_reel_styles_origin_check;

ALTER TABLE public.brand_reel_styles
  ADD CONSTRAINT brand_reel_styles_origin_check
  CHECK (origin IS NULL OR origin IN ('preset', 'learned', 'template_image', 'chat_reference', 'generated', 'template'));

COMMENT ON TABLE public.reel_templates IS
  'ENG-1854: reel templates made from one example reel, shared across brands. Ready-made ones are in code.';
COMMENT ON COLUMN public.brand_reel_styles.template_ref IS
  'ENG-1854: the template this brand style was copied from (template:<preset id> or template:<uuid>).';

COMMIT;
