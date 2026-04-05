---
title: "feat: Interest-Personalized Dashboard Feed"
type: feat
status: active
date: 2026-04-06
origin: docs/brainstorms/2026-04-06-interest-personalized-feed-requirements.md
---

# feat: Interest-Personalized Dashboard Feed

## Overview

Personalize the dashboard "Trending Sources" feed using the user's declared interests from `publishers.interests`. Articles matching interests appear first ("For You"), followed by general articles as backfill. A new `topic_tags text[]` column on the `news` table, populated via AI classification (Claude Haiku), enables matching for both the 18 preset interest categories and arbitrary custom interests like "malaysia".

## Problem Frame

The dashboard shows identical editorial articles to all users — the same 50, sorted by date. Users already configure interests in Settings > Profile (18 presets + custom), but these are ignored by the feed. Operators waste time scanning a generic list instead of seeing content relevant to their focus areas first. (see origin: `docs/brainstorms/2026-04-06-interest-personalized-feed-requirements.md`)

## Requirements Trace

- R1. Add `topic_tags text[]` column to `news` table with GIN index
- R2. One-time batch classification of ~4,400 editorial articles via Haiku
- R3. Ongoing classification via periodic cron
- R4. GIN index on `topic_tags`
- R5. Tags normalized to lowercase on write
- R6. Category mapping: 18 preset interests → `news.category` values
- R7. Preset interest matching: category mapping OR `topic_tags` containment
- R8. Custom interest matching: `topic_tags` array overlap (lowercase)
- R9. No interests set → unfiltered feed + prompt to set interests
- R10. Interests set but zero matches → skip "For You", show backfill with message
- R11. Two-tier feed: matched first, then backfill, both `source_type = 'editorial'`
- R12. Visual separation ("For You" / "More Stories")
- R13. Show user's active interest labels in the "For You" header. Existing category/region filter chips remain unselected by default (pre-populating them would filter out the "More Stories" backfill tier).
- R14. Client-side pagination with increased limit

## Scope Boundaries

- **Not in scope:** Neon database integration, article detail page changes, user_search/user_topic flows, semantic recommendations, changing the 18 preset categories, custom tier-aware server-side pagination

## Context & Research

### Relevant Code and Patterns

- `src/app/dashboard/page.tsx` — Client component, `fetchData()` at line 42 uses `Promise.all` for 3 parallel queries. News query at line 59 fetches 50 editorial articles. Category/region filtering is client-side via `useMemo`.
- `src/lib/ai/topic-classifier.ts` — Binary YES/NO gate using `callOpenRouter()` + `HAIKU_MODEL`. The `callOpenRouter` + `HAIKU_MODEL` pattern is directly reusable; the classification logic needs to be new.
- `src/lib/ai/openrouter.ts` — `callOpenRouter()` function, `HAIKU_MODEL` constant (line 12), `parseAIResponse()` for JSON extraction.
- `src/app/api/cron/ai-video-reupload/route.ts` — Reference cron pattern: `maxDuration=120`, `GET` handler, `CRON_SECRET` auth, `createServiceClient()`, sequential batch processing.
- `src/components/settings/HybridInterestsSelector.tsx` — 18 preset categories (lines 10-28), custom interest support, max 30 total.
- `src/types/database.ts` — `NewsArticle` interface (line 132), `Publisher` interface with `interests: string[]` (line 13).
- `vercel.json` — Cron schedule entries (lines 2-16).

### Institutional Learnings

