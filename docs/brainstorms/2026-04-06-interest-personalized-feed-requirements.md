---
date: 2026-04-06
topic: interest-personalized-feed
---

# Interest-Personalized Dashboard Feed

## Problem Frame

The dashboard "Trending Sources" feed shows all 4,400 editorial articles in reverse chronological order with no personalization. Users already set interest preferences in Settings > Profile (up to 30 interests stored in `publishers.interests`), but these interests don't influence the feed. Operators browse a generic list instead of seeing content relevant to their focus areas first.

**Who is affected:** Internal A47 operators who select source articles for content creation.

**What changes:** The dashboard feed prioritizes articles matching the user's declared interests. Matching articles appear first, followed by general articles as backfill. A new AI classification step tags each editorial article with topic labels (both the 18 preset interest categories and open-vocabulary tags like "malaysia", "electric vehicles"), enabling matching for both preset and custom user interests.

## User Flow

```
Settings > Profile                    Dashboard Feed
┌──────────────────┐                 ┌──────────────────────────────────┐
│  Interests:      │                 │  Trending Sources                │
│  [x] Technology  │  ──filters──>   │  ── For You ──                   │
│  [x] Business    │                 │  [Card] [Card] [Card]  (matched) │
│  [+] malaysia    │                 │  ── More Stories ──              │
│  ...             │                 │  [Card] [Card] [Card]  (general) │
└──────────────────┘                 │  [Load More]                     │
                                     └──────────────────────────────────┘
```

## Requirements

**AI Classification**

- R1. Add a `topic_tags text[]` column to the `news` table. Stores both the 18 preset interest labels (e.g., "Technology", "Business") and open-vocabulary tags (e.g., "malaysia", "electric vehicles", "inflation", "OPEC") — typically 5-10 tags per article. Single column, single GIN index.
- R2. One-time batch classification: run Claude Haiku via OpenRouter on all editorial articles using `title` + `summary` to populate `topic_tags`. Estimated ~4,400 articles, ~$80 cost, completable in <30 minutes. Batch must be idempotent — re-running skips articles that already have `topic_tags` populated.
- R3. Ongoing classification: new editorial articles classified via periodic cron (using existing `/api/cron/` pattern). No database triggers or new abstractions.
- R4. GIN index on `topic_tags` for fast array containment queries.
- R5. Tags normalized to lowercase on write for consistent matching.

**Interest Matching**

- R6. Category mapping: translate each of the 18 user interest labels to matching `news.category` values for direct filtering. This path works immediately — no classification needed:

  | User Interest | `news.category` values |
  |---|---|
  | Politics | `Politics` |
  | Business | `Business`, `Money & Work`, `Economy` |
  | Technology | `Tech` |
  | Sports | `Sports` |
  | Arts & Culture | `Culture` |
  | World | `World` |
  | Cryptocurrency | `Crypto` |
  | Lifestyle | `Life & Society` |
  | Science, Health, Climate & Environment, Opinion, Education, Real Estate, Food & Dining, Travel, Fashion, Automotive | (via `topic_tags` only — no existing `category` match) |

- R7. Preset interest matching uses a two-path query: match by `category` mapping (R6) OR by `topic_tags` array containment. The category path ensures articles surface immediately (before classification completes); the `topic_tags` path catches cross-category articles after classification.
- R8. Custom interest matching (user-added interests not in the 18 presets): match against `topic_tags` array using lowercase containment. Example: user interest "malaysia" matches articles where `topic_tags` contains "malaysia".
- R9. If a user has no interests set, show the current unfiltered feed (all editorial, date descending). Display a prompt encouraging them to set interests.
- R10. If a user has interests set but zero articles match (e.g., only custom interests before classification completes), skip the "For You" section and show the full unfiltered backfill with a message: "We're still learning your interests — check back soon."

**Feed Personalization**

