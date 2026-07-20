-- ============================================================================
-- PREPARED MIGRATION: DROP the retired Figma template tables
-- ============================================================================
--
-- DO NOT RUN THIS FILE until the plan-2026-07-20-003 code (the branch
-- `feat/retire-figma-lens-templates`, stacked on PR #408) has MERGED and
-- DEPLOYED to production. Ordering is load-bearing: every reader of these
-- tables is deleted by that PR, but a drop run BEFORE the deploy would 500 the
-- still-live routes/components that read them. Run it only AFTER deploy.
--
-- Hand-run by the operator in the Supabase SQL Editor (repo convention: DDL
-- never runs via MCP, auto-migration, or CI replay). This file lives in
-- supabase/prepared/ so replay tooling never applies it (see prepared/README.md).
--
-- WHAT THIS DROPS (all Figma-template-engine-owned, zero code readers remain
-- after the PR):
--   * figma_templates          — read only by src/lib/figma/**, src/app/api/figma/**,
--                                 the FigmaSlideDisplay component, and the DELETED
--                                 /api/social-post/{generate,generate-template} routes
--                                 (U1 + U8). Every reader is removed by the PR.
--   * figma_template_layers     — same readers as figma_templates (child table).
--   * system_templates          — read only by src/lib/figma/** + /api/figma/** +
--                                 FigmaSlideDisplay + the DELETED /api/social-post/generate (U1 + U8).
--   * system_template_layers    — same readers as system_templates (child table).
--   * templates                 — read only by the DELETED src/lib/templates/getTemplatesForCarousel.ts (U2).
--
-- U8 GATE (satisfied): the four figma_*/system_* drops were conditional on U8
-- deleting EVERY /api/social-post/* route that reads them. U8 deleted all of
-- them (generate, generate-script, generate-template, brand-suggestions,
-- video-status), so no live route reads these tables.
--
-- NOT DROPPED (deliberate):
--   * user_templates            — KEPT. Still read/written by the LIVE workspace-cutover
--                                 cluster (src/lib/workspace/workspace-migration.ts:234,
--                                 cutover-verification.ts:34, /api/workspaces/migrate) — which
--                                 the PR did NOT retire (the provisioner + ae-templates route
--                                 use it). Drop only if that cluster is later retired.
--   * video_templates,
--     video_overlay_templates   — KEPT. The internal downloadable-video system (Video
--                                 Templates tab / VideoTemplateCatalog) uses these; untouched.
-- ============================================================================

BEGIN;

-- ── Pre-flight: no KEPT table may FK into, and no VIEW may select from, any
-- table being dropped. CASCADE below would silently take such a dependant with
-- it; abort loudly instead so nothing kept is dropped by surprise. ──
DO $$
DECLARE
  dropped text[] := ARRAY[
    'figma_templates',
    'figma_template_layers',
    'system_templates',
    'system_template_layers',
    'templates'
  ];
  offenders text;
BEGIN
  -- (1) Foreign keys from a table that is NOT being dropped, referencing one that IS.
  SELECT string_agg(format('%I.%I -> %I', n.nspname, c.relname, ref.relname), ', ')
    INTO offenders
  FROM pg_constraint con
  JOIN pg_class c   ON c.oid   = con.conrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_class ref ON ref.oid = con.confrelid
  WHERE con.contype = 'f'
    AND ref.relname = ANY(dropped)
    AND c.relname <> ALL(dropped);
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'ABORT: kept table(s) have a foreign key into a table being dropped: %', offenders;
  END IF;

  -- (2) Views AND materialized views (not themselves being dropped) that depend on a
  -- dropped table. CASCADE would silently drop such a dependant (matviews are relkind 'm').
  SELECT string_agg(DISTINCT v.relname, ', ')
    INTO offenders
  FROM pg_depend d
  JOIN pg_rewrite r ON r.oid = d.objid
  JOIN pg_class   v ON v.oid = r.ev_class
  JOIN pg_class   src ON src.oid = d.refobjid
  WHERE v.relkind IN ('v', 'm')
    AND src.relname = ANY(dropped)
    AND v.relname <> ALL(dropped);
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'ABORT: view(s)/matview(s) select from a table being dropped: %', offenders;
  END IF;
END $$;

-- ── Drops. Idempotent; CASCADE clears the intra-set FKs (layers -> parent) and
-- any RLS policies / indexes on these tables. Children first for clarity. ──
DROP TABLE IF EXISTS public.figma_template_layers CASCADE;   -- Figma engine (U1/U8)
DROP TABLE IF EXISTS public.figma_templates CASCADE;         -- Figma engine (U1/U8)
DROP TABLE IF EXISTS public.system_template_layers CASCADE;  -- Figma engine (U1/U8)
DROP TABLE IF EXISTS public.system_templates CASCADE;        -- Figma engine (U1/U8)
DROP TABLE IF EXISTS public.templates CASCADE;               -- carousel barrel (U2)

-- Orphaned trigger function: CASCADE drops the figma_templates_updated_at trigger but not its
-- function. Once its only table is gone the function is callerless — drop it too.
DROP FUNCTION IF EXISTS public.update_figma_templates_updated_at();

COMMIT;

-- After running: rename this file into supabase/migrations/ under a timestamped
-- name with an `APPLIED TO PROD <date>` header (per prepared/README.md), so the
-- replay tooling drops these tables on fresh builds too and test schemas do not
-- diverge from prod.
