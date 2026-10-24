-- ENG-1540 — store a "Make it mine" round and its A–E style options.
--
-- One generation is one round. Each letter (A–E) is a variation; a redo writes a new version and
-- leaves the previous row untouched. Adopting a variation writes an ordinary
-- brand_kit_reference_sets row (image carousel) or brand_reel_styles row (video carousel, mixed
-- carousel, reel). The renderers keep reading those tables.
--
-- No billing table. `paid_by` records who pays. The charge columns on a variation point at the
-- existing usage ledger (kind `media`); they are not a second ledger.
--
-- Not applied by the agent that added this file. Staging and production are applied later.

BEGIN;

-- ─── One round ────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.brand_style_generations (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id   uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  brand_kit_id          uuid NOT NULL REFERENCES public.brand_kits(id) ON DELETE CASCADE,
  -- image carousel, video carousel, mixed carousel, reel.
  kind                  text NOT NULL CHECK (kind IN ('image_carousel', 'video_carousel', 'mixed_carousel', 'reel')),
  -- What the person asked for: reference, notes, topic. The screen reads this back with the round.
  inputs                jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(inputs) = 'object'),
  status                text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ready', 'failed')),
  -- Workflow DevKit run id. Not a Trigger.dev run.
  workflow_run_id       text CHECK (workflow_run_id IS NULL OR char_length(workflow_run_id) BETWEEN 1 AND 200),
  -- Who pays. The money itself stays in the usage ledger.
  paid_by               text NOT NULL CHECK (paid_by IN ('client', 'a47')),
  billing_publisher_id  uuid REFERENCES public.publishers(id) ON DELETE SET NULL,
  -- The same list as workspace_usage_events.a47_reason (A47PaysReason).
  a47_reason            text CHECK (a47_reason IS NULL OR a47_reason IN (
    'no_billing_account', 'test_workspace', 'staff_account', 'preview_workspace',
    'staff_confirmed', 'first_brand_setup', 'client_out_of_usage'
  )),
  created_by            uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  -- billing_publisher_id is history: it goes NULL when that account is deleted, so it is not required here.
  CHECK ((paid_by = 'client') = (a47_reason IS NULL))
);

CREATE INDEX IF NOT EXISTS brand_style_generations_workspace_idx
  ON public.brand_style_generations (client_workspace_id, created_at DESC);

-- A round's brand kit is its own workspace's brand kit.
CREATE OR REPLACE FUNCTION public.brand_style_generations_check_brand_kit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.brand_kits k
     WHERE k.id = NEW.brand_kit_id AND k.client_workspace_id = NEW.client_workspace_id
  ) THEN
    RAISE EXCEPTION 'a round''s brand kit must belong to its workspace'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS brand_style_generations_brand_kit ON public.brand_style_generations;
CREATE TRIGGER brand_style_generations_brand_kit
  BEFORE INSERT OR UPDATE OF brand_kit_id, client_workspace_id
  ON public.brand_style_generations
  FOR EACH ROW
  EXECUTE FUNCTION public.brand_style_generations_check_brand_kit();

REVOKE ALL ON FUNCTION public.brand_style_generations_check_brand_kit() FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.brand_style_generations IS
  'ENG-1540: one "Make it mine" round. Service role writes; staff or the workspace owner may read.';

