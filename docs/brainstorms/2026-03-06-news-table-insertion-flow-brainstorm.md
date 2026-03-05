# News Table Insertion Flow Analysis

**Date**: 2026-03-06
**Type**: Codebase Analysis
**Status**: Documented

## What We're Analyzing

How articles and their associated information get inserted into the `news` table, and how the rest of the system references them.

## News Table Schema

**Documented in**: `docs/ARCHITECTURE.md:213-229`

| Column | Type | Notes |
|--------|------|-------|
| id | uuid | Primary key |
| news_id | int | Unique key. Editorial=sequential, user_search=epoch+random |
| title | text | |
| summary | text | |
| content | text | Full article content |
| category | text | |
| region | text | |
| source_url | text | |
| virality_score | int | |
| image_scrape_url | text | Externally hosted image URL |
| source_type | text | 'editorial' or 'user_search' |
| publisher_id | uuid, FK | NULL for editorial, set for user_search |
| search_keyword | text | For user_search articles |
| original_url | text | For user_search articles |
| created_at | timestamptz | |

## Insertion Paths

### Path 1: Editorial Articles (External Pipeline)

Editorial articles are **pre-populated** in the `news` table by an external process. The application only reads them.

**Frontend query** (`Step1SelectArticle.tsx:93-123`):
```typescript
supabase.from('news').select(...)
  .or(`source_type.eq.editorial,publisher_id.eq.${userId}`)
  .order('date', { ascending: false })
```

No INSERT happens in the application code for editorial articles.

### Path 2: User-Generated Articles (Research Flow) - NOT YET IMPLEMENTED

The wizard's Research tab references API routes that would INSERT user_search articles:

| Route | Called From | Purpose |
|-------|-----------|---------|
| `POST /api/search/process` | `Step1SelectArticle.tsx:181` | URL-based research |
| `POST /api/search/topic` | `Step1SelectArticle.tsx:219` | Topic-based research |
| `POST /api/search/keyword` | `KeywordSearchPanel.tsx` | Keyword search |
| `POST /api/search/brand` | `BrandNewsDiscovery.tsx` | Brand discovery |

**None of these routes exist in the codebase yet.**

Expected flow: Grok search (`:online` model) -> Claude synthesis -> INSERT into `news` with `source_type='user_search'` and `publisher_id` set.

After insertion, the frontend fetches back the article:
```typescript
supabase.from('news').select(...).eq('news_id', data.news_id).single()
```

## Post-Selection Flow (How `news` is Referenced)

Once an article exists in `news`, the wizard **references** it (never copies):

### Step 1: Run Creation (`Step3SelectFormat.tsx:340-388`)
```typescript
supabase.from('runs').insert({
  publisher_id: userId,
  lens_version_id: wizardData.lens?.lens_versions?.[0]?.id,
  format_spec_id: format.id,
  news_id: wizardData.article?.news_id,  // FK to news table
  status: 'draft',
  // optional video fields...
})
```

### Step 2: Content Generation (`/api/runs/[id]/content/route.ts:102-133`)
Reads news via the run's FK join:
```typescript
.select(`..., news!runs_news_id_fkey (id, title, summary, deep_research_article, image_scrape_url), ...`)
```

### Step 3: Output Storage
Generated content goes to separate tables:
- `artifacts` - angles, storyboard (intermediate AI outputs)
- `content_outputs` - final content, carousel data, audio, video, image URLs

## Data Relationships

```
news (source article)
  |
  +-- runs (references news_id)
       |
       +-- artifacts (angles, storyboard)
       |
       +-- content_outputs (final content, media)
            |
            +-- generated_image_urls (populated by n8n callback)
            +-- audio_file, hero_image
            +-- video_url, video_status
            +-- youtube/tiktok/facebook upload status
```

## Key Files

| File | Lines | Purpose |
|------|-------|---------|
| `src/components/wizard/Step1SelectArticle.tsx` | 93-250 | Article browse/research |
| `src/components/wizard/Step3SelectFormat.tsx` | 340-388 | Run creation with news FK |
| `src/app/api/runs/[id]/content/route.ts` | 102-133 | Reads news via run FK |
| `src/types/database.ts` | 116-132 | NewsArticle interface |
| `src/lib/automation/article-selector.ts` | 21-80 | Query existing news |
| `docs/ARCHITECTURE.md` | 213-229 | Schema documentation |

## Key Decisions

- Articles are **referenced, not copied** - `runs` table uses FK to `news.news_id`
- Privacy enforced via query filter: `source_type.eq.editorial OR publisher_id.eq.${userId}`
- Editorial articles come from external pipeline; user articles via unimplemented search routes
- Generated content stored in separate tables (`artifacts`, `content_outputs`), not in `news`

## Open Questions

- How are editorial articles populated? (External script/pipeline not in this codebase)
- When will `/api/search/*` routes be implemented for user-generated articles?
- Should `deep_research_article` column (referenced in content route) be documented in schema?
