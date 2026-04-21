---
title: "feat: Dashboard full-text search over news feed"
type: feat
status: active
date: 2026-04-21
origin: docs/brainstorms/2026-04-21-dashboard-search-improvement-brainstorm.md
---

# feat: Dashboard full-text search over news feed

## Overview

Replace the dashboard search bar's client-side substring filter (`src/app/dashboard/page.tsx:151-154`) with a Postgres full-text search endpoint that covers `title + summary + topic_tags + category`, scoped to the last 7 days of editorial articles, ranked by relevance then recency. Provide a one-click "widen to 30 days" escalation on zero results.

The existing search matches literal substrings on `title` and `summary` only, over a 100-article pool. "AI" won't find articles tagged `artificial-intelligence`; "regulation" won't find articles about "regulated"; anything older than the most recent 100 editorial articles is invisible. This plan closes those gaps.

## Problem Statement

The job of dashboard search, for internal A47 operators, is **"find content fuel on a topic"** — discover recent articles they can turn into videos, posts, and carousels. Today's search under-delivers on that job:

1. **Narrow surface**: only `title` and `summary` are searched. `topic_tags` (which the AI classifier populates with canonicalised labels) and `category` are loaded but ignored.
2. **No stemming**: "regulation" ≠ "regulate", "Singaporean" ≠ "Singapore".
3. **Capped corpus**: the client-side filter runs over the pre-fetched 100-article pool (`src/app/dashboard/page.tsx:77`), so older-but-still-recent articles are invisible.
4. **No ranking**: results inherit the feed's date-descending order — best match doesn't float to the top.
5. **No graceful empty state**: a zero-result search shows only "No articles found" with no way to widen the window.

## Proposed Solution

Per brainstorm (`docs/brainstorms/2026-04-21-dashboard-search-improvement-brainstorm.md`), **Approach B — Postgres FTS endpoint**:

- Add a `tsvector` column to `news`, populated from `title` (weight A) + `summary` (weight B) + `category` (weight C) + `topic_tags` (weight C). GIN index on it.
- Expose a Postgres function `search_news(q, days)` that runs `websearch_to_tsquery` + `ts_rank_cd` against the column, scoped to `source_type = 'editorial'` and a date window.
- Expose that function via a new API route `GET /api/search/news?q=...&days=7` with Zod validation and user auth.
- Replace the client-side filter in `page.tsx` with a debounced call to the endpoint, via a new `useNewsSearch` hook with AbortController cleanup.
- Partition results into the existing **For You** / **More Stories** tiers using a pure client-side helper `isInterestMatch(article, userInterests)`. Rank within each tier is preserved from the server (relevance → date DESC).
- On zero results at 7 days, render `"No results in the last 7 days. [Search last 30 days]"`. On zero at 30 days, show the plain empty state — no further widening.

## Technical Approach

### Architecture

```
┌─────────────────────┐        ┌─────────────────────────┐       ┌───────────────────────┐
│  dashboard/page.tsx │        │ /api/search/news        │       │ Postgres: search_news │
│                     │ fetch  │ (Next.js API route)     │ rpc   │ (STABLE, plpgsql)     │
│  useNewsSearch hook ├───────▶│  - Zod validate q,days  ├──────▶│  - websearch_to_      │
│   - 250ms debounce  │        │  - auth check           │       │    tsquery(english,q) │
│   - AbortController │◀───────┤  - supabase.rpc         │◀──────┤  - ts_rank_cd rank    │
└─────────────────────┘        └─────────────────────────┘       │  - filter:            │
           │                                                     │    source_type='ed.'  │
           │ isInterestMatch()                                   │    date >= NOW() - d  │
           ▼                                                     │  - ORDER rank, date   │
  For You / More Stories                                         │  - LIMIT 200          │
  (client-side partition)                                        └───────────────────────┘
                                                                           ▲
                                                                           │ uses
                                                              ┌────────────┴─────────────┐
                                                              │ news.search_tsv          │
                                                              │   GENERATED ALWAYS AS    │
                                                              │   (setweight title A ||  │
                                                              │    setweight summary B ||│
                                                              │    setweight cat C ||    │
                                                              │    setweight tags C)     │
                                                              │ + GIN index              │
                                                              └──────────────────────────┘
```