-- ─── A–E options. A version row is never rewritten. ───────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.brand_style_variations (
  id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  generation_id              uuid NOT NULL REFERENCES public.brand_style_generations(id) ON DELETE CASCADE,
  letter                     text NOT NULL CHECK (letter IN ('A', 'B', 'C', 'D', 'E')),
  version                    integer NOT NULL CHECK (version >= 1),
  -- The version this redo started from. Version 1 has none.
  parent_variation_id        uuid REFERENCES public.brand_style_variations(id) ON DELETE RESTRICT,
  -- The plan: roles, zones, palette, fonts, mood, safe-zone version. Frozen after insert.
  spec                       jsonb NOT NULL CHECK (jsonb_typeof(spec) = 'object'),
  -- [{ "path": "...", "label": "cover" }, ...]. Frozen after insert.
  preview_paths              jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(preview_paths) = 'array'),
  pinned_feedback            text CHECK (pinned_feedback IS NULL OR char_length(pinned_feedback) <= 2000),
  -- Pointer into the existing usage ledger. Not a charge of its own. `settling` / `refunding` are the
  -- claim before the money moves, so a crash between the two is visible, never silently done.
  charge_status              text CHECK (charge_status IS NULL OR charge_status IN (
    'held', 'settling', 'settled', 'refunding', 'refunded', 'indeterminate'
  )),
  -- Who the hold is charged to, written BEFORE the deduct (the payer decision), then the charge
  -- result after it. A retry replays exactly this payer and never decides again.
  charge                     jsonb CHECK (charge IS NULL OR jsonb_typeof(charge) = 'object'),
  charge_cents               integer CHECK (charge_cents IS NULL OR charge_cents >= 0),
  charge_dedupe_key          text CHECK (charge_dedupe_key IS NULL OR char_length(charge_dedupe_key) BETWEEN 1 AND 300),
  adopted_reference_set_id   uuid REFERENCES public.brand_kit_reference_sets(id) ON DELETE SET NULL,
  adopted_reel_style_id      uuid REFERENCES public.brand_reel_styles(id) ON DELETE SET NULL,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now(),
  UNIQUE (generation_id, letter, version),
  CHECK ((version = 1) = (parent_variation_id IS NULL)),
  CHECK (num_nonnulls(adopted_reference_set_id, adopted_reel_style_id) <= 1)
);

CREATE INDEX IF NOT EXISTS brand_style_variations_generation_idx
  ON public.brand_style_variations (generation_id, letter, version);

COMMENT ON TABLE public.brand_style_variations IS
  'ENG-1540: one painted option (letter A–E, one version). spec and preview paths never change once written.';

-- Parent must be an earlier version of the same letter in the same round.
CREATE OR REPLACE FUNCTION public.brand_style_variations_check_lineage()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  parent public.brand_style_variations;
BEGIN
  IF NEW.parent_variation_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO parent FROM public.brand_style_variations WHERE id = NEW.parent_variation_id;
  IF parent.id IS NULL
     OR parent.generation_id <> NEW.generation_id
     OR parent.letter <> NEW.letter
     OR parent.version >= NEW.version THEN
    RAISE EXCEPTION 'style variation parent must be an earlier version of the same letter'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.brand_style_variations_freeze_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.generation_id IS DISTINCT FROM OLD.generation_id
     OR NEW.letter IS DISTINCT FROM OLD.letter
     OR NEW.version IS DISTINCT FROM OLD.version
     OR NEW.parent_variation_id IS DISTINCT FROM OLD.parent_variation_id
     OR NEW.spec IS DISTINCT FROM OLD.spec
     OR NEW.preview_paths IS DISTINCT FROM OLD.preview_paths
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a style variation version cannot be changed once written'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS brand_style_variations_lineage ON public.brand_style_variations;
CREATE TRIGGER brand_style_variations_lineage
  BEFORE INSERT OR UPDATE OF parent_variation_id, generation_id, letter, version
  ON public.brand_style_variations
  FOR EACH ROW
  EXECUTE FUNCTION public.brand_style_variations_check_lineage();

DROP TRIGGER IF EXISTS brand_style_variations_freeze ON public.brand_style_variations;
CREATE TRIGGER brand_style_variations_freeze
  BEFORE UPDATE ON public.brand_style_variations
  FOR EACH ROW
  EXECUTE FUNCTION public.brand_style_variations_freeze_version();

REVOKE ALL ON FUNCTION public.brand_style_variations_check_lineage() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.brand_style_variations_freeze_version() FROM PUBLIC, anon, authenticated;

