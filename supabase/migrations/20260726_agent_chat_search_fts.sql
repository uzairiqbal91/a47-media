-- ENG-120 (plan 2026-07-25-002, U9) · full-text search over a workspace's chats.
--
-- APPLY TO PROD BY HAND, BEFORE the PR3 code deploys (RUN-ORDER CONTRACT below), and AFTER
-- 20260725_agent_conversations_archive.sql — the RPC reads `archived_at` to flag archived hits.
-- This file is the committed record + the hand-apply source; it also auto-applies in the integration
-- harness and CI fresh-replay. Idempotent throughout, so re-running is safe.
--
-- ─── RUN-ORDER CONTRACT (load-bearing) ───
--
-- The search route calls `search_workspace_chats` on every keystroke-debounce. If it deploys before
-- this function exists, every search 500s. Apply, probe (recipe at the foot), THEN deploy.
--
-- ─── LOCK WARNING — sequence this deliberately ───
--
-- Adding a STORED generated column REWRITES `public.agent_messages` under an ACCESS EXCLUSIVE lock:
-- chat writes BLOCK for the duration.
--
-- MEASURED ON PROD 2026-07-25: 1,167 rows / 1,288 kB. At that size the rewrite is effectively
-- instantaneous and needs no maintenance window — but re-measure before applying rather than trusting
-- this number, because the whole point of the warning is that the cost scales with the table:
--   SELECT count(*), pg_size_pretty(pg_total_relation_size('public.agent_messages'))
--   FROM public.agent_messages;
-- The column is purely additive and nothing reads it until PR3 deploys, so there is never a reason to
-- rush this one alongside a deploy.

BEGIN;

-- 1. The searchable vector. Generated over `content` for EVERY row — a STORED generated column
--    cannot carry a predicate, so the searchable-subset restriction (R20) lives on the INDEX and is
--    repeated in the function (KTD7). 'english' matches the house `search_news` configuration.
ALTER TABLE public.agent_messages
  ADD COLUMN IF NOT EXISTS search_tsv tsvector
  GENERATED ALWAYS AS (to_tsvector('english', coalesce(content, ''))) STORED;

-- 2. PARTIAL GIN index over exactly what search is allowed to return (R20): human and agent TEXT
--    turns. `tool_call` / `status` / `error` rows are machine chatter — "Calling generate_video" is
--    not something anyone searches for, and including them would bury real hits.
--
--    The function below repeats this predicate VERBATIM. It must: if the two ever drift, Postgres
--    silently stops using the index and the query degrades to a sequential scan over every message
--    in the table — same results, quietly unusable performance. The EXPLAIN probe at the foot is
--    what catches that.
CREATE INDEX IF NOT EXISTS idx_agent_messages_search_tsv
  ON public.agent_messages USING GIN (search_tsv)
  WHERE role IN ('user', 'agent') AND message_type = 'text';

-- 3. Conversation titles are short and few, so a FUNCTIONAL index avoids paying for a second stored
--    column on a second table.
CREATE INDEX IF NOT EXISTS idx_agent_conversations_title_tsv
  ON public.agent_conversations
  USING GIN (to_tsvector('english', coalesce(title, '')));

COMMIT;

