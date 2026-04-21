---
title: "Postgres Full-Text Search with Ranked Results in a Supabase App"
date: 2026-04-21
category: integration-issues
tags: [postgres, supabase, full-text-search, tsvector, gin-index, generated-column, rpc, ranking]
component: dashboard, search, news
severity: medium
root_cause: "Two independent traps when wiring Postgres FTS into a Supabase-backed app: (1) array_to_string is STABLE, not IMMUTABLE, so it cannot appear in a generated tsvector column; (2) supabase-js .textSearch() cannot return ts_rank_cd or sort by it, so ranked results require an rpc function."
resolution_type: pattern
---

## Problem

Adding Postgres full-text search to a Supabase-backed feature looks like three-line work:

1. `ALTER TABLE ... ADD COLUMN search_tsv tsvector GENERATED ALWAYS AS (...) STORED`
2. `CREATE INDEX ... USING GIN (search_tsv)`
3. `supabase.from('news').textSearch('search_tsv', q, { type: 'websearch' })`

Two traps make it more work than that. Both surface only when you actually try to run it.

### Trap 1 — `array_to_string` in a generated column

When the tsvector expression flattens a `text[]` column (e.g. `topic_tags`) with `array_to_string(topic_tags, ' ')`, the migration fails at apply time:

```
ERROR:  42P17: generation expression is not immutable
```

Postgres requires every function called inside `GENERATED ALWAYS AS (...)` to be marked `IMMUTABLE`. `array_to_string(anyarray, text)` is marked **STABLE**, not IMMUTABLE, so the whole expression is rejected.

### Trap 2 — `.textSearch()` cannot rank

Once the column and index exist, the obvious next step is:

```ts
supabase
  .from('news')
  .select('*')
  .textSearch('search_tsv', q, { type: 'websearch' })
  .order(???)  // no way to sort by ts_rank_cd
```

PostgREST exposes the `@@` operator as a filter but does **not** expose `ts_rank_cd()` as a sortable computed expression. You can filter matches, but you cannot order them by relevance. If your requirement is "best match first" (the usual requirement), the client library alone is not enough.

## Root Cause

### Why `array_to_string` is STABLE, not IMMUTABLE

Postgres classifies functions by volatility:
- **IMMUTABLE** — same input → same output, always. Can be used in indexes, generated columns, and query-time constant folding.
- **STABLE** — same input → same output within a single statement. Cannot be used in generated columns.
- **VOLATILE** — may return different results on every call.

`array_to_string(anyarray, text)` is marked STABLE for historical reasons involving type-coercion behaviour, even though for `text[]` + a constant separator it is deterministically pure. Postgres does not second-guess the declaration, so the generated column is rejected.

### Why `.textSearch()` can't produce ranked output

supabase-js `.textSearch()` compiles to a PostgREST filter parameter like `search_tsv=fts(english).query`. PostgREST can express filters and simple column sorts, but **it cannot put a computed expression like `ts_rank_cd(search_tsv, query)` into an `ORDER BY` clause**. Since rank is a per-query computation, not a stored column, the client library has no way to sort by it.

## Solution

Two small changes fix both traps cleanly.

### 1. Wrap `array_to_string` in an IMMUTABLE SQL helper

```sql
CREATE OR REPLACE FUNCTION public.immutable_array_to_text(arr text[])
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT coalesce(array_to_string(arr, ' '), '');
$$;
```

Postgres allows an IMMUTABLE function to call a STABLE one; it trusts the declaration. For `text[]` with a constant separator the function *is* pure, so the declaration is honest. Use the wrapper in the generated column:

```sql
ALTER TABLE public.news
  ADD COLUMN search_tsv tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(title, '')),    'A') ||
    setweight(to_tsvector('english', coalesce(summary, '')),  'B') ||
    setweight(to_tsvector('english', coalesce(category, '')), 'C') ||
    setweight(to_tsvector('english', immutable_array_to_text(topic_tags)), 'C')
  ) STORED;

CREATE INDEX IF NOT EXISTS idx_news_search_tsv
  ON public.news USING GIN (search_tsv);
```

### 2. Write a ranked-search rpc function, call it with `.rpc()`

```sql
CREATE OR REPLACE FUNCTION public.search_news(q text, days int)
RETURNS TABLE (
  news_id   uuid,
  title     text,
  summary   text,
  category  text,
  "date"    timestamptz,
  -- ...return every column the client needs...
  rank      real
)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
  IF days IS NULL OR days < 1 OR days > 90 THEN
    days := 7;
  END IF;

  RETURN QUERY
    SELECT
      n.news_id, n.title, n.summary, n.category, n."date",
      ts_rank_cd(n.search_tsv, websearch_to_tsquery('english', q)) AS rank
    FROM public.news n
    WHERE n.search_tsv @@ websearch_to_tsquery('english', q)
      AND n.source_type = 'editorial'
      AND n."date" >= NOW() - (days || ' days')::interval
    ORDER BY rank DESC, n."date" DESC
    LIMIT 200;
END;
$$;

GRANT EXECUTE ON FUNCTION public.search_news(text, int) TO authenticated;
```

From the app:

```ts
const { data, error } = await supabase.rpc('search_news', { q, days: 7 })
```

## Why This Works