-- An adopted set belongs to the round's own workspace. Never a cross-tenant link.
CREATE OR REPLACE FUNCTION public.brand_style_variations_check_adoption()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  round_workspace uuid;
BEGIN
  IF NEW.adopted_reference_set_id IS NULL AND NEW.adopted_reel_style_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT g.client_workspace_id INTO round_workspace
    FROM public.brand_style_generations g WHERE g.id = NEW.generation_id;
  IF NEW.adopted_reference_set_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.brand_kit_reference_sets s
     WHERE s.id = NEW.adopted_reference_set_id AND s.client_workspace_id = round_workspace
  ) THEN
    RAISE EXCEPTION 'an adopted reference set must belong to the round''s workspace'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.adopted_reel_style_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.brand_reel_styles r
     WHERE r.id = NEW.adopted_reel_style_id AND r.client_workspace_id = round_workspace
  ) THEN
    RAISE EXCEPTION 'an adopted video kit must belong to the round''s workspace'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS brand_style_variations_adoption ON public.brand_style_variations;
CREATE TRIGGER brand_style_variations_adoption
  BEFORE INSERT OR UPDATE OF adopted_reference_set_id, adopted_reel_style_id
  ON public.brand_style_variations
  FOR EACH ROW
  EXECUTE FUNCTION public.brand_style_variations_check_adoption();

REVOKE ALL ON FUNCTION public.brand_style_variations_check_adoption() FROM PUBLIC, anon, authenticated;

-- ─── Adopted rows the renderers already read ──────────────────────────────────────────────

-- The original check was declared inline, so drop whichever constraint guards `origin`.
DO $$
DECLARE
  existing text;
BEGIN
  SELECT c.conname INTO existing
    FROM pg_constraint c
   WHERE c.conrelid = 'public.brand_kit_reference_sets'::regclass
     AND c.contype = 'c'
     AND pg_get_constraintdef(c.oid) ILIKE '%origin%'
     AND pg_get_constraintdef(c.oid) ILIKE '%upload%';
  IF existing IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.brand_kit_reference_sets DROP CONSTRAINT %I', existing);
  END IF;
END $$;

ALTER TABLE public.brand_kit_reference_sets
  ADD CONSTRAINT brand_kit_reference_sets_origin_check
  CHECK (origin IN ('upload', 'instagram_post', 'instagram_carousel', 'generated'));

ALTER TABLE public.brand_kit_reference_sets
  ADD COLUMN IF NOT EXISTS topic_tags text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS generated_variation_id uuid REFERENCES public.brand_style_variations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS style_profile jsonb;

COMMENT ON COLUMN public.brand_kit_reference_sets.style_profile IS
  'ENG-1540: cached carousel style profile for a generated set. The matcher reads it; a rename does not clear it.';

ALTER TABLE public.brand_reel_styles
  DROP CONSTRAINT IF EXISTS brand_reel_styles_origin_check;

ALTER TABLE public.brand_reel_styles
  ADD CONSTRAINT brand_reel_styles_origin_check
  CHECK (origin IS NULL OR origin IN ('preset', 'learned', 'template_image', 'chat_reference', 'generated'));

ALTER TABLE public.brand_reel_styles
  ADD COLUMN IF NOT EXISTS topic_tags text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS generated_variation_id uuid REFERENCES public.brand_style_variations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS style_profile jsonb;

COMMENT ON COLUMN public.brand_reel_styles.style_profile IS
  'ENG-1540: cached style profile for a generated video set or reel. The kit column stays the recipe the renderer reads.';

-- A set that came from a variation came from a round in its own workspace.
CREATE OR REPLACE FUNCTION public.brand_style_sets_check_generated_variation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.generated_variation_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM public.brand_style_variations v
      JOIN public.brand_style_generations g ON g.id = v.generation_id
     WHERE v.id = NEW.generated_variation_id
       AND g.client_workspace_id = NEW.client_workspace_id
  ) THEN
    RAISE EXCEPTION 'a generated set must come from a round in its own workspace'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS brand_kit_reference_sets_generated_variation ON public.brand_kit_reference_sets;
CREATE TRIGGER brand_kit_reference_sets_generated_variation
  BEFORE INSERT OR UPDATE OF generated_variation_id, client_workspace_id
  ON public.brand_kit_reference_sets
  FOR EACH ROW
  EXECUTE FUNCTION public.brand_style_sets_check_generated_variation();

DROP TRIGGER IF EXISTS brand_reel_styles_generated_variation ON public.brand_reel_styles;
CREATE TRIGGER brand_reel_styles_generated_variation
  BEFORE INSERT OR UPDATE OF generated_variation_id, client_workspace_id
  ON public.brand_reel_styles
  FOR EACH ROW
  EXECUTE FUNCTION public.brand_style_sets_check_generated_variation();