-- 4. The ranked search function.
--
-- ─── Why a UNION of two arms, not one WHERE with an OR ───
--
-- A hit is either a MESSAGE body or a conversation TITLE, and the two carry different columns: a
-- title hit has no message to point at and no human sender. Folding them into one arm with an OR
-- would leave `message_id` / `sender_id` silently ambiguous on a title hit — the query would still
-- return rows, just wrong ones. Two arms make the shape explicit: the title arm returns NULL for
-- both (KTD8), and the caller treats a null `message_id` as "open the chat, don't jump".
--
-- ─── Archived chats are INCLUDED (R21) ───
--
-- Deliberately no `archived_at IS NULL` filter — the whole point of archiving is that the chat is
-- retired from the list, not erased. It is returned WITH an `archived` flag so the UI can tag it.
-- Copying the list route's filter in here is the single most likely way to break R21.
-- One transaction for the function and its grant footer. On a FRESH create the default-privilege
-- auto-grant fires (a plain CREATE OR REPLACE of an existing function preserves the ACL — measured on
-- PG17, PR #442 — but a first CREATE and any future DROP+CREATE signature change do not), so the
-- window between CREATE and REVOKE is a window where `authenticated` can call this cross-tenant
-- function. Committing them together closes it.
BEGIN;

CREATE OR REPLACE FUNCTION public.search_workspace_chats(
  p_workspace_id uuid,
  p_query        text,
  p_limit        int DEFAULT 50
)
RETURNS TABLE (
  conversation_id uuid,
  title           text,
  message_id      uuid,   -- NULL on a title-only match (KTD8)
  snippet         text,
  sender_id       uuid,   -- NULL on a title match and on agent turns
  created_at      timestamptz,
  archived        boolean,
  rank            real
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
-- Pinned even on SECURITY INVOKER: this runs as service_role, and an unpinned search_path is how a
-- shadowed `to_tsvector` gets called instead of the real one.
SET search_path = public
AS $function$
DECLARE
  v_query tsquery;
  v_limit int;
BEGIN
  -- A blank / whitespace-only / unparseable query returns NOTHING rather than everything. The search
  -- box fires on clear, and "empty box → the entire workspace's chat history" is the failure mode.
  IF p_query IS NULL OR btrim(p_query) = '' THEN
    RETURN;
  END IF;
  v_query := websearch_to_tsquery('english', p_query);
  -- Compared as text, not against `''::tsquery`: parsing that literal emits a NOTICE
  -- ("query doesn't contain lexemes") into the Postgres log on EVERY call, and a stop-words-only
  -- query ("the", "and") reaches this line on a real keystroke — so the literal form logs noise
  -- proportional to typing speed.
  IF v_query IS NULL OR v_query::text = '' THEN
    RETURN;
  END IF;

  -- Clamp defensively; the route clamps too. `ts_headline` below is the expensive part of this
  -- query (see the cost note at the foot), and p_limit is what bounds it.
  v_limit := LEAST(GREATEST(coalesce(p_limit, 50), 1), 200);

  -- ─── TWO PASSES, and the reason matters (ce-code-review, PR #446) ───
  --
  -- `ts_headline` is NOT index-assisted: it re-parses the matched text per row it is projected over.
  -- With it in the arms' SELECT list, the planner projects it for EVERY row satisfying the tsquery
  -- and only then applies the outer ORDER BY … LIMIT — so a common term pays the headline cost on
  -- rows nobody will ever see. Measured on prod: the term "news" matched 75 of 195 searchable
  -- messages, i.e. already past the default p_limit of 50, so this was not hypothetical.
  --
  -- So: pass 1 ranks and LIMITs carrying only the raw text forward, pass 2 headlines the survivors.
  -- `ts_headline` now runs at most `v_limit` times regardless of how many rows matched. Do NOT
  -- "simplify" this back into one pass — the cost silently becomes proportional to corpus matches.
  RETURN QUERY
  WITH ranked AS (
    -- ── Message arm ──
    SELECT
      m.conversation_id                     AS conversation_id,
      coalesce(c.title, 'New conversation') AS title,
      m.id                                  AS message_id,
      m.content                             AS headline_source,
      m.sender_id                           AS sender_id,
      m.created_at                          AS created_at,
      (c.archived_at IS NOT NULL)           AS archived,
      ts_rank_cd(m.search_tsv, v_query)     AS rank
    FROM public.agent_messages m
    JOIN public.agent_conversations c ON c.id = m.conversation_id
    WHERE m.workspace_id = p_workspace_id
      -- …AND the JOINED conversation's workspace too. `agent_messages.workspace_id` is a DENORMALIZED
      -- copy: `conversation_id` and `workspace_id` are two independent FKs with no composite FK,
      -- CHECK or trigger tying them, so filtering only the message's copy made R25 hold by
      -- application convention rather than by construction. A row carrying workspace A's
      -- `workspace_id` and workspace B's `conversation_id` leaked B's conversation id, title and
      -- archived flag to a searcher in A — and the committed baseline grants `authenticated` enough
      -- to plant one directly through PostgREST. The JOIN is already paid for; this predicate is
      -- free. Pinned by __tests__/integration/chat-search.test.ts.
      AND c.workspace_id = p_workspace_id
      -- Repeated VERBATIM from the partial index above — see the drift warning there.
      AND m.role IN ('user', 'agent')
      AND m.message_type = 'text'
      AND m.search_tsv @@ v_query

    UNION ALL

    -- ── Title arm ──
    SELECT
      c.id                                  AS conversation_id,
      coalesce(c.title, 'New conversation') AS title,
      NULL::uuid                            AS message_id,
      -- The match WAS the title, so the title is the honest snippet.
      coalesce(c.title, '')                 AS headline_source,
      NULL::uuid                            AS sender_id,
      c.created_at                          AS created_at,
      (c.archived_at IS NOT NULL)           AS archived,
      ts_rank_cd(to_tsvector('english', coalesce(c.title, '')), v_query) AS rank
    FROM public.agent_conversations c
    WHERE c.workspace_id = p_workspace_id
      AND to_tsvector('english', coalesce(c.title, '')) @@ v_query

    ORDER BY rank DESC, created_at DESC
    LIMIT v_limit
  )
  SELECT
    r.conversation_id,
    r.title,
    r.message_id,
    ts_headline('english', r.headline_source, v_query,
                CASE WHEN r.message_id IS NULL
                     -- A title is one short line: one fragment, and MinWords=1 so a one-word title
                     -- still produces a snippet instead of an empty string.
                     THEN 'StartSel=<mark>, StopSel=</mark>, MaxFragments=1, MaxWords=18, MinWords=1'
                     ELSE 'StartSel=<mark>, StopSel=</mark>, MaxFragments=2, MaxWords=18, MinWords=5'
                END) AS snippet,
    r.sender_id,
    r.created_at,
    r.archived,
    r.rank
  FROM ranked r
  ORDER BY r.rank DESC, r.created_at DESC;
END;
$function$;

-- ─── Grant footer (KTD6) — service_role ONLY ───
--
-- `search_news` is granted to `authenticated` because it has no tenancy dimension. This one takes a
-- `workspace_id` PARAMETER, so granting it to `authenticated` would let any logged-in user call it
-- with an arbitrary workspace id and read another tenant's chats — bypassing resolveWorkspaceActor
-- entirely. It is called only from the gated route, and only with `actor.workspaceId` (the VERIFIED
-- id from the resolved actor, never the raw route param).
--
-- On this Supabase project `REVOKE … FROM PUBLIC` alone is insufficient — ALTER DEFAULT PRIVILEGES
-- re-grants anon/authenticated at CREATE time — so revoke by name and re-assert on every re-apply.
REVOKE EXECUTE ON FUNCTION public.search_workspace_chats(uuid, text, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_workspace_chats(uuid, text, int) TO service_role;

COMMIT;

-- ─── Cost note ───
--
-- `ts_headline` is the expensive part of this query: it re-parses the matched text for EVERY returned
-- row and is not index-assisted. Since PR #446 it is bounded to AT MOST `p_limit` calls by the
-- two-pass structure above (rank+LIMIT first, headline the survivors) — before that it ran for every
-- row matching the tsquery, which on prod already exceeded the default limit. If search feels slow, look
-- here FIRST — ahead of the index or the tsquery, which is where people instinctively look. Options,
-- cheapest first: shrink the limit; tighten MaxFragments/MaxWords; or drop to a client-side snippet
-- cut from a truncated `content`.

-- ─── Verify (run after applying; BEFORE letting the PR3 code deploy) ───
--
-- 1. The generated column:
--    SELECT column_name, data_type, is_generated FROM information_schema.columns
--    WHERE table_schema='public' AND table_name='agent_messages' AND column_name='search_tsv';
--
-- 2. Both GIN indexes (note the partial predicate on the messages one):
--    SELECT indexname, indexdef FROM pg_indexes WHERE schemaname='public'
--      AND indexname IN ('idx_agent_messages_search_tsv','idx_agent_conversations_title_tsv');
--
-- 3. The function's signature and volatility:
--    SELECT p.proname, pg_get_function_identity_arguments(p.oid), p.provolatile, p.prosecdef
--    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
--    WHERE n.nspname='public' AND p.proname='search_workspace_chats';
--    -- expect: (uuid, text, integer), provolatile='s', prosecdef=false
--
-- 4. INDEX USAGE — the silent-degradation check. A predicate mismatch between the index and the
--    function's WHERE turns this into a seq scan over every message in the table, with identical
--    results. Expect a Bitmap Index Scan on idx_agent_messages_search_tsv, NOT a Seq Scan:
--      EXPLAIN SELECT m.id FROM public.agent_messages m
--      WHERE m.workspace_id='<a real workspace id>'
--        AND m.role IN ('user','agent') AND m.message_type='text'
--        AND m.search_tsv @@ websearch_to_tsquery('english','<a term you know is present>');
--
-- 5. TENANCY — a direct `authenticated` call must be DENIED (this is the KTD6 guarantee):
--      SET LOCAL ROLE authenticated;
--      SELECT * FROM public.search_workspace_chats('<any workspace id>','test',10);
--      -- expect: ERROR 42501 permission denied for function search_workspace_chats
--      RESET ROLE;
--
-- 6. R20 spot-check — a term that appears ONLY in a tool_call row returns no rows; the same term in
--    a user or agent text row does.
--
-- 7. R21 spot-check — a term in an ARCHIVED conversation still returns, with archived = true.
