---
date: 2026-04-05
topic: neon-news-feed-personalization
---

# Neon News Feed + Interest-Based Personalization

## Problem Frame

The dashboard "Trending Sources" feed currently pulls from the Supabase `news` table, limited to 50 editorial articles. This is a tiny fraction of available content. Meanwhile, the Neon database (`rough-salad-68755136`, project `a47-news-neon`) has **68,256 articles** across 17 categories, with ~9,351 new articles per week, continuously ingesting.

Users already set interest preferences in Settings > Profile (18 NYT-style categories stored in `publishers.interests`), but these interests don't influence what appears on the dashboard. Operators browse a generic feed instead of one tailored to their content focus.

**Who is affected:** Internal A47 operators who select source articles for content creation.

**What changes:** The dashboard feed switches from Supabase editorial articles to the much larger Neon article catalog, filtered by each user's declared interests. When a user selects a Neon article (click or "Create Content"), it's copied to Supabase where the existing enrichment pipeline (detail page, AI extraction, content wizard) works unchanged.

## User Flow

```
Settings > Profile                    Dashboard Feed
┌──────────────────┐                 ┌──────────────────────────────────┐
│  Interests:      │                 │  Trending Sources               │
│  [x] Technology  │  ──filters──>   │  Showing: Technology, Markets    │
│  [x] Markets     │                 │                                  │
│  [ ] Sports      │                 │  [Card] [Card] [Card]           │
│  ...             │                 │  [Card] [Card] [Card]           │
└──────────────────┘                 │  [Load More]                     │
                                     └───────────────┬──────────────────┘
                                                     │ click
                                                     ▼
                                     ┌──────────────────────────────────┐
                                     │  Import API                      │
                                     │  1. Check dedup (neon_article_id)│
                                     │  2. Copy Neon → Supabase news   │
                                     │  3. Redirect to detail page      │
                                     └───────────────┬──────────────────┘
                                                     │
                                                     ▼
                                     ┌──────────────────────────────────┐
                                     │  /dashboard/articles/[id]        │
                                     │  (existing page, unchanged)      │
                                     │  AI extraction runs if no cache  │
                                     └──────────────────────────────────┘
```

## Requirements

**Neon Connection & Feed API**

- R1. Add Neon database connection to the A47 platform (connection string via env var, read-only queries).
- R2. New API route `/api/neon/articles` that queries Neon `article` table, filtered by user's interests, ordered by `timestamp DESC`, with pagination.
- R3. Dashboard feed switches from Supabase `news` (editorial) to the Neon articles API. Card display uses Neon fields: `title`, `summary`/`description`, `category`, `image`, `source`, `timestamp`.

**Interest-Based Filtering**

- R4. Read user's `publishers.interests` array from Supabase to determine which Neon categories to query.
- R5. Category mapping: translate each of the 18 user interest labels to matching Neon `category` values plus matching `interest_categories` array values (see R8 and Category Mapping Reference table below).
- R6. If user has no interests set, show all categories (unfiltered feed) bounded to the last 7 days with a default page size. Dashboard filter chips reflect the user's interest categories. Prompt users to set interests when fallback is active.
- R7. Custom interests (user-added, not from the 18 presets) are matched against the `interest_categories` array on Neon articles.

**Batch Topic Classification**

- R8. New `interest_categories text[]` column on Neon `article` table. Stores zero or more of the 18 NYT-style interest labels per article (multi-label classification).
- R9. One-time batch classification job: run Claude Haiku (via OpenRouter) on all 68K articles using `title` + `description` (fallback to `title` + `fused_narrative` when description is NULL) to populate `interest_categories`. Estimated cost: ~$5-10.
- R10. Ongoing classification: new articles ingested into Neon are classified on insert (or via periodic batch) to keep `interest_categories` populated.
- R11. GIN index on `interest_categories` for fast array containment queries (`interest_categories && ARRAY[...]`).

**Copy-on-Click (Neon → Supabase)**

- R12. When a user clicks a Neon article or hits "Create Content", an import endpoint copies the article from Neon to the Supabase `news` table with field mapping:
  - `article.title` → `news.title`
  - `article.summary` (fallback: `description`) → `news.summary`
  - `article.fused_narrative` (fallback: `description`) → `news.deep_research_article`
  - `article.category` → `news.category`
  - `article.timestamp` → `news.date`
  - `article.image` → `news.image_scrape_url`
  - `article.source` → `news.news_origin`
  - `article.source_link` → `news.original_url` (validate as http/https URL; reject other schemes)
  - `source_type` set to `'neon_import'`
  - `publisher_id` set to importing user's `user.id` (required for privacy filter)
  - `article_detail_json` set to NULL (triggers AI extraction on detail page)
  - **Guard:** If both `fused_narrative` and `description` are NULL, block import with user-visible error ("Article content unavailable").
- R13. New `neon_article_id` column on Supabase `news` table with a UNIQUE constraint for deduplication. If article already imported, skip insert and redirect to existing `news_id`. Handle unique violation (Postgres 23505) by returning the existing row.
- R14. After import, redirect user to `/dashboard/articles/[news_id]` where existing enrichment runs automatically.

**Phased Deprecation of Supabase Editorial Feed**