REVOKE ALL ON FUNCTION public.brand_style_sets_check_generated_variation() FROM PUBLIC, anon, authenticated;

-- ─── Gallery + matcher: every carousel set and every video kit, one list ─────────────────

CREATE OR REPLACE VIEW public.brand_style_sets
WITH (security_invoker = true) AS
SELECT
  s.id,
  s.client_workspace_id,
  s.brand_kit_id,
  'carousel'::text AS medium,
  COALESCE(g.kind, 'image_carousel') AS kind,
  s.name,
  s.origin,
  s.topic_tags,
  s.generated_variation_id,
  s.style_profile,
  NULL::text AS format,
  -- A carousel reference set has no learning state: it is usable once it exists.
  NULL::text AS status,
  s.created_at,
  s.updated_at
FROM public.brand_kit_reference_sets s
LEFT JOIN public.brand_style_variations v ON v.id = s.generated_variation_id
LEFT JOIN public.brand_style_generations g ON g.id = v.generation_id
UNION ALL
SELECT
  r.id,
  r.client_workspace_id,
  -- A video kit has no brand kit column; a workspace has one brand kit.
  COALESCE(g.brand_kit_id, bk.id) AS brand_kit_id,
  'video'::text AS medium,
  COALESCE(g.kind, CASE WHEN r.format = 'reel' THEN 'reel' ELSE 'video_carousel' END) AS kind,
  r.name,
  COALESCE(r.origin, 'learned') AS origin,
  r.topic_tags,
  r.generated_variation_id,
  r.style_profile,
  r.format,
  -- learning / ready / confirmed / failed. The matcher skips a kit that is not usable yet.
  r.status,
  r.created_at,
  r.updated_at
FROM public.brand_reel_styles r
LEFT JOIN public.brand_style_variations v ON v.id = r.generated_variation_id
LEFT JOIN public.brand_style_generations g ON g.id = v.generation_id
LEFT JOIN public.brand_kits bk ON bk.client_workspace_id = r.client_workspace_id
WHERE (
  r.kit IS NOT NULL
  AND (r.origin IS DISTINCT FROM 'chat_reference' OR r.status = 'confirmed')
) OR r.origin = 'generated';

COMMENT ON VIEW public.brand_style_sets IS
  'ENG-1540: one brand''s carousel reference sets and video kits, for the gallery and the matcher. security_invoker: the caller''s own row security applies.';

-- ─── RLS. Reads: workspace owner or staff. Writes: service role, as reference sets are. ──

ALTER TABLE public.brand_style_generations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.brand_style_variations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS brand_style_generations_select ON public.brand_style_generations;
CREATE POLICY brand_style_generations_select
  ON public.brand_style_generations FOR SELECT TO authenticated
  USING (
    public.is_staff(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.client_workspaces w
      WHERE w.id = brand_style_generations.client_workspace_id
        AND w.created_by = auth.uid()
    )
  );

DROP POLICY IF EXISTS brand_style_variations_select ON public.brand_style_variations;
CREATE POLICY brand_style_variations_select
  ON public.brand_style_variations FOR SELECT TO authenticated
  USING (
    public.is_staff(auth.uid())
    OR EXISTS (
      SELECT 1
        FROM public.brand_style_generations g
        JOIN public.client_workspaces w ON w.id = g.client_workspace_id
       WHERE g.id = brand_style_variations.generation_id
         AND w.created_by = auth.uid()
    )
  );

REVOKE ALL ON public.brand_style_generations FROM anon, authenticated;
REVOKE ALL ON public.brand_style_variations FROM anon, authenticated;
GRANT SELECT ON public.brand_style_generations TO authenticated;
GRANT SELECT ON public.brand_style_variations TO authenticated;

REVOKE ALL ON public.brand_style_sets FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.brand_style_sets TO service_role;
GRANT ALL ON public.brand_style_generations TO service_role;
GRANT ALL ON public.brand_style_variations TO service_role;

COMMIT;
