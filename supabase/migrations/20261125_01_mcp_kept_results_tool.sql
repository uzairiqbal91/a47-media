-- ENG-2358 — `find_video_stills` on MCP keeps its answer the way `watch_video` does (ENG-2034).
--
-- Taking stills can run for up to four minutes, and an AI app stops waiting after about one. The MCP
-- stills call is one `mcp_watch_results` row, read later with `get_stills_result`. `tool` says which
-- Mission Control tool a row belongs to, so `get_watch_result` never returns stills and
-- `get_stills_result` never returns a watch. Existing rows are watches.
--
-- No billing change: the row id is the charge's dedupe id, as for a watch. Applied on the STAGING
-- database only.

BEGIN;

ALTER TABLE public.mcp_watch_results
  ADD COLUMN IF NOT EXISTS tool text NOT NULL DEFAULT 'watch_video';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'mcp_watch_results_tool_check'
  ) THEN
    ALTER TABLE public.mcp_watch_results
      ADD CONSTRAINT mcp_watch_results_tool_check CHECK (tool IN ('watch_video', 'find_video_stills'));
  END IF;
END $$;

COMMENT ON TABLE public.mcp_watch_results IS
  'ENG-2034/ENG-2358: one MCP watch_video or find_video_stills run (tool) and its answer, kept 24 hours (expires_at), then deleted. Service role only. Read only after re-checking the person may use the workspace.';

COMMIT;
