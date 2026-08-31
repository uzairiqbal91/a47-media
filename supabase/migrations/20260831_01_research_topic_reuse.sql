-- ENG-442 — `research_topic` reuses an equivalent recent run instead of minting a new `news` row.
--
-- Measured before it was built (`scripts/eng442-research-dedupe-measure.ts`, 781 production rows over
-- 90 days, 294 pairs labelled by an LLM judge on the OPERATIONAL question — "would serving A's saved
-- article have been a correct answer to B's request?"). Three results shaped everything here:
--
--   1. The ticket's proposed key, normalised topic string / keyword overlap, scores 37–44% correct.
--      That is worse than a coin flip, and it is not a threshold problem: it fires hardest on exactly
--      the asks that must never be reused.
--   2. 43% of research must NEVER be served from cache, and it splits in two. A SWEEP asks for the
--      day ("biggest news today", 27% of rows) and a BEAT asks for a standing subject area ("MENA
--      fintech developments", 16%). Judged reusable 3 times in 110. Both have near-identical topic
--      strings by construction and legitimately different articles every run, so similarity alone
--      cannot tell them from a genuine repeat.
--   3. Excluding both, a 0.95 cosine match on the topic string scores 97% correct (1 wrong in 32) —
--      and the one wrong case reads as a judge error on re-inspection.
--
-- WHY THE CLASSIFICATION IS A STORED COLUMN AND NOT A QUERY-TIME FUNCTION. The measured rule
-- disqualifies a pair when EITHER side is a sweep or a beat. The new ask is classified in app code
-- before any query runs, but the candidate rows have to be filtered in SQL — so their verdict must be
-- on the row. `research_cacheable` is that verdict, written once at insert by the classifier that
-- produced the 97% number.
--
-- WHY NOT A SOURCE-URL KEY, which scored higher (84%). It compares the sources two runs PRODUCED, and
-- at lookup time the second run has not happened. It is available for a PASTED-url ask, whose URLs
-- are the operator's own input, and `findReusableResearch` uses it there as an extra requirement —
-- but it cannot carry the plain-topic case, which is 90% of the volume.

BEGIN;

-- The meaning fingerprint of `search_keyword`. Same model and dimensions as `feed_articles.embedding`
-- (`openai/text-embedding-3-small`, 1536) so one embedding helper serves both.
--
-- NULL is a legitimate, permanent state, not a backfill gap to be closed: a row whose embedding call
-- failed simply never becomes a cache candidate. Every read below requires the column IS NOT NULL, so
-- a missing embedding costs a reuse and can never cause a wrong one.
ALTER TABLE public.news ADD COLUMN IF NOT EXISTS research_topic_embedding vector(1536);

-- The classifier's verdict, written at insert. FALSE for a sweep or a beat.
--
-- DEFAULT FALSE is the fail-closed direction and it matters for the 30k rows already in this table:
-- editorial ingest rows have no `search_keyword` and were never classified, so defaulting TRUE would
-- silently enrol the entire news corpus as reuse candidates for topics nobody researched.
ALTER TABLE public.news ADD COLUMN IF NOT EXISTS research_cacheable boolean NOT NULL DEFAULT false;

-- The workspace the research was run for, so two operators on the same client get the same sources —
-- the commercial win ENG-442 names first.
--
-- NULLABLE, and null is not "unknown", it is "no workspace": POST /api/search/topic runs outside any
-- conversation and has no workspace to name (see its own ENG-335 R16 comment). Those rows fall back
-- to publisher-scoped reuse. A null must therefore NEVER match another null — see the read path,
-- which compares workspace and publisher explicitly rather than letting SQL's null semantics decide.
ALTER TABLE public.news ADD COLUMN IF NOT EXISTS client_workspace_id uuid;

-- The candidate scan: scope + freshness window, already narrowed to cacheable rows. The cosine
-- ordering then runs over the handful of rows this leaves (a busy publisher produced ~40 research
-- rows in a 6-hour window across the whole measured corpus), which is why there is no vector index —
-- an HNSW index over 30k rows to order a 40-row candidate set would cost more than it saves, and
-- would need rebuilding as the corpus grows.
CREATE INDEX IF NOT EXISTS idx_news_research_cache_publisher
  ON public.news (publisher_id, date DESC)
  WHERE research_cacheable;

CREATE INDEX IF NOT EXISTS idx_news_research_cache_workspace
  ON public.news (client_workspace_id, date DESC)
  WHERE research_cacheable AND client_workspace_id IS NOT NULL;

/*
 * THE ESCAPE HATCH (Andre, 2026-08-31). The cache is silent — the operator is told nothing — so the
 * one thing it must not do is trap them.
 *
 * An operator who asks the same question twice in a sitting is usually retrying because they did not
 * like the answer; production's own evidence is three Lim Guan Eng attempts minutes apart. Serving
 * that operator the identical article, with no message and no control, would turn one weak answer
 * into a locked-in weak answer for the length of the window.
 *
 * So a cached row may be served to a given actor ONCE. Their next equivalent ask inside the window
 * finds the serve already recorded and runs a real search. Other actors in the workspace are
 * unaffected — that is the brand-consistency win, and it is not what this guards against.
 *
 * The primary key IS the guard: the read path writes here with ON CONFLICT DO NOTHING and treats
 * "no row returned" as "this actor has had it already". That makes the check atomic, so two
 * concurrent turns cannot both decide they are the first serve.
 */
CREATE TABLE IF NOT EXISTS public.research_cache_serves (
  news_id uuid NOT NULL REFERENCES public.news(news_id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL,
  served_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (news_id, actor_user_id)
);

-- Server-side bookkeeping, reached only through the service client. RLS on with NO policy is the
-- closed state (an RLS-less table is the exposed one), so no browser can read who was served what.
ALTER TABLE public.research_cache_serves ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.research_cache_serves FROM anon, authenticated;

/*
 * WHY A REUSED ROW IS SOMETIMES COPIED RATHER THAN RETURNED — the privacy predicate decides this,
 * not preference.
 *
 * `news` reads are gated in APP CODE by `source_type = 'editorial' OR publisher_id = actor`
 * (`accessibleArticleFilter`, and seven other call sites). RLS does not enforce it, so there is no
 * backstop and no way to lean on one. Handing operator B a row whose `publisher_id` is operator A
 * therefore hands them an id that the very next read — `agent-tools.ts`'s sources lookup before a
 * generation — resolves to nothing. The article would appear to arrive and then generate unsourced.
 *
 * Measured 2026-08-31: 13 of 19 active workspaces have more than one operator, so this is the common
 * case and not an edge one. Two ways out were rejected before this one:
 *
 *   - Widening the predicate to include `client_workspace_id`. That is a real authorization change
 *     across eight call sites, three of which (the dashboard pages, the podcast and automation
 *     selectors) have no workspace in scope at all. Out of scope for a dedupe ticket, and the kind of
 *     change that fails silently at the site nobody updated.
 *   - Publisher-scoped reuse only. Safe, but it discards the win ENG-442 ranks FIRST — two operators
 *     on one client getting the same sources.
 *
 * So a cross-operator hit COPIES the article under the requesting operator, carrying the same title,
 * body and sources, and skipping the search. Every downstream read then works unchanged because the
 * row is genuinely theirs. This does not reintroduce the symptom: the same predicate means an
 * operator only ever sees their own copy, so no one's library shows the same story twice.
 */
ALTER TABLE public.news ADD COLUMN IF NOT EXISTS research_reused_from uuid;

COMMENT ON COLUMN public.news.research_reused_from IS
  'ENG-442: this row is a copy of another operator''s research, made so the requesting operator owns '
  'a readable row. Set only on a cross-operator cache hit; null for original research and for a '
  'same-operator hit, which returns the existing row and writes nothing.';

/*
 * The candidate lookup. In SQL because the alternative is shipping 1536 floats per candidate over the
 * wire to compare them in JavaScript.
 *
 * TWO POOLS, UNIONED: the actor's OWN research (`publisher_id`), which they can always read, plus
 * their workspace's research, which is where the cross-operator copy above comes from. The caller
 * tells them apart by comparing `publisher_id` to the actor and copies only when they differ.
 *
 * Unioning the actor's own rows also keeps the feature alive on day one. `client_workspace_id` is new
 * and null on every historical row, so a workspace-only pool would match nothing until fresh research
 * accumulated — and the 97%-correct measurement behind this rule was itself computed publisher-scoped.
 *
 * `1 - (a <=> b)` converts pgvector's cosine DISTANCE to the similarity the measurement is expressed
 * in, so the threshold in the code reads as the same 0.95 the report quotes.
 */
CREATE OR REPLACE FUNCTION public.find_reusable_research(
  p_embedding vector(1536),
  p_actor_user_id uuid,
  p_workspace_id uuid,
  p_since timestamptz,
  p_min_similarity double precision
)
RETURNS TABLE (
  news_id uuid,
  publisher_id uuid,
  similarity double precision,
  date timestamptz
)
LANGUAGE sql
STABLE
AS $$
  SELECT n.news_id,
         n.publisher_id,
         1 - (n.research_topic_embedding <=> p_embedding) AS similarity,
         n.date
  FROM public.news n
  WHERE n.research_cacheable
    AND n.research_topic_embedding IS NOT NULL
    AND n.date >= p_since
    AND (
      n.publisher_id = p_actor_user_id
      -- `p_workspace_id IS NOT NULL` is load-bearing: without it a null argument would match every
      -- row whose workspace is also null, which is every row written by the workspace-less Studio
      -- search box, for every operator.
      OR (p_workspace_id IS NOT NULL AND n.client_workspace_id = p_workspace_id)
    )
    AND 1 - (n.research_topic_embedding <=> p_embedding) >= p_min_similarity
  ORDER BY n.research_topic_embedding <=> p_embedding
  LIMIT 5;
$$;

-- Server-side only, like the serves table. This function reads across publishers within a workspace,
-- so it must never be reachable with an end-user's own credentials.
REVOKE ALL ON FUNCTION public.find_reusable_research(vector, uuid, uuid, timestamptz, double precision)
  FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.find_reusable_research(vector, uuid, uuid, timestamptz, double precision)
  TO service_role;

COMMIT;
