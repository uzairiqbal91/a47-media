# `news` Table Documentation

> Full reference for the `news` table in the A47 Media Workbench Supabase database.
> Last updated: 2026-04-06

---

## Table Overview

The `news` table is the central article store for the platform. It holds news articles that feed into all content generation workflows (carousel, graphic, audio, text, video, podcast).

- **Row count**: ~5 active rows (grows as editorial pipeline and user searches add articles)
- **RLS**: Enabled
- **Primary key**: `news_id` (UUID, auto-generated)
- **Write access**: n8n pipeline (editorial), `/api/search/process` and `/api/search/topic` routes (user articles)
- **App access pattern**: Read-only from the Next.js codebase (all writes happen via external pipeline or API routes on a separate branch)

---

## 1. Column Reference

### 1.1 Identity & Timestamps

| Column | Type | Nullable | Default | Description |
|--------|------|----------|---------|-------------|
| `news_id` | `uuid` | NO | `gen_random_uuid()` | **Primary key.** Unique article identifier used across all queries and foreign key relations (e.g., `runs.news_id`). |
| `id` | `bigint` | YES | — | Legacy sequential ID from the original data pipeline. Not used as primary key. May represent the n8n row number. |
| `created_at` | `timestamptz` | YES | `now()` | Timestamp when the row was first inserted into Supabase. Used for sorting in article lists. |
| `updated_at` | `timestamptz` | YES | `now()` | Timestamp of last row modification. Not actively queried by the app. |
| `date` | `timestamptz` | YES | `now()` | Publication date of the original news article. Primary sort field for article lists and recency filtering in automations. |
| `specific_time` | `text` | YES | — | ISO 8601 timestamp string with timezone (e.g., `2026-02-04T08:17:19.627+04:00`). Represents the precise time the event occurred or was reported. More granular than `date`. |

### 1.2 Core Article Content

| Column | Type | Nullable | Default | Description |
|--------|------|----------|---------|-------------|
| `title` | `text` | NO | — | Article headline. Displayed in all article lists, used in AI prompts for content generation. **Required field.** |
| `summary` | `text` | YES | — | 2-4 sentence editorial summary. Includes the news hook, trigger event, and forward-looking implications. Used in article cards, search results, AI article selection (automation + podcast), and content generation prompts. |
| `blurb` | `text` | YES | — | 1-2 sentence condensed description for article list cards. Shorter than `summary`. Displayed on the articles browse page. |
| `deep_research_article` | `text` | YES | — | **Most valuable column.** Full-length researched article (1,000-3,000+ words) in markdown format. Structured with sections: Lead, Infobox Summary, Original Publication Data, Background, Core Narrative, Enrichment Data Points (THE_ONE_NUMBER, DUBAI_LENS), Aftermath & Reactions, Verified Sources. Fed into AI prompts for: angle generation, storyboard creation, carousel copy, audio scripts, text articles, infographics, and video storyboards. |
| `explainer` | `text` | YES | — | **LEGACY.** Long-form explainer article in a "Here's what it means for you" format. Was an alternative to `deep_research_article`. No longer referenced in the app. |

### 1.3 Classification & Metadata

