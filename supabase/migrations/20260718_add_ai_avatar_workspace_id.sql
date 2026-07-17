-- Agent-native video (Phase 1a · U3) — make AI-avatar generations workspace-attributable.
--
-- APPLIED TO PROD 2026-07-18 via MCP apply_migration (operator-authorized). This file is the record.
--
-- `ai_video_generations` already has `client_workspace_id` (nullable); `ai_avatar_generations` did
-- not. The agent's media bridge (`src/lib/agent/media-bridge.ts`) stamps this column so a
-- publisher-scoped avatar generation is filterable by workspace, and every agent-reachable read
-- (`list_avatars`, `get_avatar_status`) filters on it — the cross-workspace read-isolation fix
-- (resolves Open Question Q3). NULL means "not agent/workspace-linked" (e.g. dashboard generations),
-- which the workspace-scoped agent reads simply never match.
--
-- Nullable + additive: nothing wrote it before this code, so applying it ahead is safe. The FK is
-- ON DELETE SET NULL so deleting a workspace never orphans/blocks an avatar row (the row survives as
-- a publisher-owned generation, merely un-linked). Adding a column to an EXISTING table inherits its
-- grants — no grant footer, and no ALTER DEFAULT PRIVILEGES / TRUNCATE footgun (not a new table).

ALTER TABLE public.ai_avatar_generations
  ADD COLUMN IF NOT EXISTS client_workspace_id uuid
  REFERENCES public.client_workspaces(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS ai_avatar_generations_client_workspace_id_idx
  ON public.ai_avatar_generations (client_workspace_id)
  WHERE client_workspace_id IS NOT NULL;

-- Verify (expect one row: client_workspace_id | uuid | YES):
--   SELECT column_name, data_type, is_nullable FROM information_schema.columns
--   WHERE table_schema='public' AND table_name='ai_avatar_generations' AND column_name='client_workspace_id';
