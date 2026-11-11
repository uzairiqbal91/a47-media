-- ENG-2034 — a watch_video answer kept for 24 hours, so an MCP host that stops waiting can still get it.
--
-- An AI app (Claude, ChatGPT) waits about 60 seconds for a tool. A long watch runs longer, finishes,
-- and is charged, but nobody received the answer. Now the MCP watch is one row here: the call waits a
-- short while, then answers with the row id, and `get_watch_result` reads the row when it is done.
--
-- `request_key` is a hash of the workspace, the person, the video, the focus and the brand check,
-- plus the hour. The same request again in that hour finds the running or finished row and is never
-- charged again (the row id is the charge's dedupe id). A failed or lost row frees the key, so a
-- retry starts a new watch with a new charge.
--
-- `expires_at` is 24 hours after the start. Reads refuse an expired row. The daily
-- chat-attachments-cleanup cron and every new MCP watch delete expired rows.
--
-- Service role only: no anon or signed-in access. Applied on the STAGING database only.

BEGIN;

CREATE TABLE IF NOT EXISTS public.mcp_watch_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.client_workspaces (id) ON DELETE CASCADE,
  publisher_id uuid NOT NULL REFERENCES public.publishers (id) ON DELETE CASCADE,
  request_key text NOT NULL CHECK (char_length(request_key) = 64),
  state text NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'succeeded', 'failed', 'lost')),
  result jsonb,
  error text CHECK (error IS NULL OR char_length(error) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  CONSTRAINT mcp_watch_results_succeeded_has_result CHECK (state <> 'succeeded' OR result IS NOT NULL)
);

-- One live watch per request: a running or finished row holds the key; a failed or lost one does not.
CREATE UNIQUE INDEX IF NOT EXISTS mcp_watch_results_live_request_key
  ON public.mcp_watch_results (request_key)
  WHERE state IN ('running', 'succeeded');

CREATE INDEX IF NOT EXISTS mcp_watch_results_expires_idx
  ON public.mcp_watch_results (expires_at);

ALTER TABLE public.mcp_watch_results ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.mcp_watch_results FROM PUBLIC;
REVOKE ALL ON public.mcp_watch_results FROM anon;
REVOKE ALL ON public.mcp_watch_results FROM authenticated;
GRANT ALL ON public.mcp_watch_results TO service_role;

COMMENT ON TABLE public.mcp_watch_results IS
  'ENG-2034: one MCP watch_video run and its answer, kept 24 hours (expires_at), then deleted. Service role only. Read only after re-checking the person may use the workspace.';

COMMIT;
