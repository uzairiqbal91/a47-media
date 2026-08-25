---
title: "Interest-Personalized Feed: Two-Tier Architecture with Hybrid Category + AI Tag Matching"
date: "2026-04-06"
category: best-practices
module: dashboard-feed-personalization
problem_type: best_practice
component: database
severity: medium
related_components:
  - background_job
  - service_object
  - tooling
applies_when:
  - "Building content feeds personalized to user interests"
  - "Adding AI-driven classification to existing database records"
  - "Designing two-tier feed patterns with matched + backfill content"
  - "Constructing safe PostgREST .or() filters from user data"
  - "Choosing between DB triggers vs cron for ongoing classification"
tags:
  - personalization
  - topic-tags
  - ai-classification
  - supabase
  - postgrest
  - cron
  - feed-algorithm
  - openrouter
  - haiku
---

# Interest-Personalized Feed: Two-Tier Architecture with Hybrid Category + AI Tag Matching

## Context

The A47 Media dashboard serves ~4,400 editorial news articles to ~27 internal operators. All users saw the same reverse-chronological feed regardless of their configured interests (stored in `publishers.interests` as an array of 18 preset categories plus custom strings like "malaysia"). The goal was to personalize the feed so each user sees interest-matched articles first ("For You") with remaining articles as backfill ("More Stories"), without requiring a recommendation engine or significant infrastructure changes.

The platform already had `news.category` values (e.g., "Tech", "Politics", "Business") but these were coarse-grained — only 8 of 18 preset interest labels had direct category matches. A richer tagging system was needed, along with a strategy that worked immediately (before AI classification completed) and degraded gracefully.

An earlier brainstorm explored using a separate Neon database (68K articles), but the approach was simplified to use the existing Supabase `news` table exclusively. (auto memory [claude]: Neon database reference — a47-news-neon was the original target but was scoped out in favor of Supabase-only.)

## Guidance

### Pattern: Single `topic_tags text[]` column with GIN index

Use a single `text[]` column storing both preset interest labels ("technology", "business") and open-vocabulary tags ("malaysia", "electric vehicles"). One column, one GIN index, one query path.

```sql
ALTER TABLE news ADD COLUMN topic_tags text[];
CREATE INDEX idx_news_topic_tags ON news USING GIN (topic_tags);
```

### Interest-to-category mapping for immediate results

Map existing `news.category` values to preset interests so personalization works before AI classification completes:

```typescript
// src/app/dashboard/interest-utils.ts
export const INTEREST_TO_CATEGORY_MAP: Record<string, string[]> = {
  'Politics': ['Politics'],
  'Business': ['Business', 'Money & Work', 'Economy'],
  'Technology': ['Tech'],
  'Sports': ['Sports'],
  'Arts & Culture': ['Culture'],
  'World': ['World'],
  'Cryptocurrency': ['Crypto'],
  'Lifestyle': ['Life & Society'],
  // Remaining 10 presets (Science, Health, etc.) rely on topic_tags only
}
```

### PostgREST array overlap query inside `.or()`

The `.ov.` operator performs array overlap (ANY match). **Curly braces required, not parentheses:**

```typescript
const orParts: string[] = []
if (mappedCategories.length > 0) {
  orParts.push(`category.in.(${mappedCategories.join(',')})`)
}
if (allInterestsLower.length > 0) {
  // .ov. = array overlap; curly braces for arrays, NOT parens
  orParts.push(`topic_tags.ov.{${allInterestsLower.join(',')}}`)
}

const matchedResult = await supabase
  .from('news')
  .select(selectCols)
  .eq('source_type', 'editorial')
  .or(orParts.join(','))
  .order('date', { ascending: false })
  .limit(50)
```

### Input sanitization for PostgREST filter injection

User interests are interpolated into PostgREST filter strings. Characters like `{`, `}`, `,`, `(`, `)`, `.` can break or manipulate the query:

```typescript
export function sanitizeInterestForFilter(interest: string): string {
  return interest.replace(/[,{}().]/g, '').trim()
}
```

### Two-query client-side merge

Two parallel Supabase queries (matched + all), deduplicated client-side:

```typescript
const matchedIds = new Set(matchedArticles.map(a => a.news_id))
const moreStories = allArticles.filter(a => !matchedIds.has(a.news_id))
// Render: "For You" with matchedArticles, then "More Stories" with moreStories
```

### AI classifier (Claude Haiku via OpenRouter)

`classifyArticleTopics(title, summary)` returns 5-10 lowercase tags per article — both preset interest labels and open-vocabulary tags. ~$0.0007/article. Temperature 0, 500 max tokens, 10s timeout, 1 retry. Returns empty array on error (silent degradation).

### Batch-then-cron classification pipeline