| Column | Type | Nullable | Default | Description |
|--------|------|----------|---------|-------------|
| `category` | `text` | YES | — | Topic category (e.g., "Money & Work", "Life & Society", "Technology", "Politics"). Used for: article filtering in UI, automation criteria matching, category dropdown population. |
| `Geo region` | `text` | YES | — | Geographic region (e.g., "UAE", "Global", "Middle East"). **Note: Quoted column name with space.** Must be referenced as `"Geo region"` in Supabase queries. Used for filtering in article browse UI. |
| `trending_velocity` | `text` | YES | — | Trending indicator. Format is freeform text starting with a level ("High", "Medium", "Low") followed by brackets with evidence (social media metrics, pickup indicators, X/Twitter links). Used for: UI badges/chips, automation `min_trending_velocity` filter. Only the first word (High/Medium/Low) is parsed for filtering; the bracketed detail is display-only. |
| `news_origin` | `text` | YES | — | Source attribution string. Format: `[Source Name on YYYY-MM-DD — URL]` (e.g., `[World Governments Summit Dubai session Feb 03 2026 20:20 GMT — https://x.com/...]`). Displayed on article detail page. May contain a URL that is extracted and linked. |
| `sources` | `jsonb` | YES | `'[]'::jsonb` | Source citations. Despite the JSON type, sample data shows this stored as a plain URL string rather than an array. Used in AI prompts for content generation to provide source context. |
| `original_url` | `text` | YES | — | Source URL for user-contributed articles (source_type = 'user_search'). The URL the user selected from search results. Not populated for editorial articles. |
| `search_keyword` | `text` | YES | — | The keyword/query the user entered when searching. Only populated for `source_type = 'user_search'` articles. |
| `topic_tags` | `text[]` | YES | — | AI-classified topic tags for interest-based feed personalization. Contains 5-10 lowercase tags per article: both preset interest labels (e.g., "technology", "politics") and open-vocabulary tags (e.g., "malaysia", "electric vehicles"). Populated by Claude Haiku classification (batch script + ongoing cron). Has a **GIN index** (`idx_news_topic_tags`) for fast array overlap queries. Used in dashboard feed personalization with PostgREST `.ov.` (overlap) operator. |
| `image_scrape_url` | `text` | YES | — | Featured image URL scraped from the original article. Used for thumbnail display in article cards across dashboard, wizard, video studio. **Important: External URLs are not usable from the VPS for image generation** — only Seedream-generated URLs from the n8n callback are used for graphics. |

### 1.4 Ownership & Privacy

| Column | Type | Nullable | Default | Description |
|--------|------|----------|---------|-------------|
| `source_type` | `text` | YES | `'editorial'` | Article origin classification. Values: `editorial` (n8n pipeline), `user_search` (user keyword search), `user_topic` (user topic creation). **Critical for privacy filtering** — user-facing reads apply `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')` so a user sees editorial articles plus their own. Applied per call site in application code, **not** by RLS — see §6. |
| `publisher_id` | `uuid` | YES | — | Owner of user-contributed articles. NULL for editorial articles. References `publishers.id`. Used in the application-level privacy filter above; the table's RLS policy does not reference it. |
| `editor_approved` | `boolean` | YES | `false` | Editorial approval gate. Only articles with `editor_approved = true` are eligible for automation pipelines (`article-selector.ts`). Not checked in manual wizard flows. |

### 1.5 Verification Pipeline

| Column | Type | Nullable | Default | Description |
|--------|------|----------|---------|-------------|
| `sonar_pro_check` | `text` | YES | — | Sonar Pro (Perplexity) fact-checking report. Long-form markdown with claim-by-claim verification, verdicts (VERIFIED/UNVERIFIED), evidence citations, corrections, and a final verification score (e.g., "80/100"). Generated during the verification pipeline stage. Only displayed on article detail page. |
| `grok_check` | `text` | YES | — | Grok (X.AI) fact-checking report. Numbered list of claims with TRUE/PARTIALLY TRUE/FALSE verdicts and source links. Includes a final verification score (e.g., "98/100"). Only displayed on article detail page. |
| `sonar_vs_grok` | `text` | YES | — | Differential audit comparing Sonar and Grok reports. Structured markdown with sections: Grok-Only Gap, Sonar-Only Gap, Contradiction Map, Consensus Points, Final Verdict. Includes source density and rigor analysis. Used for the "vibrancy badge" metadata display on article cards. |

### 1.6 Cached Analysis

| Column | Type | Nullable | Default | Description |
|--------|------|----------|---------|-------------|
| `article_detail_json` | `jsonb` | YES | — | Cached structured analysis of the article. Expected shape: `{ publication, background, why_this_matters, infobox_summary, verified_sources, pull_quote }`. Populated by the detail page API or pipeline. Only read on the article detail page (`/dashboard/articles/[id]`). NULL for most sample articles — appears to be a newer addition. |

### 1.7 Legacy / Unused Columns