- R15. Phase 1 ("Dual Source"): Neon feed active, Supabase editorial pipeline continues running. Feature flag `NEON_FEED_ENABLED` env var controls which feed the dashboard uses.
- R16. Phase 2 ("Neon Primary"): Stop the editorial article ingestion pipeline into Supabase `news`. Old editorial articles remain accessible. User search (`user_search`) and topic (`user_topic`) articles still write to Supabase as before.
- R17. Phase 3 ("Neon Only"): Archive or remove old editorial rows from Supabase `news` (where `source_type = 'editorial'` and `neon_article_id IS NULL`). Supabase `news` becomes a working table for imports, searches, and topics only.

## Success Criteria

- Dashboard feed shows articles filtered by user interests with >100 articles available per interest category
- Users who set "Technology" as an interest see AI + technology articles; users with "World" see world/middle_east/gulf/uk/international articles
- Clicking a Neon article leads to the existing enriched detail page with AI extraction (no UI regression)
- Content creation wizard works identically with Neon-sourced articles
- Interest categories populated for >95% of Neon articles after batch classification

## Scope Boundaries

- **In scope:** Dashboard feed, interest filtering, copy-on-click import, batch classification, Supabase deprecation plan
- **Not in scope:** Changes to the article detail page layout or enrichment pipeline (these work as-is)
- **Not in scope:** Neon `user_topic_preference` table — user interests remain in Supabase `publishers.interests`
- **Not in scope:** Semantic/embedding-based article recommendations (future enhancement)
- **Not in scope:** Changes to user search or topic article flows — only editorial feed changes

## Key Decisions

- **Hybrid approach (Neon browse + Supabase enrichment):** Neon is the discovery/catalog layer; Supabase remains the working database for detail pages and content creation. Avoids rewriting the enrichment pipeline.
- **Batch classify with same 18 interest categories:** Classify into the same labels users select in Settings. 1:1 mapping, no translation layer.
- **New `interest_categories` column (not reusing `topics`):** Keeps AI-classified interests separate from the (currently empty) `topics` field for future use.
- **3-phase deprecation:** Ship Neon feed first (Phase 1), stop editorial ingestion (Phase 2), clean up old data (Phase 3). Each phase has clear exit criteria.

## Category Mapping Reference

| User Interest | Neon `category` values | Article count |
|---|---|---|
| Politics | `us` | 6,354 |
| Business | `markets`, `business` | 8,157 |
| Technology | `ai`, `technology` | 16,725 |
| Science | `science` | 1,792 |
| Health | `health` | 489 |
| Sports | `sports` | 4,227 |
| Arts & Culture | `entertainment` | 1,042 |
| World | `world`, `middle_east`, `gulf`, `uk`, `international`, `arabic` | 25,674 |
| Cryptocurrency | `cryptocurrency`, `crypto` | 3,796 |
| Climate & Environment | (via `interest_categories` only) | TBD after classification |
| Opinion | (via `interest_categories` only) | TBD after classification |
| Lifestyle | (via `interest_categories` only) | TBD after classification |
| Education | (via `interest_categories` only) | TBD after classification |
| Real Estate | (via `interest_categories` only) | TBD after classification |
| Food & Dining | (via `interest_categories` only) | TBD after classification |
| Travel | (via `interest_categories` only) | TBD after classification |
| Fashion | (via `interest_categories` only) | TBD after classification |
| Automotive | (via `interest_categories` only) | TBD after classification |

9 of 18 interest categories have direct Neon `category` matches. The remaining 9 will be served via the `interest_categories` array after batch classification (R8-R11).

**Note:** The `arabic` category contains Arabic-language articles (~5,825). Exclude from the "World" mapping by default until the pipeline supports Arabic content processing. Add a language filter to the Neon query (R2) defaulting to non-Arabic categories.

## Dependencies / Assumptions

- Neon project `rough-salad-68755136` is shared from the Vercel a47 media org and accessible via connection string
- Neon `article.description` field (90% populated) provides sufficient text for interest classification
- The existing AI extraction endpoint (`/api/articles/[id]/extract`) works with Neon article content mapped to `deep_research_article`
- Neon articles have `image` URLs that are publicly accessible (for dashboard card display)

## Outstanding Questions

### Deferred to Planning

- [Affects R2][Technical] What Neon client library to use (e.g., `@neondatabase/serverless`, `pg`, or Neon's HTTP API via fetch)?
- [Affects R9][Needs research] Batch classification job design: run as a script, Vercel cron, or one-time CLI command? Chunking strategy for 68K articles against Haiku rate limits.
- [Affects R10][Technical] How to trigger classification for newly ingested Neon articles — Neon trigger, periodic cron, or piggyback on the existing ingestion pipeline?
- [Affects R12][Resolved] Map to `deep_research_article`: use `fused_narrative` (97% populated, avg 693 chars) with `description` as fallback (89%, avg 586 chars). Shorter than current Supabase articles (1000-3000+ words) so AI extraction will produce thinner but functional results.
- [Affects R3][Technical] Dashboard pagination strategy for Neon feed — cursor-based vs offset, and how to handle the much larger result set (thousands vs 50).

## Next Steps

→ No blocking questions remain. `/ce:plan` for structured implementation planning.