### Key Data-Layer Decisions

**Language config: `'english'` (not `'simple'`).** Most editorial content is English; stemming is valuable (regulate ↔ regulation, vote ↔ voting). Downside: non-English content (Chinese, Malay, Tamil — possible given A47's Singapore context) gets treated as English and lemmatised poorly. This is acceptable for v1; `topic_tags` (always English labels from the classifier) and `category` compensate. If multilingual recall becomes a complaint, swap to a multi-config strategy later. **Not revisiting in this PR.**

**Generated column, not trigger.** `search_tsv` uses `GENERATED ALWAYS AS (...) STORED`:
- Always consistent with source data; zero chance of trigger bugs.
- All functions used (`to_tsvector`, `setweight`, `array_to_string`, `coalesce`) are `IMMUTABLE` — valid in a generated column.
- Adds the column during `ALTER TABLE`, which rewrites the table. For the expected row count (editorial articles ingested over months, likely <100k rows) this is fast. **Flagged as a risk**; if the news table is larger than anticipated, fall back to adding a nullable column + trigger + batched backfill.

**GIN index, not GiST.** GIN is faster for read-heavy FTS at the cost of slower writes. Ingestion is batch/periodic, not write-hot, so GIN wins.

**Why rpc and not `.textSearch()`?** supabase-js exposes PostgREST's FTS via `.textSearch()`, which generates `column @@ query` but **cannot compute `ts_rank_cd`** or sort by rank (PostgREST doesn't expose computed expressions in ORDER BY). An rpc function is the cleanest way to return ranked rows. It's also where the date-window and `source_type` filters live as a single atomic query.

### Migration

**File**: `supabase/migrations/20260421_news_fts_search.sql`

```sql
-- ============================================================
-- news full-text search: tsvector column + GIN index + rpc fn
-- Scope: v1 search covers title, summary, category, topic_tags
-- ============================================================

-- 1. Add generated tsvector column
ALTER TABLE public.news
  ADD COLUMN IF NOT EXISTS search_tsv tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(summary, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(category, '')), 'C') ||
    setweight(
      to_tsvector('english', coalesce(array_to_string(topic_tags, ' '), '')),
      'C'
    )
  ) STORED;

-- 2. GIN index for fast @@ lookups
CREATE INDEX IF NOT EXISTS idx_news_search_tsv
  ON public.news USING GIN (search_tsv);

-- 3. Ranked search function
-- Returns top 200 editorial articles within `days` window matching `q`.
-- Ordered by ts_rank_cd DESC, then date DESC.
CREATE OR REPLACE FUNCTION public.search_news(q text, days int)
RETURNS TABLE (
  news_id          uuid,
  title            text,
  summary          text,
  category         text,
  "date"           timestamptz,
  created_at       timestamptz,
  trending_velocity numeric,
  image_scrape_url text,
  "Geo region"     text,
  sonar_vs_grok    text,
  topic_tags       text[],
  rank             real
)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
  -- Guard: days must be positive and reasonable; caller also validates.
  IF days IS NULL OR days < 1 OR days > 90 THEN
    days := 7;
  END IF;

  RETURN QUERY
    SELECT
      n.news_id,
      n.title,
      n.summary,
      n.category,
      n."date",
      n.created_at,
      n.trending_velocity,
      n.image_scrape_url,
      n."Geo region",
      n.sonar_vs_grok,
      n.topic_tags,
      ts_rank_cd(n.search_tsv, websearch_to_tsquery('english', q)) AS rank
    FROM public.news n
    WHERE n.search_tsv @@ websearch_to_tsquery('english', q)
      AND n.source_type = 'editorial'
      AND n."date" >= NOW() - (days || ' days')::interval
    ORDER BY rank DESC, n."date" DESC
    LIMIT 200;
END;
$$;

-- 4. Allow authenticated role to call the function
GRANT EXECUTE ON FUNCTION public.search_news(text, int) TO authenticated;
```