| Column | Type | Nullable | Default | Status | Notes |
|--------|------|----------|---------|--------|-------|
| `id` | `bigint` | YES | — | **Legacy** | Sequential ID from pipeline. Not used as PK (news_id is). |
| `explainer` | `text` | YES | — | **Legacy** | Replaced by `deep_research_article`. Zero app references. |
| `context` | `text` | YES | — | **Legacy** | No app references. NULL in all sample rows. |
| `signal` | `text` | YES | — | **Legacy** | No app references. NULL in all sample rows. |
| `podcast_text` | `text` | YES | — | **Legacy** | No app references. NULL in all sample rows. Podcast system now uses `deep_research_article` directly. |

---

## 2. Pipeline Stages

### 2.1 Editorial Pipeline (n8n)

Articles flow through a multi-stage n8n workflow:

```
Stage 1: Source Discovery & Scrape
  -> title, date, category, Geo region, sources, image_scrape_url,
     news_origin, specific_time, blurb

Stage 2: Summarization
  -> summary, trending_velocity

Stage 3: Deep Research
  -> deep_research_article (full markdown article with structured sections)

Stage 4: Sonar Pro Verification
  -> sonar_pro_check (claim-by-claim fact check with scores)

Stage 5: Grok Verification
  -> grok_check (numbered claims with verdicts and source links)

Stage 6: Differential Audit
  -> sonar_vs_grok (comparative analysis of both verification reports)

Stage 7: Editorial Approval
  -> editor_approved = true (enables automation eligibility)
```

### 2.2 User Article Pipeline (API Routes)

User-submitted articles via `/api/search/process` and `/api/search/topic`:

```
User Search (/api/search/process):
  -> title, summary, deep_research_article, category, Geo region,
     source_type='user_search', publisher_id, search_keyword, original_url

User Topic (/api/search/topic):
  -> title, summary, deep_research_article, category, Geo region,
     source_type='user_topic', publisher_id
```

These routes perform Grok search + Claude synthesis + INSERT in a single flow. Verification columns (`sonar_pro_check`, `grok_check`, `sonar_vs_grok`) are typically NOT populated for user articles.

---

## 3. Usage Matrix

Shows which platform features read each column.

| Column | Dashboard | Articles Browse | Article Detail | Wizard Step 1 | Create Page | Video Studio | Automation Selector | Podcast Selector | Content Generation | Automation Pipeline |
|--------|:---------:|:---------------:|:--------------:|:-------------:|:-----------:|:------------:|:-------------------:|:----------------:|:-----------------:|:-------------------:|
| `news_id` | X | X | X | X | X | X | X | X | X | X |
| `title` | X | X | X | X | X | X | X | X | X | X |
| `summary` | X | X | X | X | X | | X | X | X | |
| `blurb` | | X | | | | | | | | |
| `deep_research_article` | | | X | X | X | | | X | X | X |
| `category` | X | X | X | X | X | X | X | | | |
| `Geo region` | X | X | X | X | X | X | | | | |
| `trending_velocity` | X | X | X | X | X | X | X | | | |
| `date` | X | X | X | X | X | X | X | X | X | X |
| `created_at` | X | X | X | X | X | X | | | | |
| `image_scrape_url` | X | X | X | X | X | X | | | | |
| `topic_tags` | X | | | | | | | | | |
| `source_type` | | X | X | X | X | X | X | X | | |
| `publisher_id` | | | X | | X | X | X | X | | |
| `editor_approved` | | | | | | | X | | | |
| `news_origin` | | | X | | X | | | | | |
| `original_url` | | | X | X | X | | | | | |
| `sonar_vs_grok` | X | X | | | | | | | | |
| `sonar_pro_check` | | | X | | | | | | | |
| `grok_check` | | | X | | | | | | | |
| `sources` | | | | | | | | | X | X |
| `article_detail_json` | | | X | | | | | | | |
| `search_keyword` | | | | | | | | | | |
| `specific_time` | | | | | | | | | | |
| `id` | | | | | | | | | | |
| `explainer` | | | | | | | | | | |
| `context` | | | | | | | | | | |
| `signal` | | | | | | | | | | |
| `podcast_text` | | | | | | | | | | |
| `updated_at` | | | | | | | | | | |

