-- ENG-571 — the usage meter: one row per model call, written by the runtime.
--
-- Until now the platform recorded tokens for exactly one of its ~30 model jobs (the agent chat, on
-- `agent_task_events.metadata`), cost for none, and latency for none. The shared OpenRouter caller
-- sees model, usage and wall-clock on every request and threw them away. This table is where they
-- land, so a model swap can be judged on what production actually does rather than on a bench.
--
-- ── What a row is ──
-- One ATTEMPT of one request to OpenRouter (or a direct-provider call that opts in). A retried
-- request produces one row per attempt, `attempt` counting from 1, so a timeout that is then
-- retried shows up as a failure AND a success rather than being hidden inside the success.
--
-- `label` is the helper that made the call ('chat', 'stream', 'agent', 'embeddings', 'image', …).
-- `tag` is the JOB the caller says it was doing ('writer.article', 'judge.red-line', …) — the
-- dimension the assessment is cut on. Nullable because a caller that has not been tagged is still
-- worth recording.
--
-- `cost_usd` is OpenRouter's own figure (`usage.cost`, returned when the request carries
-- `usage: { include: true }`), NOT a price-list estimate. Null when the gateway did not report one.
--
-- ── Access ──
-- Written with the service role from server code only. RLS is enabled with NO policies: nothing
-- user-facing reads this table, and the service role bypasses RLS. Grants deliberately exclude
-- `anon` and `authenticated`.

BEGIN;

CREATE TABLE IF NOT EXISTS public.ai_call_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- 'production' | 'preview' | 'development' | 'script' — from VERCEL_ENV, so a local bake-off run
  -- never pollutes the production baseline.
  env text NOT NULL DEFAULT 'unknown',
  label text NOT NULL,
  tag text,
  requested_model text NOT NULL,
  returned_model text,
  status text NOT NULL CHECK (status IN ('ok', 'error')),
  http_status integer,
  error_message text,
  duration_ms integer NOT NULL,
  -- Time to first streamed byte. Null for non-streaming calls.
  ttft_ms integer,
  attempt integer NOT NULL DEFAULT 1,
  streamed boolean NOT NULL DEFAULT false,
  prompt_tokens integer,
  completion_tokens integer,
  reasoning_tokens integer,
  cached_tokens integer,
  cost_usd numeric(12, 6),
  finish_reason text,
  -- OpenRouter's generation id, for cross-checking against its own activity export.
  request_id text,
  workspace_id uuid,
  task_id uuid
);

CREATE INDEX IF NOT EXISTS ai_call_usage_created_at_idx
  ON public.ai_call_usage (created_at DESC);
CREATE INDEX IF NOT EXISTS ai_call_usage_model_created_idx
  ON public.ai_call_usage (requested_model, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_call_usage_tag_created_idx
  ON public.ai_call_usage (tag, created_at DESC);

ALTER TABLE public.ai_call_usage ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.ai_call_usage FROM anon, authenticated;
GRANT SELECT, INSERT ON public.ai_call_usage TO service_role;

COMMENT ON TABLE public.ai_call_usage IS
  'ENG-571: one row per model-call attempt (model, tokens, OpenRouter cost, latency). Service-role only.';

COMMIT;
