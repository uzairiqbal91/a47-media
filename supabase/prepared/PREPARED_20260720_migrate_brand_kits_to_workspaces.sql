-- #344 Stage 2 — DATA MIGRATION (PREPARED, hand-run, IRREVERSIBLE): move every legacy per-user
-- brand_kit into the user's PERSONAL workspace, then null publisher_id.
--
-- ─── DO NOT put this in supabase/migrations/ ───
-- It is data movement, not schema, and it is one-way. It lives here so nothing auto-applies it and the
-- fresh-replay harness never runs it. Run it BY HAND in the Supabase SQL Editor, ONCE, in this order:
--
--   1. Apply 20260720_client_workspaces_personal_flag.sql   (D1 — is_personal column + guard)
--   2. Merge the C2 code                                    (readers/writers are now service-role,
--                                                             workspace-first with a legacy fallback)
--   3. RUN THIS FILE                                        (provision personal workspaces + migrate
--                                                             kits + null publisher_id)
--   4. Apply 20260720_brand_kits_workspace_rls.sql          (Stage 3 — retire publisher_id RLS)
--
-- Reads keep working throughout: the resolver is workspace-first with a legacy fallback, so a kit is
-- resolved whether publisher_id is still set (steps 1-2) or nulled (after step 3).
--
-- This is the pure-SQL batch. Equivalent to running the TS provisioner
-- (provisionPersonalWorkspacesFor) then linking — both converge on the same end state (one is_personal
-- workspace per user + its kit linked + publisher_id NULL). Hand-run SQL has no JWT, so the
-- client_workspaces_block_client_writes trigger's service-role/no-JWT escape hatch lets these
-- is_personal + onboarding_status writes through.
--
-- Idempotent: re-running is safe (NOT EXISTS / IS NULL guards make every step a no-op the second time).

BEGIN;

-- 1. Provision a personal workspace for each user with a legacy kit who has none yet. Slug is derived
--    from the user id (unique by construction); lens is their definitive lens, else any current lens,
--    else NULL (tolerated — the kit still resolves; generation is separately gated).
INSERT INTO public.client_workspaces
  (name, slug, lens_id, created_by, agent_config, onboarding_status, is_personal)
SELECT
  COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(p.name), ''), 'Personal') || ' — Personal',
  'personal-' || left(replace(bk.publisher_id::text, '-', ''), 16),
  (SELECT l.id
     FROM public.lenses l
     JOIN public.lens_versions lv ON lv.lens_id = l.id
     WHERE l.publisher_id = bk.publisher_id
       AND l.archived_at IS NULL
       AND lv.is_current = true
     ORDER BY (lv.is_definitive IS TRUE) DESC, l.created_at ASC
     LIMIT 1),
  bk.publisher_id,
  '{}'::jsonb,
  'onboarded',
  true
FROM public.brand_kits bk
LEFT JOIN public.publishers p ON p.id = bk.publisher_id
WHERE bk.publisher_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.client_workspaces cw
    WHERE cw.created_by = bk.publisher_id AND cw.is_personal AND cw.archived_at IS NULL
  )
ON CONFLICT DO NOTHING;

-- 2. Link each legacy kit to the user's personal workspace — forward (brand_kits.client_workspace_id)
--    and reverse (client_workspaces.brand_kit_id), keeping BOTH directions consistent. publisher_id is
--    kept until step 3. The partial unique brand_kits_client_workspace_unique guarantees one kit per
--    workspace.
UPDATE public.brand_kits bk
SET client_workspace_id = cw.id
FROM public.client_workspaces cw
WHERE cw.created_by = bk.publisher_id
  AND cw.is_personal AND cw.archived_at IS NULL
  AND bk.publisher_id IS NOT NULL
  AND bk.client_workspace_id IS NULL;

UPDATE public.client_workspaces cw
SET brand_kit_id = bk.id
FROM public.brand_kits bk
WHERE bk.client_workspace_id = cw.id
  AND cw.is_personal
  AND cw.brand_kit_id IS NULL;

-- 3. Retire the per-user population: null publisher_id on every kit now attached to a workspace.
UPDATE public.brand_kits
SET publisher_id = NULL
WHERE publisher_id IS NOT NULL AND client_workspace_id IS NOT NULL;

COMMIT;

-- ─── Verify (expect all three to be 0 / consistent) ───
--   -- kits still on the legacy population (should trend to 0 as active users migrate; any stragglers
--   -- had no publisher/lens and are handled by the resolver's fallback):
--   SELECT count(*) FROM public.brand_kits WHERE publisher_id IS NOT NULL AND client_workspace_id IS NULL;
--   -- kits linked but publisher_id not yet nulled (should be 0 after this runs):
--   SELECT count(*) FROM public.brand_kits WHERE publisher_id IS NOT NULL AND client_workspace_id IS NOT NULL;
--   -- link directions consistent (should be 0 mismatches):
--   SELECT count(*) FROM public.brand_kits bk JOIN public.client_workspaces cw ON cw.brand_kit_id = bk.id
--     WHERE bk.client_workspace_id IS DISTINCT FROM cw.id;
