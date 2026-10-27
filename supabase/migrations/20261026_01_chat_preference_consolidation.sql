-- ENG-1449. Remember how often a desk habit was learned, and what the
-- last tidy-up added, merged, and dropped.
--
-- Apply status: NOT applied by this branch. HAND-RUN on staging, then
-- production, before the dream cron that ships with this code. Idempotent.
--
-- Until it is applied the app still runs:
--   * loadChatPreferences does not select these columns, so a missing
--     column cannot blank the agent prompt
--   * a missing reinforced_count skips the counter and ranks by recency
--   * a missing runs table skips the Learned-panel summary and still
--     merges and prunes
--
-- Writes are service-role only. The desk API reads the latest run after
-- resolveWorkspaceActor, the same way it reads habits.

BEGIN;

ALTER TABLE public.workspace_chat_preferences
  ADD COLUMN IF NOT EXISTS reinforced_count integer NOT NULL DEFAULT 1;

ALTER TABLE public.workspace_chat_preferences
  ADD COLUMN IF NOT EXISTS last_reinforced_at timestamptz;

ALTER TABLE public.workspace_chat_preferences
  DROP CONSTRAINT IF EXISTS workspace_chat_preferences_reinforced_count_check;

ALTER TABLE public.workspace_chat_preferences
  ADD CONSTRAINT workspace_chat_preferences_reinforced_count_check
  CHECK (reinforced_count >= 1);

COMMENT ON COLUMN public.workspace_chat_preferences.reinforced_count IS
  'ENG-1449. How many times this habit was learned or merged. One means a single sighting.';

COMMENT ON COLUMN public.workspace_chat_preferences.last_reinforced_at IS
  'ENG-1449. Last time a learning run confirmed this habit. Null until it is seen again.';

CREATE TABLE IF NOT EXISTS public.workspace_chat_preference_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('explicit', 'passive', 'dream', 'scan')),
  added jsonb NOT NULL DEFAULT '[]'::jsonb,
  merged jsonb NOT NULL DEFAULT '[]'::jsonb,
  dropped jsonb NOT NULL DEFAULT '[]'::jsonb,
  added_count integer NOT NULL DEFAULT 0,
  merged_count integer NOT NULL DEFAULT 0,
  dropped_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.workspace_chat_preference_runs IS
  'ENG-1449. One row per learning run that added, merged, or dropped habits. The Learned panel can show the counts.';

COMMENT ON COLUMN public.workspace_chat_preference_runs.added IS
  'ENG-1449. Up to 20 habits this run kept that the run itself had just written.';

COMMENT ON COLUMN public.workspace_chat_preference_runs.merged IS
  'ENG-1449. Up to 20 pairs collapsed as exact, normalized, or semantic duplicates.';

COMMENT ON COLUMN public.workspace_chat_preference_runs.dropped IS
  'ENG-1449. Up to 20 habits removed to keep the desk near 8 lines. Explicit habits are not in this list.';

CREATE INDEX IF NOT EXISTS workspace_chat_preference_runs_workspace_created_idx
  ON public.workspace_chat_preference_runs (client_workspace_id, created_at DESC);

ALTER TABLE public.workspace_chat_preference_runs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.workspace_chat_preference_runs FROM anon, authenticated;

COMMIT;