- **Publishers table trap** (`docs/solutions/logic-errors/publishers-table-column-mismatch-silent-failure.md`): Always `.eq('id', user.id)`, never `.eq('publisher_id', user.id)`.
- **Retry amplification** (`docs/solutions/performance-issues/retry-amplification-timeout-enhance-prompt.md`): AI pre-passes MUST use `maxRetries: 1` to fail fast.
- **queryInChunks pattern** (`docs/solutions/integration-issues/supabase-listusers-pagination-and-in-query-url-length-limit.md`): Batch `.in()` calls at 50 IDs. Relevant if batch classification queries article IDs.
- **AI hallucination prevention** (`docs/solutions/architecture-decisions/podcast-generation-topic-driven-article-selection-refactor.md`): Validate AI-returned data against known candidate sets.
- **News table schema** (`docs/NEWS-TABLE.md`): Full column documentation. All editorial writes happen via n8n pipeline — zero INSERT/UPDATE in the main codebase.
- **GIN indexes**: Net-new territory for this codebase. No existing array operations or GIN indexes.

## Key Technical Decisions

- **Single `topic_tags` column**: Stores both preset interest labels ("Technology", "Business") and open-vocabulary tags ("malaysia", "electric vehicles") in one `text[]` array. One classification output, one GIN index, one query path. Simpler than two columns. (see origin)
- **Two Supabase queries, client-side merge**: Add a matched-articles query and keep the existing all-articles query in the same `Promise.all`. Merge and deduplicate client-side. At 4,400 articles and ~27 users, this is sufficient — no API route or Postgres function needed.
- **Category mapping as immediate fallback**: The `news.category` → interest mapping (R6) works without classification. Users with preset interests get personalization on day one; custom interest matching comes online after batch classification completes.
- **Cron for ongoing classification**: Follow existing `/api/cron/` pattern. No database triggers or new abstractions.
- **Batch script for one-time classification**: A standalone script in `scripts/` run locally or via `npx`. Not a cron — this is a one-time operation. Idempotent (skips articles with existing `topic_tags`).
- **Lowercase normalization on write**: Classification prompt instructs lowercase tags; `toLowerCase()` applied before insert. Matching uses lowercase comparison.

## Open Questions

### Resolved During Planning

- **Query approach for two-tier feed**: Two parallel Supabase queries in the existing `Promise.all` — one for matched articles (`.or()` combining category `.in()` and `topic_tags` `.overlaps()`), one for all articles (current query with higher limit). Client-side merge with `Set`-based dedup. If the combined `.or()` with `.ov.` proves unreliable in PostgREST, fallback: split into two separate matched queries (one for category `.in()`, one for `.overlaps()`) and merge all three client-side.
- **Batch job design**: Standalone script in `scripts/classify-articles.ts`. Fetches unclassified articles in chunks of 50, calls Haiku for each, updates in place. Serial processing to respect rate limits. ~4,400 articles at ~200 tokens input + ~100 tokens output each ≈ ~$3 (Haiku pricing via OpenRouter), completable in <30 min.
- **Tag normalization**: Lowercase in classification prompt + `toLowerCase()` on result before Supabase update. All interest matching lowercases the user's interest string before comparison.

### Deferred to Implementation

- **Exact classification prompt wording**: The prompt should instruct Haiku to return a JSON array of lowercase tags. Final wording tuned during implementation based on output quality.
- **Optimal batch chunk size**: Starting at 50 articles per chunk; adjust based on rate limit behavior.

## High-Level Technical Design

> *This illustrates the intended approach and is directional guidance for review, not implementation specification. The implementing agent should treat it as context, not code to reproduce.*