### Key Files Reference

| Feature | File Path |
|---------|-----------|
| Dashboard | `src/app/dashboard/page.tsx` |
| Articles Browse | `src/app/dashboard/articles/page.tsx` |
| Article Detail | `src/app/dashboard/articles/[id]/page.tsx` |
| Wizard Step 1 | `src/components/wizard/Step1SelectArticle.tsx` |
| Create Page | `src/app/dashboard/create/page.tsx` |
| Video Studio | `src/app/dashboard/video/page.tsx`, `src/components/video/VideoStudio.tsx` |
| Automation Selector | `src/lib/automation/article-selector.ts` |
| ~~Podcast Selector~~ | ~~`src/lib/podcast/article-selector.ts`~~ — deleted with the standalone podcast surface (ENG-243). The live news-roundup podcast FORMAT is a content-pipeline audio format and never used this file. |
| Content Generation | `src/app/api/runs/[id]/content/route.ts` |
| Automation Pipeline | `src/lib/automation/pipeline.ts` |
| Keyword Search Panel | `src/components/wizard/KeywordSearchPanel.tsx` |
| Automation Categories | `src/app/dashboard/automations/wizard/page.tsx`, `src/app/dashboard/automations/[id]/page.tsx` |
| Article Card Display | `src/components/dashboard/DashboardArticleCard.tsx` |
| Article Tabs | `src/components/articles/ArticleTabs.tsx` |

---

## 4. Redundancy Analysis

### Essential (heavily used, cannot remove)

| Column | Reason |
|--------|--------|
| `news_id` | Primary key, FK target, used everywhere |
| `title` | Displayed everywhere, fed to all AI prompts |
| `summary` | Article cards, AI selection, content generation |
| `deep_research_article` | Core content for all AI generation workflows |
| `category` | Filtering, automation criteria, UI navigation |
| `date` | Sorting, recency filtering, automation cutoffs |
| `source_type` | Privacy filter (appears in every query) |
| `publisher_id` | Privacy filter for user articles |
| `image_scrape_url` | Article thumbnails across entire UI |
| `trending_velocity` | UI badges, automation filtering |
| `editor_approved` | Automation pipeline gate |

### Supporting (used in limited contexts, valuable)

| Column | Used In | Notes |
|--------|---------|-------|
| `Geo region` | Article lists, filtering | Displayed but not used in content generation |
| `created_at` | Article sorting | Secondary sort alongside `date` |
| `news_origin` | Article detail page | Source attribution display |
| `original_url` | Article detail, wizard | Important for user-contributed articles |
| `blurb` | Articles browse page | Shorter alternative to `summary` for cards |
| `sources` | Content generation, automation | Fed to AI prompts for source context |
| `sonar_vs_grok` | Dashboard, articles browse | Powers "vibrancy badge" metadata |
| `sonar_pro_check` | Article detail page | Full verification report display |
| `grok_check` | Article detail page | Full verification report display |
| `article_detail_json` | Article detail page | Cached structured analysis |
| `search_keyword` | — | Stored but not displayed; useful for analytics |
| `specific_time` | — | More precise than `date`; not actively queried |

### Legacy / Candidates for Removal

| Column | Reason | Risk of Removal |
|--------|--------|-----------------|
| `id` (bigint) | Legacy sequential ID. `news_id` (UUID) is the actual PK. Not referenced in app code. | **Low** — verify n8n pipeline doesn't depend on it |
| `explainer` | Replaced by `deep_research_article`. Zero app references. | **Low** — check n8n still writes it before dropping |
| `context` | NULL in all sample rows. Zero app references. | **Very low** |
| `signal` | NULL in all sample rows. Zero app references. | **Very low** |
| `podcast_text` | NULL in all sample rows. Zero app references. Podcast system uses `deep_research_article`. | **Very low** |
| `updated_at` | Never queried by the app. Only useful if you need audit trail. | **Low** — standard practice to keep, but unused |

### Potential Consolidation Opportunities