**Notes:**
- Return columns match `selectCols` in `src/app/dashboard/page.tsx:53` so the client can use `WizardArticle` unchanged.
- Function is `STABLE` (not `VOLATILE`) to enable result caching within a single query.
- No `SECURITY DEFINER` — runs with caller's permissions. Since `news` has no RLS (confirmed by research), this works. If RLS is added later, revisit.
- `IF NOT EXISTS` on column and index makes the migration re-runnable.
- `ALTER TABLE ... ADD COLUMN ... GENERATED` triggers a table rewrite. For a news table with <100k rows, this is seconds, not minutes. See Risk Analysis.

### API Route

**File**: `src/app/api/search/news/route.ts`

```ts
// src/app/api/search/news/route.ts
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 10

const QuerySchema = z.object({
  q: z.string().trim().min(2).max(200),
  days: z.coerce.number().int().refine((d) => d === 7 || d === 30, {
    message: 'days must be 7 or 30',
  }),
})

export async function GET(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const url = new URL(request.url)
  const parsed = QuerySchema.safeParse({
    q: url.searchParams.get('q') ?? '',
    days: url.searchParams.get('days') ?? '7',
  })
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid query', details: parsed.error.flatten().fieldErrors },
      { status: 400 },
    )
  }

  const { q, days } = parsed.data
  const { data, error } = await supabase.rpc('search_news', { q, days })

  if (error) {
    console.error('[search/news] rpc error:', error.message)
    return NextResponse.json({ error: 'Search failed' }, { status: 500 })
  }

  return NextResponse.json({
    results: data ?? [],
    scope: { days },
    query: q,
  })
}
```

**Design notes:**
- Zod restricts `days` to the two documented values (`7` or `30`). Any other value → 400, no silent coercion.
- `min(2)` on query enforces the minimum-length rule resolved during planning.
- `max(200)` prevents pathological queries (websearch_to_tsquery handles long inputs but no reason to accept them).
- No rate limiting in v1 — authenticated users on an internal tool, no abuse vector.
- `maxDuration = 10s` is generous; P95 target is <150ms.
- Does **not** push category/region filters to the server. Those stay client-side (applied to the 200-row result set) to keep the API surface minimal. See "System-Wide Impact → API Surface Parity".

### Frontend

**New hook**: `src/hooks/useNewsSearch.ts`

```ts
// src/hooks/useNewsSearch.ts
import { useEffect, useRef, useState } from 'react'
import type { WizardArticle } from '@/types/wizard'

type Scope = 7 | 30

interface State {
  results: WizardArticle[] | null  // null = not yet searched (no query)
  loading: boolean
  error: string | null
  scope: Scope
}

export function useNewsSearch(query: string, scope: Scope): State {
  const [state, setState] = useState<State>({
    results: null,
    loading: false,
    error: null,
    scope,
  })
  const abortRef = useRef<AbortController | null>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const trimmed = query.trim()
    if (trimmed.length < 2) {
      // Cancel any pending work, clear state.
      abortRef.current?.abort()
      if (debounceRef.current) clearTimeout(debounceRef.current)
      setState({ results: null, loading: false, error: null, scope })
      return
    }

    setState((s) => ({ ...s, loading: true, error: null, scope }))

    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(async () => {
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller

      try {
        const res = await fetch(
          `/api/search/news?q=${encodeURIComponent(trimmed)}&days=${scope}`,
          { signal: controller.signal },
        )
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const json = await res.json()
        setState({ results: json.results, loading: false, error: null, scope })
      } catch (err) {
        if ((err as Error).name === 'AbortError') return  // Stale response; ignore.
        console.error('[useNewsSearch]', err)
        setState({ results: [], loading: false, error: 'Search failed', scope })
      }
    }, 250)

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [query, scope])

  // Abort in-flight on unmount.
  useEffect(() => () => abortRef.current?.abort(), [])

  return state
}
```