- R11. The dashboard feed queries `source_type = 'editorial'` articles in two tiers: (1) articles matching the user's interests (preset or custom), ordered by date descending; (2) remaining editorial articles as backfill, ordered by date descending. Two Supabase queries merged client-side — no Postgres function or new API route needed at this scale (4,400 articles).
- R12. Visual separation between matched and general articles — a subtle section label ("For You" / "More Stories") or divider.
- R13. Show the user's active interest labels in the "For You" section header as context. Existing category and region filter chips remain unselected by default — pre-populating them would filter out the "More Stories" backfill tier.
- R14. Pagination uses the existing client-side approach. The limit can be increased from 50 since the feed is now interest-prioritized.

**Deliverability Note:** R6 (category mapping) + R11-R14 (feed personalization) can ship independently before batch classification (R1-R5) completes. Users with preset interests get personalization immediately via the `news.category` mapping path. Custom interest matching and cross-category discovery come online after classification.

## Success Criteria

- Users with preset interests see relevant articles surfaced first in their feed (works immediately via category mapping)
- A user with "malaysia" as a custom interest sees Malaysia-related articles prioritized (works after classification)
- Topic tags populated for >95% of editorial articles after batch classification
- Feed degrades gracefully: no interests → unfiltered; interests but no matches → unfiltered with message
- No regression to article detail page, content creation wizard, or enrichment pipeline

## Scope Boundaries

- **In scope:** Feed personalization, AI classification of editorial articles, interest matching logic, visual feed separation
- **Not in scope:** Neon database integration (separate initiative per existing brainstorm)
- **Not in scope:** Changes to article detail page or enrichment pipeline
- **Not in scope:** Changes to user_search or user_topic article flows
- **Not in scope:** Semantic/embedding-based recommendations (future enhancement)
- **Not in scope:** Changing the 18 preset interest categories themselves
- **Not in scope:** Custom tier-aware pagination — client-side merge is sufficient at current scale

## Key Decisions

- **Supabase-only approach (permanent):** Use the existing `news` table (4,400 editorial articles) rather than connecting to Neon. Simpler, no new database connection, works with existing RLS and privacy filters. This is the intended long-term approach; the Neon integration is a separate initiative.
- **Single `topic_tags` column:** Stores both preset interest labels and open-vocabulary tags in one array. Simpler than two columns — one classification output, one GIN index, one query path. The trade-off (less structure) is acceptable for 18 preset categories.
- **Prioritize then backfill (not strict filter):** Matching articles shown first, general articles fill in below. Ensures users always have content to browse even with niche interests.
- **Editorial articles only:** Feed continues to show `source_type = 'editorial'` articles. User's own search/topic articles remain separate.
- **Client-side two-query merge:** Two Supabase queries (matched + backfill) merged and paginated client-side. Appropriate for 4,400 articles and ~27 users. No new API route or Postgres function needed.
- **Cron for ongoing classification:** Use existing `/api/cron/` pattern. No database triggers or new abstractions.

## Dependencies / Assumptions

- `publishers.interests` array is the source of truth for user interests (both presets and custom)
- Dashboard page must fetch `publishers.interests` — currently not fetched, needs a query added to the existing `Promise.all`
- Claude Haiku via OpenRouter is available for batch and ongoing classification (~$80 for initial batch)
- Existing editorial articles have sufficient `title` + `summary` content for classification
- The HybridInterestsSelector component already supports custom interests up to 30 total
- The existing topic classifier at `src/lib/ai/topic-classifier.ts` provides the Haiku + OpenRouter wiring — reuse, don't rebuild
- The dashboard already has category filter chips — R13 is a pre-population change

## Outstanding Questions

### Deferred to Planning

- [Affects R2][Technical] Batch classification job design: CLI script or Vercel cron? Chunking strategy for 4,400 articles (serial with small delays should complete in <30 min).
- [Affects R5][Technical] Tag normalization approach — lowercase on write in the classification prompt, or in the insert/update query?
- [Affects R11][Technical] How to structure the two Supabase queries for matched vs. backfill — both in the existing dashboard `fetchData` function, or factor into a shared utility?

## Next Steps

→ No blocking questions remain. `/ce:plan` for structured implementation planning.
