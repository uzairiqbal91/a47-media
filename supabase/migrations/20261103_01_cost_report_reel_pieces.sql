-- ENG-1806 — the staff cost report counts a video piece's costs.
--
-- Production, 25 Oct–1 Nov: 30 video pieces, and only 1 had any cost on its run. A reel's run is made
-- with its content output at the END (`create-reel-output.ts`), after every vendor call it paid for, so
-- none of those rows can carry it: a morning reel's rows name the plan item, a chat reel's name nothing.
-- But every reel keeps its own list of what it spent, `editorial_reels.cost_refs`
-- ([{provider, external_id, cost_usd}]), and each entry is a row of the vendor ledger (`external_id`)
-- or, for OpenRouter, of `ai_call_usage` (`request_id`): 200/201 matched on production, 3 Nov.
--
-- So a cost row with no run takes the run of the reel that lists it. Nothing else changes: a row that
-- has a run keeps it, every row still counts once under `vendor_call`, and the OpenRouter rows are
-- still read from `ai_call_usage` only. Read-only staff report: no billing table is written or read
-- beyond what it read before.
--
-- Confirmed in the same check (no change needed): the BytePlus / fal / DashScope / Google video rows
-- with no run, task, plan item or workspace are dashboard AI videos — every one names its
-- `ai_video_generations` row (`external_id` = its id or `external_task_id`).

BEGIN;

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
  WITH reel_refs AS (
    -- Each cost a reel lists, with the run of the piece it became (the first reel, should two list one).
    SELECT DISTINCT ON (ref->>'provider', ref->>'external_id') ref->>'provider' AS provider, ref->>'external_id' AS external_id, co.run_id
    FROM editorial_reels er
    JOIN content_outputs co ON co.id = er.content_output_id
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(er.cost_refs) = 'array' THEN er.cost_refs ELSE '[]'::jsonb END
    ) ref
    WHERE co.run_id IS NOT NULL AND coalesce(ref->>'external_id', '') <> '' AND coalesce(ref->>'provider', '') <> ''
    ORDER BY ref->>'provider', ref->>'external_id', er.created_at
  ),
  costs AS (
    SELECT coalesce(l.run_id, rr.run_id) AS run_id, l.provider, l.operation AS job, l.cost_usd
    FROM workspace_cost_ledger l
    -- By provider AND id (the ledger's own unique key): a placeholder id one vendor uses never matches another's.
    LEFT JOIN reel_refs rr ON l.run_id IS NULL AND rr.provider = l.provider AND rr.external_id = l.external_id
    WHERE l.created_at >= p_since AND l.created_at < p_until AND l.provider <> 'openrouter'
    UNION ALL
    SELECT coalesce(u.run_id, rr.run_id), 'openrouter', coalesce(u.tag, u.label), u.cost_usd
    FROM ai_call_usage u
    LEFT JOIN reel_refs rr ON u.run_id IS NULL AND rr.provider = 'openrouter' AND rr.external_id = u.request_id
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
