-- ============================================================================
-- MIGRATION: DROP the retired Figma template tables
-- ============================================================================
--
-- APPLIED TO PROD 2026-07-20 (hand-run in the Supabase SQL Editor after the
-- plan-2026-07-20-003 retirement, PRs #408 + #411, merged and deployed).
--
-- Now landed as a post-baseline delta so CI fresh-replay drops these tables on
-- test schemas too — the baseline (supabase/baseline/0001_public_schema.sql)
-- still CREATEs all five, so without this delta the replayed test schema would
-- diverge from prod (tables present where prod has none). It previously lived in
-- supabase/prepared/ until the deploy gate was met (see prepared/README.md); the
-- ordering was load-bearing — a drop before deploy would have 500'd the then-live
-- readers, all of which #408/#411 removed. Idempotent (DROP … IF EXISTS), so a
-- replay against a baseline that lacks these tables is a harmless no-op.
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