```
┌─ Dashboard Page (fetchData) ──────────────────────────────────┐
│                                                                │
│  Promise.all([                                                 │
│    lensesCount,                                                │
│    runsCount,                                                  │
│    matchedArticles,  ← NEW: filtered by interests              │
│    allArticles,      ← EXISTING: limit increased to 100       │
│    publisherData,    ← NEW: fetch interests                    │
│  ])                                                            │
│                                                                │
│  matchedArticles query:                                        │
│    .eq('source_type', 'editorial')                             │
│    .or('category.in.(mapped_cats),topic_tags.ov.({interests})')│
│    .order('date', { ascending: false })                        │
│    .limit(50)                                                  │
│                                                                │
│  Client-side merge:                                            │
│    forYou = matchedArticles                                    │
│    moreStories = allArticles.filter(not in matchedIds)         │
│                                                                │
│  Render:                                                       │
│    [For You]  → forYou cards                                   │
│    [More Stories] → moreStories cards                          │
│    [Load More] → increment visibleCount                        │
└────────────────────────────────────────────────────────────────┘

┌─ Classification Pipeline ─────────────────────────────────────┐
│                                                                │
│  One-time: scripts/classify-articles.ts                        │
│    fetch 50 unclassified → Haiku → update topic_tags → repeat  │
│                                                                │
│  Ongoing: /api/cron/classify-articles (every 10 min)           │
│    fetch articles where topic_tags IS NULL → classify → update  │
└────────────────────────────────────────────────────────────────┘
```

## Implementation Units

- [ ] **Unit 1: Database Migration — `topic_tags` Column + GIN Index**

**Goal:** Add the `topic_tags text[]` column and GIN index to the `news` table.

**Requirements:** R1, R4

**Dependencies:** None

**Files:**
- Migration via Supabase MCP or SQL editor (no migration files in repo — this project uses direct Supabase migrations)

**Approach:**
- Add `topic_tags text[]` column (nullable, default NULL) to `news` table
- Create GIN index: `CREATE INDEX idx_news_topic_tags ON news USING GIN (topic_tags)`
- Nullable column addition is zero-downtime, no backward compatibility concern

**Patterns to follow:**
- Existing column additions in this project are done via Supabase dashboard or MCP `apply_migration`

**Test expectation:** none — pure schema change, verified by querying `information_schema.columns`

**Verification:**
- `SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'news' AND column_name = 'topic_tags'` returns `text[]`
- GIN index visible in `pg_indexes`

---

- [ ] **Unit 2: Article Classifier Function**

**Goal:** Create a new AI function that classifies a news article into topic tags using Claude Haiku.

**Requirements:** R1, R5

**Dependencies:** Unit 1 (column must exist for context, though function can be written independently)

**Files:**
- Create: `src/lib/ai/article-classifier.ts`
- Modify: `src/lib/ai/index.ts` (add to barrel export)
- Test: `src/lib/ai/__tests__/article-classifier.test.ts`

**Approach:**
- Export `classifyArticleTopics(title: string, summary: string): Promise<string[]>`
- Call `callOpenRouter()` with `HAIKU_MODEL`, `temperature: 0`, `maxTokens: 500`, `maxRetries: 1`
- System prompt instructs: return a JSON array of 5-10 lowercase tags. Include any matching preset interest labels ("technology", "business", etc.) AND open-vocabulary tags (countries, subtopics, entities)
- Use `parseAIResponse()` to extract JSON array from response
- Validate result is a string array; filter out any non-string entries
- Apply `toLowerCase()` to all tags before returning
- Return empty array on any error (silent degradation, same pattern as `topic-classifier.ts`)

**Patterns to follow:**
- `src/lib/ai/topic-classifier.ts` — same `callOpenRouter` + `HAIKU_MODEL` + error handling pattern
- `src/lib/ai/openrouter.ts` — `parseAIResponse()` for JSON extraction

**Test scenarios:**
- Happy path: given a title + summary about Malaysian tech, returns array including "malaysia", "technology" (mock `callOpenRouter`)
- Happy path: given a politics article, returns array including "politics" as a preset label
- Edge case: empty summary — still classifies from title alone
- Edge case: AI returns mixed-case tags — all normalized to lowercase
- Error path: `callOpenRouter` throws — returns empty array, does not throw
- Error path: AI returns non-JSON — `parseAIResponse` fallback handles gracefully, returns empty array

**Verification:**
- Function exported from `src/lib/ai/index.ts`
- All tests pass

---

- [ ] **Unit 3: Interest-to-Category Mapping**

**Goal:** Add a mapping from the 18 preset interest labels to `news.category` values, plus a helper to split user interests into preset vs. custom.

