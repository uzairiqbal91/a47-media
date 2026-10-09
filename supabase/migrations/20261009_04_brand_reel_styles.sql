-- ENG-1174 (A5) — reel styles learned from a brand's example reels (Andre, 9 Oct).
--
-- A person pastes links to reels they like (Instagram, TikTok, X) or uploads the files; the AI reads
-- each example's publisher layer (headline, boxes, placement, colour, shape, pacing — never the
-- footage's own text) and keeps what repeats as a recipe (`reel-style-recipe.ts`). A person confirms
-- a drawn sample before the style is used. Several per brand, one default; the three Phase 1
-- templates stay as built-in styles (`brand_kits.reel_template`), so a brand with no examples keeps
-- today's look.
--
-- Stored apart from carousel styles on purpose: `brand_kit_reference_sets` and the
-- `strip_unusable_style_references` trigger own the carousel selection, and a reel style must never
-- move it.
--
-- Service-role only; the API route re-checks the human.

BEGIN;

CREATE TABLE IF NOT EXISTS public.brand_reel_styles (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  name                text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  -- learning → ready (a sample can be checked) → confirmed (usable); failed when it could not be learned.
  status              text NOT NULL DEFAULT 'learning' CHECK (status IN ('learning', 'ready', 'confirmed', 'failed')),
  recipe              jsonb,
  -- One plain sentence of the recipe, for the person confirming it.
  description         text,
  -- [{kind: 'link'|'upload', url?, storage_path?, read?: {...}, error?}]
  examples            jsonb NOT NULL DEFAULT '[]'::jsonb,
  error               text,
  is_default          boolean NOT NULL DEFAULT false,
  cost_refs           jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  confirmed_by        uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  confirmed_at        timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  -- Only a confirmed style can be the default.
  CHECK (NOT is_default OR status = 'confirmed')
);

CREATE INDEX IF NOT EXISTS brand_reel_styles_workspace_idx ON public.brand_reel_styles (client_workspace_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS brand_reel_styles_one_default ON public.brand_reel_styles (client_workspace_id) WHERE is_default;

ALTER TABLE public.brand_reel_styles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.brand_reel_styles FROM anon, authenticated;

-- ENG-1175 — the learned style a reel was made in (null = a built-in template, named in `template`).
ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS style_id uuid REFERENCES public.brand_reel_styles(id) ON DELETE SET NULL;

COMMIT;