**Helper added to** `src/app/dashboard/interest-utils.ts`:

```ts
import type { WizardArticle } from '@/types/wizard'

export function isInterestMatch(article: WizardArticle, interests: string[]): boolean {
  if (interests.length === 0) return false
  const { mappedCategories, customInterests, presetInterests } = splitInterests(interests)
  const allTagTargets = new Set(
    [...presetInterests, ...customInterests].map((i) => i.toLowerCase()),
  )
  if (article.category && mappedCategories.includes(article.category)) return true
  if (article.topic_tags?.some((t) => allTagTargets.has(t.toLowerCase()))) return true
  return false
}
```

**Changes to** `src/app/dashboard/page.tsx`:

1. Add state `const [searchScope, setSearchScope] = useState<7 | 30>(7)`.
2. Reset `searchScope` to `7` whenever `searchQuery` changes.
3. Call `const search = useNewsSearch(searchQuery, searchScope)`.
4. Replace the `filterArticle` predicate's `matchesSearch` arm:
   - When `search.results === null` → keep current tier-split feed behavior (no search active).
   - When `search.results !== null` → use `search.results` as the article pool, partition via `isInterestMatch` into For You / More Stories.
5. Category/region filter chips still apply client-side to whichever pool is active.
6. Zero-state UI:
   ```tsx
   {search.results !== null && search.results.length === 0 && !search.loading && (
     search.scope === 7 ? (
       <div className="py-16 text-center space-y-3">
         <p className="text-muted-foreground text-sm font-sans">No results in the last 7 days.</p>
         <Button variant="outline" onClick={() => setSearchScope(30)}>
           Search last 30 days
         </Button>
       </div>
     ) : (
       <div className="py-16 text-center">
         <p className="text-muted-foreground text-sm font-sans">No articles found.</p>
       </div>
     )
   )}
   ```
7. Loading state: subtle spinner inline with the Search icon while `search.loading`. Keep the previous results visible during re-query (avoids blanking).

## Alternative Approaches Considered

**Approach A — Smarter client-side filter.** Widen the initial dashboard fetch, upgrade the in-memory predicate to include tags/category, hand-roll a scoring function. *Rejected*: no stemming, no relevance ranking engine, JS scoring drifts from server behaviour easily, doesn't scale past a few thousand articles. Under-delivers on the core brainstorm decision of "lexical + tags + category".

**Approach C — Hybrid client cache + server FTS.** Do the server FTS, *and* keep the already-loaded pool in memory for instant local substring matches that get replaced by the ranked server response. *Rejected for v1*: two overlapping code paths, result flicker on replacement, clear polish rather than core value. Deferrable.

**Vector / semantic search** (pgvector + embeddings). *Rejected* in brainstorm. Adds infra + per-query cost; v1 job doesn't require it. Revisit if operator queries like "stories about AI ethics" consistently miss articles that don't use those exact terms.

**PostgREST `.textSearch()` without rpc.** Simpler — no Postgres function. *Rejected*: can't return `ts_rank_cd`, so no relevance ranking. Defeats the purpose.

## System-Wide Impact

### Interaction Graph

- User types in search Input → `onChange` updates `searchQuery` state → `setSearchScope(7)` reset → `useNewsSearch(query, scope)` effect fires → 250ms debounce → AbortController new signal → `fetch /api/search/news?q=X&days=7`.
- API route: `createClient()` → `auth.getUser()` → Zod parse → `supabase.rpc('search_news', { q, days })`.
- Postgres: `websearch_to_tsquery('english', q)` → GIN index scan on `search_tsv @@ query` → `ts_rank_cd` per row → WHERE date / source_type filters → ORDER rank DESC, date DESC → LIMIT 200.
- Response: JSON → client `setState` → `search.results` updates → `useMemo` recomputes partitions via `isInterestMatch` → render For You / More Stories with existing components.
- No callbacks, observers, or background effects triggered. Pure read path.