1. **`blurb` vs `summary`**: Both serve similar purposes. `blurb` is a shorter version of `summary`. Consider whether AI can just truncate `summary` instead of storing a separate `blurb`.

2. **`sonar_pro_check` + `grok_check` + `sonar_vs_grok`**: Three large text columns for verification. Could be consolidated into a single `verification_json` JSONB column with structured data, reducing schema bloat while preserving all data.

3. **`specific_time` vs `date`**: `specific_time` is a text-formatted ISO timestamp while `date` is a proper `timestamptz`. If `specific_time` always mirrors `date` with more precision, consider using `date` with full precision and dropping `specific_time`.

4. **`sources` column type mismatch**: Defined as `jsonb` with default `'[]'::jsonb` but sample data shows it stored as a plain URL string. Should be normalized to consistent JSON array format.

---

## 5. Type Definitions

The app has two TypeScript interfaces for news data:

### `NewsArticle` (`src/types/database.ts:116-132`)
```typescript
export interface NewsArticle {
  id: number
  news_id: string
  title: string
  summary: string
  deep_research_article?: string
  category: string
  geo_region: string
  trending_velocity: 'high' | 'medium' | 'low'
  sources: any[]
  date: string
  editor_approved: boolean
  source_type?: 'editorial' | 'user_search' | 'user_topic'
  publisher_id?: string
  search_keyword?: string
  original_url?: string
  topic_tags?: string[] | null
}
```

**Note**: `geo_region` in the type doesn't match the actual column name `"Geo region"` (with space). The `trending_velocity` type says `'high' | 'medium' | 'low'` but actual data uses capitalized values like `"High [...]"` with bracketed evidence.

### `WizardArticle` (`src/types/wizard.ts`)
```typescript
export interface WizardArticle {
  news_id: string
  title: string
  summary?: string | null
  blurb?: string | null
  category?: string | null
  date?: string | null
  created_at?: string | null
  trending_velocity?: string | null
  image_scrape_url?: string | null
  'Geo region'?: string | null
  sonar_vs_grok?: string | null
  news_origin?: string | null
  original_url?: string | null
  deep_research_article?: string | null
  source_type?: string | null
  publisher_id?: string | null
  topic_tags?: string[] | null
}
```

This type is more permissive (all optional, string types) and correctly uses `'Geo region'` with the space.

---

## 6. Privacy Patterns (application-level, not RLS)

User-facing reads apply a consistent privacy filter:

```sql
.or('source_type.eq.editorial,publisher_id.eq.${user.id}')
```

Where it is applied, this means:
- **Editorial articles** (`source_type = 'editorial'`): Visible to all authenticated users
- **User articles** (`source_type = 'user_search'` or `'user_topic'`): Only visible to the creating user

**The database does not enforce this.** RLS is enabled on `news`, but its only SELECT policy
(`news_select_authenticated`) is `USING (true)` for the `authenticated` role — it grants unrestricted
read and never references `publisher_id`. The filter is therefore a per-call-site convention in
application code with no backstop: a new `news` query that omits it is not caught by anything.

That is not hypothetical. `prepareRun` selected a pre-selected article by `news_id` alone, with no
filter, from the day it was written until PR #597 (2026-08-18) — so an article in another client's
private workspace could be generated from by id. It was found by asking whether two layers agreed on
what "accessible" means, not by a security review.

Reads that deliberately do **not** carry the filter, and why they are not gaps:
- **Hydration by id** — rows already reached through an authorized parent (a run's articles, a podcast
  episode's articles). The access decision was made upstream, on the parent.
- **Cron and pipeline reads** — no user in context; they operate over the whole feed by design.
- **Read-after-write** — research re-reading the row it just created.
- **Own-publisher reads** — some paths apply the stricter `.eq('publisher_id', actor)` instead, which
  is narrower than this filter rather than weaker than it.

When adding a `news` read, decide which of those it is. If it is none of them, it is user-facing and
needs the filter.

Additional gates:
- **Automation pipeline**: Adds `.eq('editor_approved', true)` — only editorially-approved articles enter automated content generation
- **Dashboard homepage**: Hardcodes `.eq('source_type', 'editorial')` — only shows editorial content
