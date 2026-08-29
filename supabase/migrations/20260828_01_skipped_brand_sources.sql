-- The operator's decision to build a client without one of the optional brand sources.
--
-- ─── The block this exists to end ───
--
-- The build board's `complete` is `every row is done or not_applicable`, and the receipt — the
-- only surface that promotes a Master Lens to Definitive — renders only when it is true. A
-- `failed` website or Instagram read therefore blocks go-live PERMANENTLY, and the only affordance
-- on that row is "Try again", which re-runs the same read against the same source.
--
-- That is fine when the read failed for a reason a retry can fix. It is a dead end when the source
-- cannot be read at all: a LinkedIn profile in the website field answers every request with HTTP
-- 999, so the row is failed, the board is incomplete, and the client can never go live. Observed
-- live on a client blocked across six reads before anyone worked out that retrying was hopeless.
--
-- ─── Why a column on the workspace, and not a run row ───
--
-- The board derives each row from the table that OWNS its answer. A skip is not an outcome of an
-- ingest — nothing was ingested — it is a decision a named operator made about this workspace, so
-- the workspace owns it. Recording it as a synthetic `brand_kit_ingest_runs` row would put a
-- decision in a log of reads, need a `brand_kit_id` for a read that never happens, and make the
-- run history lie about what was attempted.
--
-- It is deliberately NOT a boolean per source: the set generalises to the next optional source
-- without another migration, and `<@` keeps it honest about which names are real.
--
-- ─── Reversible on purpose ───
--
-- A skip is one click, and so is undoing it. `not_applicable` is terminal for the BOARD, never for
-- the workspace: the row keeps a "Read it after all" affordance, and a later read that SUCCEEDS
-- outranks a stale skip in the board's own ordering. A one-way skip would be a smaller copy of the
-- trap this migration removes.

BEGIN;

ALTER TABLE public.client_workspaces
  ADD COLUMN IF NOT EXISTS skipped_brand_sources text[] NOT NULL DEFAULT '{}'::text[];

-- Only the two optional brand sources the board renders a row for. `<@` is containment, so the
-- empty default satisfies it and an unknown name is refused at the write rather than being
-- discovered as a row that silently never skips anything.
ALTER TABLE public.client_workspaces
  DROP CONSTRAINT IF EXISTS client_workspaces_skipped_brand_sources_check;

ALTER TABLE public.client_workspaces
  ADD CONSTRAINT client_workspaces_skipped_brand_sources_check
  CHECK (skipped_brand_sources <@ ARRAY['website', 'instagram']::text[]);

COMMENT ON COLUMN public.client_workspaces.skipped_brand_sources IS
  'Optional brand sources the operator chose to build without. Read by the onboarding board to '
  'render the row not_applicable so an unreadable source cannot block go-live. Written only by '
  'POST /api/clients/[workspaceId]/onboarding/skip.';

-- ─── The audit label ───
--
-- `client_workspace_audit_log.field` is a closed set, and the standing rule is not to buy a
-- migration merely to distinguish two triggers of the SAME event (see the note beside
-- `editorial_guideline_generated`). This is not that: skipping a brand source is a decision no
-- existing label describes, it thins the material every later step builds from, and `updated_by`
-- on the workspace cannot record it — the next write overwrites who did it.
ALTER TABLE public.client_workspace_audit_log
  DROP CONSTRAINT IF EXISTS client_workspace_audit_log_field_check;

ALTER TABLE public.client_workspace_audit_log
  ADD CONSTRAINT client_workspace_audit_log_field_check
  CHECK (field = ANY (ARRAY[
    'am_user_id',
    'editorial_owner_name',
    'next_refresh_due',
    'definitive_transition',
    'editorial_guideline_generated',
    'editorial_guideline_approved',
    'editorial_guideline_rolled_back',
    'claim_check_override',
    'name',
    'guideline_gate_override',
    'onboarding_source_skipped'
  ]::text[]));

COMMIT;
