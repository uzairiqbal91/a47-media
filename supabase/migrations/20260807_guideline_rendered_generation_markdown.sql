-- U16 (ENG-258 · R46, KD19, KTD19) · The editorial guideline's GENERATION VIEW column.
--
-- ─── NOT APPLIED — hand-run against prod BEFORE THIS PR MERGES ───
--
-- "Before deploy" here means BEFORE MERGE: pushing to main auto-deploys, so there is no window
-- between the two. Apply this file, run the probe below, and only then merge.
--
-- The U16 code both WRITES this column (every approval's CAS UPDATE now includes
-- `rendered_generation_markdown`) and READS it (`loadApprovedEditorialGuideline`'s select names
-- it). Deploying the code first means:
--   * every approval 400s (PostgREST rejects an UPDATE naming an unknown column), and
--   * the brand-identity loader's select 400s, so EVERY chat-path brand document for an
--     approved-guideline workspace silently loses its editorial guideline (the loader returns
--     null through `loadBrandIdentity`'s never-throw catch).
-- Applying first is inert against currently-deployed code: the column is nullable with no
-- default, nothing deployed selects it, and every existing INSERT/UPDATE keeps working.
--
-- To apply (same invocation as the sibling migrations):
--
--   set -a; . ./.env.local; set +a
--   /opt/homebrew/opt/postgresql@17/bin/psql -v ON_ERROR_STOP=1 "$SUPABASE_DB_URL" \
--     -f supabase/migrations/20260807_guideline_rendered_generation_markdown.sql
--
-- Header-trust note (the 20260806/20260807 lens-migration lesson): a header records an intention
-- at the moment of writing; information_schema records what is deployed. Run the probe at the
-- bottom of this file before believing either claim.
--
-- ─── What the column is ───
--
-- `rendered_markdown` is the approval-time snapshot of the FULL guideline (~117 fields across 23
-- spec entries) — correct for the export endpoint and human surfaces, wrong for generation: its §6
-- voice/style entries (e.g. `max_sentence_length`, default 30) contradict the lens constraints
-- block (house default 20 words) inside one system prompt. Voice guidance reaches the agent
-- through the LENS only (R46).
--
-- `rendered_generation_markdown` is a SECOND approval-time snapshot (KTD19): the same
-- `json_payload`, the same renderer, the spec filtered to the twelve asserted business rules
-- (`GENERATION_VIEW_FIELD_KEYS` in `src/lib/clients/editorial-guideline-generation-view.ts` —
-- banned beats, ignore regions, sourcing policies, commercial/political guardrails, review lists,
-- red lines, competitors). Both snapshots are written by the SAME approval CAS UPDATE in
-- `approveCurrentVersion`, so they can never describe different payload versions.
--
-- NULL means "approved before U16 shipped" — `loadApprovedEditorialGuideline` falls back to
-- `rendered_markdown` for those rows (the compatibility path); the next re-approval writes the
-- view. No backfill: pre-existing approvals keep serving exactly what they serve today until a
-- human re-approves, which is the same publish gate every guideline edit already goes through.
--
-- ─── Guard-trigger check (the #517 lesson: a new server-managed column needs any
--     column-enumerating BEFORE-UPDATE guard widened in the same migration) ───
--
-- Checked 2026-08-07 against supabase/migrations/*.sql + supabase/baseline/0001_public_schema.sql:
-- `editorial_guideline_versions` carries exactly ONE trigger,
-- `trg_set_editorial_guideline_version_updated_at` (BEFORE UPDATE, stamps `updated_at := now()`),
-- which enumerates no columns — nothing to widen. Unlike `lens_versions`, this table has NO
-- server-managed-columns guard function to CREATE OR REPLACE. The write control here is RLS:
-- the table is RLS-enabled with a single policy ("Staff can manage editorial_guideline_versions",
-- TO authenticated, USING/WITH CHECK is_staff(auth.uid())), and every application writer runs as
-- service_role via `createStaffWorkspaceSession`. The new column is protected exactly as strongly
-- as `rendered_markdown` — the existing approval snapshot it sits beside — which is the correct
-- symmetry: a staff user who can already move the agent-facing `rendered_markdown` gains no new
-- capability from this column. If a client-write guard is ever added to this table, BOTH rendered
-- columns belong in it together.

BEGIN;

ALTER TABLE public.editorial_guideline_versions
  -- Nullable, no default: NULL = "approved before the generation view existed", which is the
  -- discriminant the loader keys its fallback on. A default ('' or a rendered value) would
  -- destroy that signal and either blank out or misrepresent every pre-existing approval.
  ADD COLUMN IF NOT EXISTS rendered_generation_markdown text;

COMMENT ON COLUMN public.editorial_guideline_versions.rendered_generation_markdown IS
  'U16 (ENG-258 · R46/KTD19): approval-time snapshot of the guideline''s twelve asserted business rules (GENERATION_VIEW_FIELD_KEYS), written by approveCurrentVersion in the same CAS UPDATE as rendered_markdown. The chat agent''s brand document prefers this over rendered_markdown; NULL = pre-U16 approval (loader falls back to the full render).';

COMMIT;

-- ─── Verify on production by READING it, not by trusting the apply ───
--
--   -- the column exists, is nullable text, and has no default
--   SELECT column_name, data_type, is_nullable, column_default
--     FROM information_schema.columns
--    WHERE table_schema = 'public'
--      AND table_name   = 'editorial_guideline_versions'
--      AND column_name  = 'rendered_generation_markdown';
--   -- expect exactly one row: (rendered_generation_markdown, text, YES, NULL)
--
--   -- every pre-existing approval fell back-compatible: NULL everywhere until the next approval
--   SELECT count(*) AS total,
--          count(*) FILTER (WHERE rendered_generation_markdown IS NOT NULL) AS with_generation_view
--     FROM public.editorial_guideline_versions;
--   -- expect with_generation_view = 0 immediately after apply (no backfill by design)
--
--   -- the trigger inventory is still just the updated_at stamper (guard-check assumption holds)
--   SELECT tgname FROM pg_trigger
--    WHERE tgrelid = 'public.editorial_guideline_versions'::regclass AND NOT tgisinternal;
--   -- expect exactly: trg_set_editorial_guideline_version_updated_at
--
-- ─── Rollback ───
--
-- Safe any time before the U16 code deploys; after it deploys, dropping the column re-creates the
-- two 400s described at the top (roll the code back first):
--
--   ALTER TABLE public.editorial_guideline_versions
--     DROP COLUMN IF EXISTS rendered_generation_markdown;