- **One-time batch script** (`scripts/classify-articles.ts`): Loads `.env.local` via `dotenv`, re-queries `IS NULL` each iteration (classified articles disappear naturally), stops if entire chunk fails.
- **Ongoing cron** (`/api/cron/classify-articles`): 20 articles per run, every 10 min, newest-first, `maxDuration=120`, `CRON_SECRET` auth, `createServiceClient()`.

## Why This Matters

- **Immediate value without waiting for AI**: Category mapping means 8 of 18 presets work instantly. AI enriches the remaining 10 presets and all custom interests over time.
- **Single column simplicity**: One `text[]` column with GIN index avoids dual-column complexity, junction tables, or separate classification schemas.
- **Cost-effective**: 4,400 articles batch-classified for ~$3. Ongoing cron handles 20 articles every 10 minutes.
- **Injection prevention**: PostgREST filter strings are a direct injection surface when interpolating user input. `sanitizeInterestForFilter` strips operator characters.
- **Graceful degradation**: No interests → standard feed + "set interests" banner. Interests but zero matches → "still learning" message + full backfill. Classifier errors → empty tags, article appears in backfill.
- **Filter chip interaction**: Do NOT pre-populate category filter chips from interests — this filters out the "More Stories" backfill tier, defeating the two-tier design. Show interest labels as informational tags in the "For You" header instead.

## When to Apply

- Building content feeds personalized to user-declared interests
- Using Supabase/PostgREST array overlap queries (`.ov.` syntax with curly braces)
- Adding AI classification to existing datasets: batch-script-then-cron for backfill + ongoing enrichment
- Designing two-tier feeds (personalized + backfill) without a recommendation engine
- Interpolating user-controlled strings into PostgREST `.or()` filter expressions — always sanitize
- Running standalone scripts that import from the Next.js codebase but execute outside the runtime (dotenv loading)

## Examples

**Before (flat feed, no personalization):**
```typescript
const { data } = await supabase
  .from('news')
  .select('news_id, title, summary, category, date')
  .eq('source_type', 'editorial')
  .order('date', { ascending: false })
  .limit(50)
```

**After (two-tier personalized feed):**
```typescript
// 1. Fetch interests (NOT publisher_id — always NULL)
const { data: publisher } = await supabase
  .from('publishers').select('interests').eq('id', user.id).single()

// 2. Split into preset vs custom, get mapped categories
const { mappedCategories, customInterests, presetInterests } = splitInterests(publisher.interests)

// 3. Sanitize for PostgREST filter safety
const allInterestsLower = [...presetInterests, ...customInterests]
  .map(i => sanitizeInterestForFilter(i.toLowerCase()))
  .filter(i => i.length > 0)

// 4. Build .or() filter
const orParts: string[] = []
if (mappedCategories.length > 0) orParts.push(`category.in.(${mappedCategories.join(',')})`)
if (allInterestsLower.length > 0) orParts.push(`topic_tags.ov.{${allInterestsLower.join(',')}}`)

// 5. Two parallel queries, client-side merge
const [matchedResult, allResult] = await Promise.all([
  supabase.from('news').select(cols).eq('source_type', 'editorial')
    .or(orParts.join(',')).order('date', { ascending: false }).limit(50),
  supabase.from('news').select(cols).eq('source_type', 'editorial')
    .order('date', { ascending: false }).limit(100),
])
const matchedIds = new Set(matchedResult.data.map(a => a.news_id))
const moreStories = allResult.data.filter(a => !matchedIds.has(a.news_id))
```

**PostgREST `.ov.` syntax — correct vs incorrect:**
```typescript
// CORRECT: curly braces for array overlap
`topic_tags.ov.{technology,politics,malaysia}`

// WRONG: parentheses (this is .in() syntax, not array overlap)
`topic_tags.ov.(technology,politics,malaysia)`

// WRONG: .cs. requires ALL tags to match, not ANY
`topic_tags.cs.{technology,politics}`
```

**Standalone script dotenv pattern:**
```typescript
// MUST be before any imports that read process.env
import { config } from 'dotenv'
import { resolve } from 'path'
config({ path: resolve(__dirname, '../.env.local') })

// NOW safe to import modules that use process.env
import { createClient } from '@supabase/supabase-js'
```

## Related

- Requirements: `docs/brainstorms/2026-04-06-interest-personalized-feed-requirements.md`
- Implementation plan: `docs/plans/2026-04-06-001-feat-interest-personalized-feed-plan.md`
- Security fix (same PR): `docs/solutions/security-issues/postgrest-filter-injection-unsanitized-interests-2026-04-06.md`
- News table schema: `docs/NEWS-TABLE.md` (needs update for `topic_tags` column)
- Publishers table gotcha: `docs/solutions/logic-errors/publishers-table-column-mismatch-silent-failure.md`
- PostgREST patterns: `docs/solutions/runtime-errors/postgrest-ambiguous-join-content-feed.md`
- AI article selection pattern: `docs/solutions/architecture-decisions/podcast-generation-topic-driven-article-selection-refactor.md`