**Requirements:** R6, R7, R8

**Dependencies:** None

**Files:**
- Create: `src/app/dashboard/interest-utils.ts` (co-located with the dashboard, its only consumer)

**Approach:**
- Export `INTEREST_TO_CATEGORY_MAP: Record<string, string[]>` — maps each of the 18 preset interests to the matching `news.category` values (from the requirements table)
- Import `PRESET_CATEGORIES` from `src/components/settings/HybridInterestsSelector.tsx` (reuse, don't duplicate)
- Export `splitInterests(interests: string[]): { presetInterests: string[], customInterests: string[], mappedCategories: string[] }` — separates user interests into preset vs. custom, and produces the flattened array of `news.category` values for preset interests
- All comparisons case-insensitive
- ~30 lines total — no new directory or abstraction layer

**Patterns to follow:**
- `src/components/settings/HybridInterestsSelector.tsx` — source of the 18 preset labels

**Test scenarios:**
- Happy path: `["Technology", "Business"]` → mappedCategories `["Tech", "Business", "Money & Work", "Economy"]`, no custom interests
- Happy path: `["Technology", "malaysia"]` → presetInterests `["Technology"]`, customInterests `["malaysia"]`, mappedCategories `["Tech"]`
- Edge case: empty interests array → all arrays empty
- Edge case: case mismatch `["technology"]` (lowercase) still recognized as preset
- Edge case: all custom interests, no presets → mappedCategories empty

**Verification:**
- Mapping covers all 18 preset interests from the requirements table
- `splitInterests` correctly partitions mixed preset + custom arrays

---

- [ ] **Unit 4: Dashboard Feed Personalization**

**Goal:** Modify the dashboard to fetch user interests, run two-tier article queries, and render matched articles first with visual separation.

**Requirements:** R7, R8, R9, R10, R11, R12, R13, R14

**Dependencies:** Unit 1 (column exists), Unit 3 (mapping utility)

**Files:**
- Modify: `src/app/dashboard/page.tsx`
- Modify: `src/types/database.ts` (add `topic_tags` to `NewsArticle`)
- Modify: `src/types/wizard.ts` (add `topic_tags` to `WizardArticle`)

**Approach:**
- **Fetch interests**: Add `supabase.from('publishers').select('interests').eq('id', currentUser.id).single()` to the existing `Promise.all` in `fetchData()`
- **Type updates**: Add `topic_tags?: string[] | null` to `NewsArticle` and `WizardArticle` interfaces
- **Select strings**: Both the matched-articles query and the all-articles query must include `topic_tags` in their `.select()` column list (needed for dedup and potential display)
- **Matched query**: New Supabase query in `Promise.all` — `.eq('source_type', 'editorial')` with `.or()` combining `category.in.(mappedCategories)` and `topic_tags.ov.({lowercasedInterests})`. Order by `date DESC`, limit 50. Only run this query if the user has interests; skip if interests are empty. **Important:** Validate the PostgREST `.ov.` syntax against the Supabase REST API first (not just SQL). If the combined `.or()` proves unreliable, use two separate queries (one for category `.in()`, one for `.overlaps()`) and merge client-side.
- **All-articles query**: Keep existing query, increase limit from 50 to 100 (provides adequate backfill given a 50-article matched tier; tunable based on user testing)
- **Client-side merge**: `forYou` = matched articles; `moreStories` = all articles filtered to exclude matched IDs (using `Set` of `news_id`)
- **Visual separation**: Render "For You" section header (with user's interest labels as informational tags) when `forYou` is non-empty, followed by "More Stories" header for backfill
- **No interests fallback (R9)**: If `interests` is empty/null, show current unfiltered feed with a banner: "Set your interests in Settings to personalize this feed"
- **Zero matches fallback (R10)**: If interests exist but matched query returns 0 results, skip "For You" section, show all articles with message: "We're still learning your interests — check back soon"
- **Filter chips (R13)**: Do NOT pre-populate `selectedCategories` — this would filter the "More Stories" backfill tier, defeating its purpose. Instead, show the user's interest labels in the "For You" section header as informational context. Existing category/region filter chips remain unselected by default and function as manual narrowing across both tiers.
- **Pagination (R14)**: Keep client-side `visibleCount` approach. `ARTICLES_PER_PAGE` stays at 9. Combined article list (forYou + moreStories) paginated as one stream.

**Patterns to follow:**
- Existing `Promise.all` pattern in `fetchData()` (line 48)
- `.eq('id', user.id)` for publisher queries (CLAUDE.md gotcha)
- `.or()` filter string pattern used throughout codebase (e.g., `src/lib/automation/article-selector.ts:31`)

**Test scenarios:**
- Happy path: user with ["Technology", "Business"] interests → "For You" shows Tech/Business/Money & Work/Economy articles first, "More Stories" shows remainder
- Happy path: user with ["Technology", "malaysia"] (mixed preset + custom) → matched articles include both category-mapped AND topic_tags-matched articles
- Edge case: user with no interests → single unfiltered feed, no "For You" section, prompt banner shown
- Edge case: user with only custom interests, no articles classified yet → "For You" empty, fallback message shown, backfill shows all articles
- Edge case: all articles match user interests → "More Stories" section empty/hidden
- Integration: publisher interests fetch uses `.eq('id', user.id)` (not `publisher_id`)
- Integration: matched articles query correctly combines category `.in()` with `topic_tags` `.ov.()` via `.or()`

**Verification:**
- Dashboard shows two-tier feed when user has interests
- Dashboard shows unfiltered feed with prompt when no interests set
- Interest labels shown in "For You" header; category filter chips remain unselected by default
- No regression to article card display, article links, or "Create Content" flow

---

- [ ] **Unit 5: Batch Classification Script**

**Goal:** One-time script to classify all 4,400 editorial articles and populate `topic_tags`.

**Requirements:** R2, R5

**Dependencies:** Unit 1 (column exists), Unit 2 (classifier function)

**Files:**
- Create: `scripts/classify-articles.ts`

**Approach:**
- Standalone script runnable via `npx tsx scripts/classify-articles.ts`
- Uses `createServiceClient()` to bypass RLS
- Fetches editorial articles where `topic_tags IS NULL` in chunks of 50
- For each article: call `classifyArticleTopics(title, summary)` → update `topic_tags`
- Sequential processing (one article at a time within a chunk, chunks sequential) to respect rate limits and stay within memory
- Idempotent: query only articles with `topic_tags IS NULL`, so re-running skips already-classified
- Progress logging: print count every 50 articles
- Error handling: log failed article IDs, continue to next article (don't abort batch)
- Estimated: ~4,400 articles, ~$3 (Haiku pricing), <30 min

**Patterns to follow:**
- `scripts/stress-test/cleanup-safe.ts` — reference for standalone script structure with service client
- `src/app/api/cron/ai-video-reupload/route.ts` — sequential batch processing pattern

**Test scenarios:**
- Happy path: script processes unclassified articles and populates topic_tags
- Edge case: article with NULL summary → classifier uses title only
- Edge case: re-running script → skips already-classified articles (idempotency)
- Error path: classifier fails for one article → logs error, continues to next

**Verification:**
- After running: `SELECT COUNT(*) FROM news WHERE source_type = 'editorial' AND topic_tags IS NOT NULL` shows >95% of editorial articles classified
- No articles have empty arrays (classifier returns meaningful tags or is skipped on error)

---

- [ ] **Unit 6: Ongoing Classification Cron**

**Goal:** Periodic cron job to classify newly ingested editorial articles.

**Requirements:** R3

**Dependencies:** Unit 1 (column exists), Unit 2 (classifier function)

**Files:**
- Create: `src/app/api/cron/classify-articles/route.ts`
- Modify: `vercel.json` (add cron entry)

**Approach:**
- Follow exact pattern from `src/app/api/cron/ai-video-reupload/route.ts`: `maxDuration = 120`, `GET` handler, `CRON_SECRET` auth, `createServiceClient()`
- Query: `source_type = 'editorial' AND topic_tags IS NULL`, order by `created_at DESC`, limit 20 (process newest first)
- For each article: call `classifyArticleTopics(title, summary)` → update `topic_tags`
- Sequential processing, one at a time
- Return JSON summary: `{ classified: N, errors: N }`
- Add to `vercel.json` crons: `{ "path": "/api/cron/classify-articles", "schedule": "*/10 * * * *" }` (every 10 minutes — editorial articles are ingested via n8n at a low rate for this 27-user internal platform; 10 min ensures new articles are classified within one cycle)
- Limit of 20 per run ensures completion within `maxDuration = 120` even with slow AI responses (~5s per article = 100s max)

**Patterns to follow:**
- `src/app/api/cron/ai-video-reupload/route.ts` — exact cron structure, sequential batch, error handling

**Test scenarios:**
- Happy path: cron finds 5 unclassified articles → classifies all 5, returns `{ classified: 5, errors: 0 }`
- Edge case: no unclassified articles → returns `{ classified: 0, errors: 0 }`, no-op
- Error path: unauthorized request (wrong/missing CRON_SECRET) → 401
- Error path: classifier fails for 1 of 5 articles → logs error, classifies remaining 4, returns `{ classified: 4, errors: 1 }`

**Verification:**
- Cron runs successfully on Vercel (check logs)
- New editorial articles get `topic_tags` populated within 10 minutes of ingestion

## System-Wide Impact

- **Interaction graph:** Dashboard page → publishers table (new query), dashboard page → news table (new matched-articles query). No callbacks, middleware, or observers affected.
- **Error propagation:** Publisher interests fetch failure → fall back to unfiltered feed (same as no interests). Matched articles query failure → fall back to all-articles query only. Classification errors → silent degradation (empty tags, article appears in backfill only).
- **State lifecycle risks:** None. `topic_tags` is additive. Existing queries that don't select `topic_tags` are unaffected. Classification is idempotent.
- **API surface parity:** The dashboard is the only consumer of the editorial feed. No other interfaces need the same change.
- **Integration coverage:** The two-query merge + dedup in the dashboard is the key integration point. Verify that matched articles don't appear twice (in both "For You" and "More Stories").
- **Unchanged invariants:** Article detail page, content creation wizard, enrichment pipeline, user_search/user_topic flows, and the existing category/region filter UI all remain unchanged.

## Risks & Dependencies

| Risk | Mitigation |
|------|------------|
| PostgREST `.ov.` inside `.or()` string is untested in this codebase | Validate against the Supabase REST API (not just SQL). If unreliable, fallback: split into two separate matched queries merged client-side. |
| Classification quality varies — Haiku may assign irrelevant tags | Review a sample of 20-30 classified articles before running full batch. Tune prompt if needed. |
| Batch classification cost exceeds estimate | Estimated ~$3 for full batch. Start with a 100-article test run to validate. |
| Dashboard load time increases with additional queries | Two extra queries (publisher + matched articles) add <100ms at this scale. Monitor after shipping. |

## Sources & References

- **Origin document:** [docs/brainstorms/2026-04-06-interest-personalized-feed-requirements.md](docs/brainstorms/2026-04-06-interest-personalized-feed-requirements.md)
- Related code: `src/app/dashboard/page.tsx`, `src/lib/ai/topic-classifier.ts`, `src/lib/ai/openrouter.ts`
- Related learnings: `docs/solutions/logic-errors/publishers-table-column-mismatch-silent-failure.md`, `docs/solutions/performance-issues/retry-amplification-timeout-enhance-prompt.md`