### Error & Failure Propagation

| Layer | Error type | Handling |
|---|---|---|
| Network | `fetch` reject, offline | `catch` in hook → `error: 'Search failed'` → UI shows error state; previous results retained |
| AbortController | `AbortError` | Silently ignored (expected behaviour on keystroke cadence) |
| API route | Zod validation fail | 400 with `fieldErrors`; client shows `'Search failed'` (won't expose validation internals to UI in v1) |
| API route | Auth missing | 401; client treats as generic failure (should not happen — dashboard is authenticated) |
| Postgres rpc | Malformed tsquery | `websearch_to_tsquery` is permissive — garbage input returns an empty tsquery → zero matches. Safe. |
| Postgres rpc | Index missing (ops issue) | Query still works via seq scan, just slow. No correctness bug. |

### State Lifecycle Risks

None. Search is entirely read-only: no inserts, no updates, no caches to invalidate. The generated `search_tsv` column is maintained atomically by Postgres on every `INSERT`/`UPDATE` of source columns — no trigger race, no staleness.

### API Surface Parity

- **`/dashboard/create`** also has an article picker (`ArticleCombobox.tsx`) currently using `.ilike('title', '%q%')`. Not touched in this PR — different flow, different pool. Flag as a **future follow-up** to unify on `/api/search/news`.
- **`/dashboard/library`** has content-output search but over a different table (content_outputs). Not relevant.
- **Mission Control** has no search. Not relevant.
- **Filter chips** (category, region) stay client-side. If filters need to be server-side later (e.g., multi-select category across the 30-day window blows past 200 results), add as query params to the rpc — trivial.

### Integration Test Scenarios

Cross-layer scenarios that unit tests won't catch:

1. **Stemming + tag recall**: Insert an article with `title='EU regulates AI'`, `topic_tags=['artificial-intelligence']`. Search `"regulation artificial"` returns it. Asserts `english` config stems correctly AND tags are in the tsvector.
2. **Date window enforcement**: Insert an article dated 10 days ago matching `q`. `days=7` excludes it; `days=30` includes it. Asserts date-window SQL is correct across both scopes.
3. **Relevance ordering**: Two articles, same query match but one has the term in the title, the other in topic_tags only. Title-match ranks first. Asserts weights A > C via `ts_rank_cd`.
4. **AbortController cancellation**: Rapid-fire 5 queries in 200ms. Only the final query's results render. Asserts stale responses are discarded.
5. **Zero → widen flow**: Query with zero 7-day results, click widen, find one 30-day result. Asserts scope state resets on new query AND persists across a single widen.
6. **`source_type` isolation**: Insert an article with `source_type='user_topic'` matching `q`. Search does **not** return it. Asserts the rpc enforces the privacy filter, not the client.
7. **Interest-match partition**: User has interest `"technology"`. Search returns two articles: one tagged `technology`, one tagged `politics`. Both render; the tech article is in "For You", the politics one in "More Stories". Asserts `isInterestMatch` logic.

## Acceptance Criteria

### Functional Requirements

- [ ] Searching `"regulation"` returns articles whose title/summary use "regulate", "regulated", or "regulations" (stemming works).
- [ ] Searching `"AI"` returns articles with `topic_tags` containing `ai` or `artificial-intelligence`, even if "AI" isn't in the title or summary.
- [ ] Searching a term with zero 7-day matches shows a single-click `[Search last 30 days]` CTA.
- [ ] Clicking the widen CTA refetches with `days=30`; further zero results show the plain empty state (no further widen).
- [ ] Starting a new search resets the scope back to 7 days.
- [ ] Search universe spans all editorial articles in the date window — not capped at 100.
- [ ] Results are ordered by `ts_rank_cd DESC, date DESC` within each tier (For You / More Stories).
- [ ] Existing category and region filter chips apply **in addition to** the search query (AND logic), never instead of it.
- [ ] Escape-free / minimum-length behaviour: queries `<2` chars do not hit the API and do not clear the feed.

### Non-Functional Requirements

- [ ] P50 rpc latency < 30ms, P95 < 150ms at current corpus size (measured by adding a timing log to the API route during manual QA).
- [ ] No measurable regression in initial dashboard load time (the existing 7-day 100-article fetch is unchanged).
- [ ] AbortController prevents stale responses from rendering during rapid typing.
- [ ] Zod rejects any `days` value that isn't 7 or 30 with HTTP 400.
- [ ] Migration runs idempotently (re-running does not fail).

### Quality Gates

- [ ] TypeScript typed end-to-end: `WizardArticle` on the client, matching column list returned by the rpc.
- [ ] No `any` in the new hook or API route.
- [ ] Existing tests (if any) still pass. No new tests required for v1 — manual QA on the 7 integration scenarios above.
- [ ] Migration reviewed by `data-integrity-guardian` or `data-migration-expert` agent before apply to production.

## Success Metrics

- **Qualitative** (primary for v1): operator feedback that "search finally finds what I want." Zero-result rate drops meaningfully in practice.
- **Quantitative** (if we log queries in v2): % of searches returning >0 results, median result count per query, ratio of widen-CTA clicks.

## Dependencies & Prerequisites

- Supabase access to apply a migration touching the `news` table. Table rewrite is non-trivial in scale — see Risk Analysis.
- No new npm packages. Zod, supabase-js, and `@supabase/ssr` are already in use.
- No env var changes.
- Depends on `topic_tags` being `text[]` (confirmed via `.ov.` operator usage). If it turns out to be `jsonb`, the generated-column expression needs `jsonb_array_elements_text(...)` wrapped in a custom IMMUTABLE function (rare case, flagged).

## Risk Analysis & Mitigation

| Risk | Severity | Likelihood | Mitigation |
|---|---|---|---|
| `ALTER TABLE ADD COLUMN GENERATED` rewrites a multi-million-row table and locks the `news` table for minutes in production | **High** | Low–Medium | Before merging, run `SELECT COUNT(*), pg_size_pretty(pg_relation_size('news'))` on production Supabase. If rows > 500k OR table > 1GB, switch strategy: (a) add nullable `search_tsv` column, (b) backfill in batches of 10k via a script, (c) add trigger to keep it fresh, (d) create index CONCURRENTLY in a separate migration (use `-- supabase: no-transaction` if the CLI supports it; otherwise apply as a raw SQL via Supabase SQL Editor). |
| GIN index build blocks writes during migration | Medium | Low | Editorial ingestion is batch-driven, not write-hot. Non-concurrent index build on a small table is seconds. If larger, use `CREATE INDEX CONCURRENTLY` in a transactionless migration. |
| `topic_tags` turns out to be `jsonb`, not `text[]` | Low | Low | Research confirmed `.ov.` usage (array operator). Verify with `\d news` in SQL Editor before running migration. If `jsonb`, define an `IMMUTABLE` helper `topic_tags_text(jsonb) returns text` that extracts + joins, and use it in the generated column. |
| Non-English content (Chinese/Malay/Tamil) gets poor stemming with `'english'` config | Low | Medium | Accepted for v1. `topic_tags` (always English labels) + `category` compensate. Document as a known limitation. Revisit only if operators complain. |
| `websearch_to_tsquery` input with unusual chars crashes | Very Low | Very Low | Postgres handles this natively — garbage input returns empty tsquery → zero matches. No crash path. |
| Client `isInterestMatch` drifts from server OR logic in the existing feed fetch (`page.tsx:96-102`) | Low | Medium | Both derive from the same source: `splitInterests()` + `INTEREST_TO_CATEGORY_MAP` in `interest-utils.ts`. Keep both call sites in the same module so drift is visually obvious in PR diffs. |
| Race condition: 5 rapid keystrokes → 5 concurrent fetches, last-wins ordering not guaranteed by network | Medium | Medium | AbortController on every new debounced request. In-flight requests are aborted before the next starts; `AbortError` is silently ignored. Unit-testable by mocking fetch timing. |
| Stale generated column after schema changes | Very Low | Very Low | Postgres recomputes generated columns on source UPDATE. Adding a column to the generated expression requires a new migration dropping + re-adding the column. Documented if we expand the searchable surface later. |

## Resource Requirements

- **Effort**: 1–2 days engineering (migration + rpc + API route + hook + page wiring + manual QA).
- **Infra**: zero new infrastructure. Uses existing Supabase project, existing Next.js API route runtime, existing Postgres.
- **People**: single implementer. Migration should get a second set of eyes from the data-integrity-guardian agent before production apply.

## Implementation Phases

### Phase 1 — Database foundation (0.5 day)

- [x] Verify `news.topic_tags` column type in Supabase SQL Editor (`\d news`). Confirm `text[]`.
- [x] Check row count and table size; decide migration strategy (direct generated column vs. backfill). *Result: 10,498 rows / 58 MB total / 21 MB heap → direct rewrite is safe.*
- [x] **Audit topic_tag coverage** (from brainstorm open question). *Result: 100% coverage on 7-day editorial window.*
- [x] Write `supabase/migrations/20260421_news_fts_search.sql`. *Needed an `IMMUTABLE` wrapper `immutable_array_to_text()` around `array_to_string` so the generated column would compile. Also adjusted `trending_velocity` type in the rpc signature from `numeric` to `text` to match the real column.*
- [x] Apply and verify against real data. *Column populated on all 10,498 rows; index 3.3 MB; `search_news('regulation', 7)` returns sensibly-ranked results; `search_news('qwertyxyzabc123', 7)` returns 0 rows without error.*
- [x] Spot-check P95 latency. *Raw query: 7.6 ms (Bitmap Index Scan on GIN). Function wrapper: 15.3 ms. Well under 150 ms target.*

### Phase 2 — API route (0.5 day)

- [x] Create `src/app/api/search/news/route.ts`. Zod validates `q` (2–200 chars) and `days` (7 or 30 only); returns 400 on bad input, 401 unauthenticated, 500 on rpc error.
- [ ] *Pending user-side browser verification:* curl / UI test with an authenticated cookie.

### Phase 3 — Frontend integration (0.5 day)

- [x] Create `src/hooks/useNewsSearch.ts` — 250ms debounce, AbortController, min-2-char guard, preserves prior `results` across keystrokes (no mid-search blanking).
- [x] Add `isInterestMatch` to `src/app/dashboard/interest-utils.ts`.
- [x] Update `src/app/dashboard/page.tsx`:
  - `searchScope` state + reset-on-query-change effect.
  - Call `useNewsSearch`.
  - Drop the `matchesSearch` arm of `filterArticle` (filter is now category/region only).
  - Search-aware For You / More Stories partition via `isInterestMatch`.
  - Zero-state widen CTA at 7d scope; plain empty state at 30d.
  - Inline `Loader2` spinner replaces `Search` icon during in-flight query.
  - Full-area spinner for initial search (`results === null && loading`).

### Phase 4 — Manual QA + polish (0.25 day)

- [x] Server-side rpc QA — **7 of 7 scenarios pass via MCP SQL**:
  1. Stemming: `search_news('regulation', 7)` returns articles with "Regulations" / "Regulation" in title/topic_tags.
  2. Tag recall: `search_news('technology', 7)` returns tech-tagged business/sports articles, not just literal "technology" in title.
  3. Zero match: `search_news('qwertyxyzabc123', 7)` → 0 rows, no error.
  4. Quoted phrase: `search_news('"artificial intelligence"', 7)` → matches articles about AI programs.
  5. Negation: `search_news('regulation -crypto', 7)` excludes 47 of 169 regulation hits.
  6. Source type isolation: only `editorial` source_type returned despite `user_topic` rows in the table.
  7. Date window: `search_news('biotechnology startup', 7)` → 0, same query at 30d → 1. Exactly exercises the widen CTA path.
- [ ] **Pending user-side browser QA** (CLAUDE.md requires UI verification before shipping):
  - Typing in the search bar triggers a debounced request.
  - AbortController cancels stale in-flight fetches on rapid typing.
  - Zero-result 7d → widen CTA → 30d results appear.
  - Clearing the query returns to the For You / More Stories feed.
  - Category/region filter chips still AND with search.
- [x] Confirm P95 latency: raw 7.6 ms, function 15.3 ms, well under 150 ms.
- [x] Run TypeScript check: `npx tsc --noEmit` → exit 0.
- [x] Run `npm run build` → completes, no errors or warnings.
- [ ] Open PR; request data-integrity-guardian review on the migration.

## Future Considerations

- Unify `ArticleCombobox` (in `src/components/video-templates/`) onto `/api/search/news` to replace its `.ilike` filter.
- Expose an optional `category` / `source_type` param on the rpc for server-side filter AND logic at larger scales.
- Track query analytics: `search_events` table with `{ user_id, q, days, result_count, clicked_news_id, at }`. Enables autocomplete, trending-search UI, and empty-query helpers later.
- Add synonym expansion via a hand-curated dictionary (AI ↔ artificial intelligence, crypto ↔ cryptocurrency, SG ↔ Singapore) if analytics show it'd matter.
- Multilingual config: dual `to_tsvector('english', ...) || to_tsvector('simple', ...)` strategy if non-English content becomes common.
- Eventually a vector/hybrid upgrade (pgvector + embeddings) if operators routinely search with conceptual/intent-level queries that lexical can't match.

## Documentation Plan

- Add an entry under "AI Integration" or a new "Search" section in `CLAUDE.md` noting:
  - Dashboard search hits `/api/search/news` → rpc `search_news(q, days)` → GIN on `news.search_tsv`.
  - Scope: 7-day default, 30-day widen cap.
  - Searchable fields: title (A), summary (B), category (C), topic_tags (C).
  - `days` must be 7 or 30.
- No separate docs page needed in v1.

## Sources & References

### Origin

- **Brainstorm document**: [docs/brainstorms/2026-04-21-dashboard-search-improvement-brainstorm.md](../brainstorms/2026-04-21-dashboard-search-improvement-brainstorm.md). Key decisions carried forward: Postgres FTS over client filter, 7-day default + 30-day widen cap, lexical + tags + category (no semantic), rank within For You / More Stories tiers, `'english'` language config accepted as a known limitation.

### Internal References

- Current client-side filter: `src/app/dashboard/page.tsx:151-154`
- Current dashboard fetch with 100-cap: `src/app/dashboard/page.tsx:72-77`
- Interest matching logic to reuse: `src/app/dashboard/interest-utils.ts:26-57`
- Auth + Zod API route template: `src/app/api/video-voices/route.ts:1-50`
- Debounce pattern reference: `src/components/video-templates/ArticleCombobox.tsx:37-67`
- Supabase client helpers: `src/lib/supabase/server.ts:4-50`
- GIN index prior art: `supabase/migrations/20260414_create_ae_templates.sql:37`
- Migration style (idempotent `IF NOT EXISTS`, `DO $$ ... EXCEPTION`): `supabase/migrations/20260420_presenter_voice_registry.sql`

### External References

- Postgres FTS docs: https://www.postgresql.org/docs/current/textsearch.html
- `websearch_to_tsquery`: https://www.postgresql.org/docs/current/textsearch-controls.html#TEXTSEARCH-PARSING-QUERIES
- Supabase FTS guide: https://supabase.com/docs/guides/database/full-text-search
- Generated columns immutability constraints: https://www.postgresql.org/docs/current/ddl-generated-columns.html

### Related Work

- None. `docs/solutions/` has no prior FTS learnings (confirmed by learnings-researcher). Greenfield.
