-- ENG-1449 / ENG-1120 — remember which chats a dream already read, and when a
-- chat last took a passive nap.
--
-- MUST APPLY BEFORE PROD. Until it is applied the app still runs:
--   * a missing chat_hashes column skips no chats inside a changed desk
--     (the desk-level hash from 20261006_02 still skips an unchanged desk)
--   * a missing conversation_preference_naps table leaves the nap on the
--     every-10th-message cadence with no 6-hour cap
--   * a source check that rejects 'passive' stores that habit as 'dreamed'
-- loadChatPreferences does not select any column added here. A missing
-- column must not make that loader return an empty habit list.
--
-- Writes are service-role only.

BEGIN;

ALTER TABLE public.workspace_preference_dreams
  ADD COLUMN IF NOT EXISTS chat_hashes jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.workspace_preference_dreams.chat_hashes IS
  'ENG-1449. md5 of each open chat''s user-message window. A matching hash is not distilled again when some other chat on the desk changed.';

-- 20260817 declared the source check inline. Drop whichever name Postgres
-- gave it, then add the check that also allows a passive nap.
DO $$
DECLARE
  constraint_name text;
BEGIN
  SELECT conname INTO constraint_name
  FROM pg_constraint
  WHERE conrelid = 'public.workspace_chat_preferences'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%explicit%'
    AND pg_get_constraintdef(oid) ILIKE '%dreamed%'
  LIMIT 1;
  IF constraint_name IS NOT NULL THEN
    EXECUTE format(
      'ALTER TABLE public.workspace_chat_preferences DROP CONSTRAINT %I',
      constraint_name
    );
  END IF;
END $$;

ALTER TABLE public.workspace_chat_preferences
  DROP CONSTRAINT IF EXISTS workspace_chat_preferences_source_check;

ALTER TABLE public.workspace_chat_preferences
  ADD CONSTRAINT workspace_chat_preferences_source_check
  CHECK (source IN ('explicit', 'dreamed', 'elicited', 'passive'));

COMMENT ON COLUMN public.workspace_chat_preferences.source IS
  'explicit = operator said remember; passive = nap between turns; dreamed = daily dream; elicited = reserved.';

CREATE TABLE IF NOT EXISTS public.conversation_preference_naps (
  conversation_id uuid PRIMARY KEY REFERENCES public.agent_conversations(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  napped_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.conversation_preference_naps IS
  'ENG-1120. Last passive preference nap for one chat. Caps distill calls to one per chat per 6 hours.';

ALTER TABLE public.conversation_preference_naps ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.conversation_preference_naps FROM anon, authenticated;

COMMIT;
