-- ENG-849 — remember what each desk's preference dream already read.
--
-- The dream cron was re-distilling every open chat on every tick (~1,100 Haiku calls
-- every 4 hours) because nothing recorded the inputs of the last dream. This table is
-- that record: one row per desk, the hash of the message windows the dream would send,
-- and whether that run finished. A later tick skips the desk when the hash still matches
-- a finished dream (or a run that started recently and has not gone stale).
--
-- The hash is md5 of the dream inputs, not a secret. It covers the newest 200 open chats
-- and the last 4 non-empty user text messages in each — the same window
-- `loadRecentUserMessages` / `DREAM_CONVERSATION_HARD_CAP` distill. Empty chats are left
-- out, because they never call the model.
--
-- Writes are service-role only (the cron and its workflow). No authenticated policy.

BEGIN;

CREATE TABLE IF NOT EXISTS public.workspace_preference_dreams (
  workspace_id uuid PRIMARY KEY REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  input_hash text NOT NULL,
  status text NOT NULL CHECK (status IN ('running', 'dreamed', 'failed')),
  windows integer NOT NULL DEFAULT 0,
  started_at timestamptz,
  dreamed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.workspace_preference_dreams IS
  'ENG-849. Latest preference-dream attempt per desk. input_hash is the message-window set the dream read; a matching dreamed row is skipped on the next tick.';

COMMENT ON COLUMN public.workspace_preference_dreams.workspace_id IS
  'ENG-849. The desk this dream run belongs to. One row, updated in place on each run.';

COMMENT ON COLUMN public.workspace_preference_dreams.input_hash IS
  'ENG-849. md5 of the open-chat user-message windows (newest 200 chats, last 4 user texts). Unchanged hash means the dream has nothing new to read.';

ALTER TABLE public.workspace_preference_dreams ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.workspace_preference_dreams FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.preference_dream_fingerprints(
  p_conversation_cap integer,
  p_message_cap integer
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH live AS (
    SELECT w.id
    FROM public.client_workspaces w
    WHERE w.workspace_kind = 'standard'
      AND w.archived_at IS NULL
  ),
  ranked_convos AS (
    SELECT
      c.workspace_id,
      c.id AS conversation_id,
      row_number() OVER (
        PARTITION BY c.workspace_id
        ORDER BY c.created_at DESC, c.id DESC
      ) AS convo_rank
    FROM public.agent_conversations c
    JOIN live ON live.id = c.workspace_id
    WHERE c.archived_at IS NULL
  ),
  kept AS (
    SELECT workspace_id, conversation_id
    FROM ranked_convos
    WHERE convo_rank <= p_conversation_cap
  ),
  recent_msgs AS (
    SELECT
      m.conversation_id,
      m.id,
      m.created_at,
      row_number() OVER (
        PARTITION BY m.conversation_id
        ORDER BY m.created_at DESC, m.id DESC
      ) AS message_rank
    FROM public.agent_messages m
    JOIN kept k ON k.conversation_id = m.conversation_id
    WHERE m.role = 'user'
      AND m.message_type = 'text'
      AND length(btrim(m.content)) > 0
  ),
  msg_keys AS (
    SELECT
      conversation_id,
      string_agg(id::text, ',' ORDER BY created_at ASC, id ASC) AS ids
    FROM recent_msgs
    WHERE message_rank <= p_message_cap
    GROUP BY conversation_id
  ),
  desk_keys AS (
    SELECT
      k.workspace_id,
      string_agg(
        k.conversation_id::text || ':' || mk.ids,
        '|' ORDER BY k.conversation_id
      ) AS material,
      count(mk.conversation_id)::integer AS windows
    FROM kept k
    JOIN msg_keys mk ON mk.conversation_id = k.conversation_id
    GROUP BY k.workspace_id
  )
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'workspace_id', live.id,
      'input_hash', md5(coalesce(desk_keys.material, '')),
      'windows', coalesce(desk_keys.windows, 0)
    )
    ORDER BY live.id
  ), '[]'::jsonb)
  FROM live
  LEFT JOIN desk_keys ON desk_keys.workspace_id = live.id;
$$;

COMMENT ON FUNCTION public.preference_dream_fingerprints(integer, integer) IS
  'ENG-849. One object per live desk: md5 of the user-message windows the preference dream would distill, and how many of those windows would call the model.';

REVOKE EXECUTE ON FUNCTION public.preference_dream_fingerprints(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.preference_dream_fingerprints(integer, integer) TO service_role;

COMMIT;