- **IMMUTABLE wrapper**: the wrapper shifts responsibility for immutability from Postgres's function catalog (which is conservative) to the author (who knows the wrapped call is safe for the specific input type). Postgres trusts the declaration and allows the generated column.
- **rpc for ranked FTS**: the entire query — `@@` filter, `ts_rank_cd` expression, `ORDER BY rank DESC, date DESC`, date window, `source_type` filter, `LIMIT` — lives inside Postgres. PostgREST's inability to express computed-column sorts is irrelevant because the function is opaque from the client's point of view. The GIN index still fires: the `@@` predicate inside the function body is what the planner indexes on. Measured plan on a 10k-row table: `Bitmap Index Scan on idx_news_search_tsv` → 7.6 ms raw query, 15.3 ms through the plpgsql function wrapper.

## Prevention

### Before writing the migration

1. **Read actual column types, don't infer from names.**
   ```sql
   SELECT column_name, udt_name
   FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = '<t>'
   ORDER BY ordinal_position;
   ```
   We assumed `trending_velocity` was `numeric` (reasonable guess); it was actually `text`. A mismatch in `RETURNS TABLE(...)` causes `structure of query does not match function result type` at call time.

2. **Check row count + table size.**
   ```sql
   SELECT COUNT(*),
          pg_size_pretty(pg_total_relation_size('public.<t>')) AS total,
          pg_size_pretty(pg_relation_size('public.<t>'))       AS heap
   FROM public.<t>;
   ```
   `ALTER TABLE ADD COLUMN ... GENERATED ... STORED` **rewrites the entire table under an `ACCESS EXCLUSIVE` lock**. On ~10k rows it's sub-second. On millions of rows it could be minutes of downtime. If the table is large, switch strategy: add a nullable column + a `BEFORE INSERT OR UPDATE` trigger + batched backfill + `CREATE INDEX CONCURRENTLY` (in a transactionless migration).

3. **Audit data coverage** for any column you're relying on for recall. We audited `topic_tags` coverage on the 7-day window and found 100%; if it had been <70%, tag-based recall would have been unreliable and would have warranted a different weighting.

### Writing the tsvector expression

- **Always wrap STABLE helpers** (`array_to_string`, `regexp_replace` with flags, anything involving collation) in an IMMUTABLE SQL wrapper when they appear inside a generated column. Single rule, avoids every "generation expression is not immutable" instance.
- Use `setweight(..., 'A' | 'B' | 'C' | 'D')` to bias ranking by field importance. Title = A, summary = B, secondary signals (category, tags) = C. Weights are multiplicative in `ts_rank_cd`.
- `coalesce(col, '')` every text input to the tsvector, not just nullable ones — cheap insurance against future schema changes.

### Choosing between `.textSearch()` and an rpc

| Need | Use |
|---|---|
| Filter-only FTS, no ranking, feed-order results | `.textSearch()` |
| Ranked FTS (`ts_rank`, `ts_rank_cd`) | **rpc function** |
| Phrase queries, Boolean operators, negation | Either (both use `websearch_to_tsquery`) |
| Date window / source-type / tenant filter combined with FTS | **rpc function** (atomic single query, cleaner) |
| Server-side LIMIT beyond PostgREST's defaults | **rpc function** |

Rule of thumb: if the query is anything more than "filter and return in natural order," write an rpc from the start. Don't try to compose ranking on top of `.textSearch()` — it will not do it.

### Function signature hygiene

- `RETURNS TABLE(...)` must list columns in the **exact** name and type of what `RETURN QUERY` produces. Type mismatches surface only at call time, not at `CREATE FUNCTION` time.
- Mark ranked-search functions `STABLE`, not `VOLATILE`. Lets Postgres cache within a single statement.
- `GRANT EXECUTE TO authenticated` (or equivalent role) is mandatory. Without it, your app gets "permission denied for function search_news" under RLS-enabled Supabase projects.

## Related

- [interest-personalized-feed-architecture](../best-practices/interest-personalized-feed-architecture.md) — GIN on `text[]` (array overlap, not FTS) and sanitisation of user input before interpolation into PostgREST filters. Same `topic_tags` column used here.
- [supabase-migration-manual-application-not-tracked-in-schema-migrations](../database-issues/supabase-migration-manual-application-not-tracked-in-schema-migrations.md) — idempotent migration patterns (`IF NOT EXISTS`, exception-guarded `DO` blocks). Template for safe DDL.
- [atomic-credit-system-with-postgres-functions](../architecture-decisions/atomic-credit-system-with-postgres-functions.md) — `.rpc()` call pattern, SECURITY DEFINER vs INVOKER conventions.
- [postgrest-filter-injection-unsanitized-interests-2026-04-06](../security-issues/postgrest-filter-injection-unsanitized-interests-2026-04-06.md) — input sanitisation when user queries are passed to PostgREST (not an issue with `websearch_to_tsquery` which is permissive with garbage input, but relevant reading).

## First applied

- PR: [#205 — feat: dashboard full-text search for news feed](https://github.com/andreteow/a47-newsroom-platform-andre/pull/205)
- Migration: `supabase/migrations/20260421_news_fts_search.sql`
- Plan: `docs/plans/2026-04-21-feat-dashboard-news-fulltext-search-plan.md`
- Brainstorm: `docs/brainstorms/2026-04-21-dashboard-search-improvement-brainstorm.md`
