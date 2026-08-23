BEGIN;

-- ENG-335 R10 / KTD6 — the recency audit record for one research run.
--
-- ONE nullable jsonb column, deliberately NOT a set of keys inside `news.sources`. Three separate
-- layers would eat it there: `normalizeSources` whitelists the source fields it copies into
-- `content_outputs.sources` and silently drops the rest, `message-store.ts`'s strict source schema
-- THROWS on an undeclared key, and `pipeline.ts` stringifies `news.sources` straight into generation
-- prompts — so a ranking score would reach the writer as though it were evidence.
--
-- Shape (written by `researchTopicToArticle`, read by nothing that gates):
--   { "window":  { requested_days, effective_days, widened, newest_source_date, posture, forced_news },
--     "sources": [ { url, provider, provider_index, recency, authority, depth, total, undated } ] }
--
-- Nullable with no default and no CHECK: every row written before this ticket, and every row from a
-- path that does no searching at all, legitimately has none. A constraint here would make the column
-- a gate on the insert, which is the one thing it must never be.
ALTER TABLE public.news
  ADD COLUMN IF NOT EXISTS research_recency jsonb;

COMMENT ON COLUMN public.news.research_recency IS
  'ADVISORY ONLY (ENG-335 R10). The recency window a research run searched under, plus each searched '
  'source''s component scores and the provider''s original ordering position. Exists so ENG-338 can '
  'study the ranking on real usage and so any citation''s position can be explained after the fact. '
  'NOTHING MAY GATE ON IT — no publish check, no ownership check, no eligibility filter.';

COMMIT;
