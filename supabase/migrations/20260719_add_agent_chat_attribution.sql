-- Staff Mission Control · attributed chat: who STARTED each conversation, who SENT each message.
--
-- APPLY TO PROD BY HAND, BEFORE the U9–U12 code deploys (RUN-ORDER CONTRACT below). This file is the
-- committed record + the source the hand-apply is copied from; it also auto-applies in the
-- integration harness and CI fresh-replay (globbed onto the baseline).
--
-- ─── RUN-ORDER CONTRACT (load-bearing) ───
--
-- U10's user-message insert stamps `sender_id` on EVERY chat turn, and U9's conversation insert stamps
-- `started_by`. If the code deploys before these columns exist, every chat POST 500s (missing column)
-- across ALL workspaces, incl. berita ks. So: apply this (and the sibling block-writes trigger
-- 20260719_agent_chat_attribution_block_writes.sql) to prod, probe information_schema, THEN deploy.
--
-- ─── What this adds ───
--
--  * agent_conversations.started_by — the human who opened the conversation (its owner). Drives the
--    staff post-guardrail (R13): a staff member may only post into a conversation they started.
--  * agent_messages.sender_id — the human who sent a `role='user'` message (its label, R11). Agent /
--    tool / system messages leave it NULL (no human sender).
--
-- Both nullable + additive, so applying ahead of the code is safe (nothing reads them until U9–U12).
-- Adding columns inherits the table's grants — no grant footer needed here (the sibling trigger file
-- carries the SECURITY DEFINER grant footer). Both FK `publishers(id)` ON DELETE SET NULL so a deleted
-- account nulls the attribution (renders unlabelled) rather than blocking the delete or dangling.
--
-- ─── Backfill (unambiguous only — never guess a wrong name) ───
--
--  * started_by  = the EARLIEST agent_tasks.triggered_by for that conversation (DISTINCT ON … ASC).
--  * sender_id   = the task's triggered_by matched on (conversation_id, input->>'message' = content),
--    but ONLY when that (conversation, content) pair resolves to EXACTLY ONE distinct human
--    (HAVING count(DISTINCT triggered_by)=1). An ambiguous multi-human match leaves sender_id NULL
--    (renders unlabelled) rather than mis-attributing. Unmatched → NULL. A residual NULL count on
--    legacy rows is acceptable (they render without a name; new rows are stamped going forward).
--  The `EXISTS (… publishers …)` guard keeps a legacy triggered_by with no publishers row from
--  breaking the FK — it falls through to NULL, same fail-open.

BEGIN;

ALTER TABLE public.agent_conversations
  ADD COLUMN IF NOT EXISTS started_by uuid REFERENCES public.publishers(id) ON DELETE SET NULL;

ALTER TABLE public.agent_messages
  ADD COLUMN IF NOT EXISTS sender_id uuid REFERENCES public.publishers(id) ON DELETE SET NULL;

-- Conversation owner = earliest task's triggered_by.
UPDATE public.agent_conversations c
SET started_by = t.triggered_by
FROM (
  SELECT DISTINCT ON (conversation_id) conversation_id, triggered_by
  FROM public.agent_tasks
  WHERE conversation_id IS NOT NULL
  ORDER BY conversation_id, created_at ASC
) t
WHERE c.id = t.conversation_id
  AND c.started_by IS NULL
  AND EXISTS (SELECT 1 FROM public.publishers p WHERE p.id = t.triggered_by);

-- Message sender = the single distinct human who sent that exact (conversation, content) as a task.
UPDATE public.agent_messages m
SET sender_id = s.triggered_by
FROM (
  -- HAVING count(DISTINCT …)=1 guarantees exactly one element, so [1] IS that single human.
  SELECT t.conversation_id, t.input->>'message' AS content,
         (array_agg(DISTINCT t.triggered_by))[1] AS triggered_by
  FROM public.agent_tasks t
  WHERE t.conversation_id IS NOT NULL
    AND t.input->>'message' IS NOT NULL
  GROUP BY t.conversation_id, t.input->>'message'
  HAVING count(DISTINCT t.triggered_by) = 1
) s
WHERE m.conversation_id = s.conversation_id
  AND m.content = s.content
  AND m.role = 'user'
  AND m.sender_id IS NULL
  AND EXISTS (SELECT 1 FROM public.publishers p WHERE p.id = s.triggered_by);

COMMIT;

-- ─── Verify (run after applying; BEFORE letting U9–U12 deploy) ───
--
-- 1. Both columns exist:
--    SELECT table_name, column_name, is_nullable FROM information_schema.columns
--    WHERE table_schema='public' AND (table_name,column_name) IN
--      (('agent_conversations','started_by'),('agent_messages','sender_id'));
--
-- 2. Mis-attribution blast radius (rows we deliberately left NULL rather than guess): count the
--    (conversation, content) pairs with >1 distinct human — these MUST resolve to NULL, not a name:
--    SELECT count(*) FROM (
--      SELECT conversation_id, input->>'message'
--      FROM public.agent_tasks WHERE conversation_id IS NOT NULL AND input->>'message' IS NOT NULL
--      GROUP BY conversation_id, input->>'message' HAVING count(DISTINCT triggered_by) > 1) x;
--
-- 3. Residual NULL-sender legacy rows (acceptable — they render unlabelled):
--    SELECT count(*) FROM public.agent_messages WHERE role='user' AND sender_id IS NULL;
--
-- 4. Spot-check a known conversation's owner = its first task's triggered_by:
--    SELECT c.started_by, (SELECT triggered_by FROM public.agent_tasks
--       WHERE conversation_id=c.id ORDER BY created_at ASC LIMIT 1) AS first_task
--    FROM public.agent_conversations c WHERE c.id='<some id>';
