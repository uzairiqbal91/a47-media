-- ENG-1141 — pricing step 2: record every vendor's real cost per action.
--
-- Two tables already hold vendor spend, and this keeps it that way:
--   * `ai_call_usage` — every OpenRouter call, with OpenRouter's own `cost_usd` (ENG-571).
--   * `workspace_cost_ledger` — every other vendor (BytePlus, Alibaba DashScope, Google, fal, Kling,
--     Higgsfield, Tavily, Apify, ILMU, compute). Until now only Apify, a few OpenRouter calls and
--     the reel compositor wrote here.
--
-- What was missing is WHICH ACTION a cost served. A row now names the run it was part of (`run_id`:
-- a `runs` row for a piece, an `editorial_routine_runs` row for a morning, or a research search's
-- own id), the plan item, and — on `ai_call_usage` — the user. `units` keeps the vendor's own usage
-- numbers (tokens, seconds, images, characters) and `basis` says where the dollar figure came from:
-- 'reported' (the vendor's usage or bill) or 'rate_table' (list price × quantity, from
-- `src/lib/costs/vendor-rates.ts`). Every figure includes the vendor's tax.
--
-- Additive only: new nullable columns and indexes. Rows written before this have `basis` NULL.
-- `workspace_cost_ledger.client_workspace_id` is already nullable: a Dashboard (B2C) action has no
-- client workspace, and `actor_user_id` names the user instead.
--
-- Readers that sum the ledger stay correct: the $2/day reel cap (`video-budget.ts`) reads only the
-- rows its reels name by (provider, external_id) plus the `reel_pick` / `reel_candidate_screen`
-- operations, and the Apify reconcile reads only `provider = 'apify'`.

BEGIN;

