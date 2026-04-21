# Dashboard Search Improvement

**Date**: 2026-04-21
**Owner**: Andre
**Status**: Brainstorm → ready for planning

## Problem

The `/dashboard` search bar under-serves the operator job of *finding content fuel on a topic*.

Current behavior (`src/app/dashboard/page.tsx:151-154`):
- Client-side filter over the pre-fetched pool (capped at 100 most-recent editorial articles via `page.tsx:77`).
- Case-insensitive substring match against `title` and `summary` only.
- Ignores `topic_tags`, `category`, and `Geo region` even though they're loaded.
- No stemming → "regulation" won't match "regulate"; "Singaporean" won't match "Singapore".
- No relevance ranking — results inherit the two-tier feed order (For You, then More Stories, both date DESC).
- Zero-result state is a bare "No articles found."
- Search universe is invisible older than the recent-100 window.

## What We're Building

Server-side Postgres full-text search over the `news` table, scoped to editorial articles from the **last 7 days**, returning results ranked by **relevance then recency**, with a "widen to 30 days" escalation when zero results.

Searchable surface expands from `title + summary` to `title + summary + topic_tags + category`.

## Why This Approach (Approach B — Postgres FTS endpoint)

Considered three approaches:

| | Approach A (smarter client filter) | **Approach B (Postgres FTS)** | Approach C (Hybrid) |
|---|---|---|---|
| New migration | No | Yes (tsvector + GIN index + trigger) | Yes |
| New API route | No | `/api/search/news` | `/api/search/news` |
| Stemming (regulate ≈ regulation) | No | Yes | Yes |
| Phrase queries / AND/OR/NOT | No | Yes (via `websearch_to_tsquery`) | Yes |
| Relevance ranking | Hand-rolled JS | `ts_rank_cd` built-in | Both |
| Scales past ~1-2k articles | Degrades | Yes | Yes |
| Two code paths | No | No | Yes |

**Approach B wins** because stemming is the whole reason we picked "lexical + tags + category" over pure substring. Hand-rolling it in JS (A) under-delivers; the hybrid (C) doubles the code without a clear quality win at current scale. B is also the natural home for future improvements (phrase search, boolean operators, autocomplete) without further architectural changes.

## Key Decisions

1. **Job framing**: Primary job is *find content fuel on a topic* — optimize for **recall and topical coverage**, not exact-title recall.
2. **Time window**: Default to **last 7 days**. Operators make content from fresh news; older stuff is noise by default.
3. **Searchable fields**: `title`, `summary`, `topic_tags` (flattened array), `category`. Everything else (geo region, author, body) stays out of v1.
4. **Matching**: Postgres full-text search via `websearch_to_tsquery` with language config `english` (handles stemming, common stop words, quoted phrases, `-exclude` syntax). No synonym dictionary, no vector embeddings in v1.
5. **Ranking**: `ts_rank_cd` for relevance, ties broken by `date DESC`. No trending_velocity boost in v1 — revisit if operators ask for it.
6. **Zero results**: Keep the default 7-day window; show `"No results in the last 7 days. [Search last 30 days]"` as an explicit opt-in widen button. Keeps the happy path fast; avoids silent scope changes.
7. **Privacy filter still applies**: `source_type = 'editorial'` (the existing dashboard scope). RLS/publisher filters unchanged.
8. **UI shape**: Same search bar, same two-tier feed. Debounce input ~250ms. Loading state on the input while query is in flight.

## What We're Explicitly NOT Doing

- No semantic / vector search (pgvector, embeddings).
- No hand-curated synonym dictionary (AI ↔ artificial intelligence, etc.).
- No cross-workspace search, no user-owned articles in search scope.
- No search over article body / full content.
- No raising the 100-article dashboard feed cap — that's a separate issue (already documented).
- No search history, autocomplete, or query logging in v1.
- No change to the "For You" vs "More Stories" two-tier rendering; search just filters and reorders within those tiers.

## Resolved Questions

- **Tier vs flat ranking**: Keep the For You / More Stories tier split visible; reorder *within* each tier by relevance. Preserves the personalization story on the page.
- **Widen cap**: Stop at 30 days. If 30-day search is also empty, show a plain empty state — no progressive widening to 90 days / all-time. Keeps search bounded and predictable.

## Open Questions (resolve during planning)

1. **Topic-tag coverage audit**: Do editorial articles in the last 7 days actually have useful `topic_tags`? The classifier (`src/lib/ai/article-classifier.ts`) should assign them, but if coverage is patchy, tag-based recall will feel uneven. Needs a quick audit query before implementation.
2. **Minimum query length**: Ignore queries <2 chars, or let FTS handle them? Minor — default to `>=2 chars`.
3. **`topic_tags` column shape**: `text[]` or `jsonb`? Affects the tsvector trigger expression. Verify from live schema, don't assume.
4. **Filter chips + search interaction**: Current filter dropdown (category, region) ANDs with search. Preserve exactly that behavior on the server — filters apply *in addition to* the FTS query, not instead of. Confirm during planning.

## Success Criteria

- Searching `"AI"` returns articles with `topic_tags` containing `ai` or `artificial-intelligence`, not just articles with the literal word "AI" in the title.
- Searching `"regulation"` returns articles whose title/summary use "regulate" or "regulated".
- Searching a term with zero 7-day matches offers a single-click widen to 30 days.
- Results feel ordered by relevance, not reverse chronological, for any multi-match query.
- Search works over the *full* 7-day editorial corpus, not capped at 100.
- P95 query latency under 150ms at current corpus size (editorial articles, 7 days ≈ a few hundred rows).

## Next Step

Run `/workflows:plan` on this document to produce a migration + API + frontend implementation plan.