ALTER TABLE public.workspace_cost_ledger
  ADD COLUMN IF NOT EXISTS run_id uuid,
  ADD COLUMN IF NOT EXISTS plan_item_id uuid,
  ADD COLUMN IF NOT EXISTS units jsonb,
  ADD COLUMN IF NOT EXISTS basis text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'workspace_cost_ledger_basis_check'
  ) THEN
    ALTER TABLE public.workspace_cost_ledger
      ADD CONSTRAINT workspace_cost_ledger_basis_check CHECK (basis IS NULL OR basis IN ('reported', 'rate_table'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS workspace_cost_ledger_run_idx
  ON public.workspace_cost_ledger (run_id) WHERE run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS workspace_cost_ledger_plan_item_idx
  ON public.workspace_cost_ledger (plan_item_id) WHERE plan_item_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS workspace_cost_ledger_created_idx
  ON public.workspace_cost_ledger (created_at DESC);

ALTER TABLE public.ai_call_usage
  ADD COLUMN IF NOT EXISTS publisher_id uuid,
  ADD COLUMN IF NOT EXISTS run_id uuid,
  ADD COLUMN IF NOT EXISTS plan_item_id uuid;

CREATE INDEX IF NOT EXISTS ai_call_usage_run_idx
  ON public.ai_call_usage (run_id) WHERE run_id IS NOT NULL;
-- The weekly review reads model spend by agent task (`task_id` = `daily_plan_items.agent_task_id`).
CREATE INDEX IF NOT EXISTS ai_call_usage_task_idx
  ON public.ai_call_usage (task_id) WHERE task_id IS NOT NULL;

COMMENT ON COLUMN public.workspace_cost_ledger.basis IS
  'ENG-1141: where cost_usd came from — reported (vendor usage or bill) or rate_table (list price × quantity). Includes tax. NULL before ENG-1141.';
COMMENT ON COLUMN public.workspace_cost_ledger.units IS
  'ENG-1141: the vendor''s usage numbers behind cost_usd (tokens, seconds, images, characters, searches).';
COMMENT ON COLUMN public.workspace_cost_ledger.run_id IS
  'ENG-1141: the action this cost served — a runs row (a piece), an editorial_routine_runs row (a morning), or a research search''s own id.';

-- ── The staff report ──────────────────────────────────────────────────────────────────────────
-- Cost per action over a window: per piece type, per morning run, per research search, per account
-- read, and per vendor call. One row per (action, label) with the median, 90th percentile and total
-- in USD. OpenRouter is read from `ai_call_usage` only: the few OpenRouter calls the ledger also
-- holds (ENG-1041's reel calls) are the same requests, and counting both would double them.
--
-- The caller passes the legacy spec names that mean "carousel" and "graphic" so the SQL does not
-- keep its own copy of `CAROUSEL_FORMATS` / `GRAPHIC_SPEC_NAME`.
CREATE OR REPLACE FUNCTION public.staff_vendor_cost_report(
  p_since timestamptz,
  p_until timestamptz,
  p_carousel_specs text[],
  p_graphic_spec text,
  p_account_read_operations text[]
)
RETURNS TABLE (action text, label text, actions bigint, median_usd numeric, p90_usd numeric, total_usd numeric)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH costs AS (
    SELECT l.run_id, l.provider, l.operation AS job, l.cost_usd
    FROM workspace_cost_ledger l
    WHERE l.created_at >= p_since AND l.created_at < p_until AND l.provider <> 'openrouter'
    UNION ALL
    SELECT u.run_id, 'openrouter', coalesce(u.tag, u.label), u.cost_usd
    FROM ai_call_usage u
    WHERE u.created_at >= p_since AND u.created_at < p_until AND u.cost_usd IS NOT NULL
  ),
  per_run AS (
    SELECT c.run_id, sum(c.cost_usd) AS usd, bool_or(c.job LIKE 'research%') AS has_research
    FROM costs c
    WHERE c.run_id IS NOT NULL
    GROUP BY c.run_id
  ),
  classified AS (
    SELECT
      CASE
        WHEN r.id IS NOT NULL THEN 'piece'
        WHEN rr.id IS NOT NULL THEN 'morning_run'
        WHEN p.has_research THEN 'research_search'
      END AS action,
      CASE
        WHEN r.id IS NOT NULL THEN
          CASE
            WHEN coalesce(r.metadata->'format_intent'->>'modality', CASE WHEN fs.spec_name = p_graphic_spec THEN 'image' END) = 'image' THEN 'graphic'
            WHEN coalesce(r.metadata->'format_intent'->>'modality', CASE WHEN fs.spec_name = ANY(p_carousel_specs) THEN 'carousel' END) = 'carousel' THEN 'carousel'
            WHEN coalesce(r.metadata->'format_intent'->>'modality', lower(fs.format)) = 'audio' THEN 'audio'
            WHEN coalesce(r.metadata->'format_intent'->>'modality', lower(fs.format)) = 'text' THEN 'text'
            ELSE coalesce(r.metadata->'format_intent'->>'modality', lower(fs.format), 'other')
          END
        WHEN rr.id IS NOT NULL THEN 'morning'
        ELSE 'research'
      END AS label,
      p.usd
    FROM per_run p
    LEFT JOIN runs r ON r.id = p.run_id
    LEFT JOIN format_specs fs ON fs.id = r.format_spec_id
    LEFT JOIN editorial_routine_runs rr ON rr.id = p.run_id AND rr.kind = 'morning'
  ),
  samples AS (
    SELECT c.action, c.label, c.usd FROM classified c WHERE c.action IS NOT NULL
    UNION ALL
    SELECT 'account_read', l.operation, l.cost_usd
    FROM workspace_cost_ledger l
    WHERE l.created_at >= p_since AND l.created_at < p_until AND l.operation = ANY(p_account_read_operations)
    UNION ALL
    SELECT 'vendor_call', c.provider, c.cost_usd FROM costs c
  )
  SELECT
    s.action,
    s.label,
    count(*) AS actions,
    round(percentile_cont(0.5) WITHIN GROUP (ORDER BY s.usd)::numeric, 6) AS median_usd,
    round(percentile_cont(0.9) WITHIN GROUP (ORDER BY s.usd)::numeric, 6) AS p90_usd,
    round(sum(s.usd), 6) AS total_usd
  FROM samples s
  GROUP BY s.action, s.label
  ORDER BY s.action, s.label
$$;

REVOKE ALL ON FUNCTION public.staff_vendor_cost_report(timestamptz, timestamptz, text[], text, text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.staff_vendor_cost_report(timestamptz, timestamptz, text[], text, text[]) FROM anon;
REVOKE ALL ON FUNCTION public.staff_vendor_cost_report(timestamptz, timestamptz, text[], text, text[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.staff_vendor_cost_report(timestamptz, timestamptz, text[], text, text[]) TO service_role;

COMMIT;
