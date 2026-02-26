---
title: "feat: Multi-News Podcast Roundup"
type: feat
date: 2026-02-26
brainstorm: docs/brainstorms/2026-02-26-multi-news-podcast-brainstorm.md
---

# Multi-News Podcast Roundup

One-click generation of a 3-5 minute two-person podcast covering top stories from a user-selected news category. User picks a category, hits generate, and gets a HOST + GUEST roundup episode with audio playback and transcript.

## Overview

The A47 platform currently generates podcasts from a single article via the existing `GENERATE_PODCAST_SCRIPT` prompt and TTS pipeline. This feature extends the platform with a **multi-article roundup** format — a dedicated `/dashboard/podcasts` page where users select a news category, the AI auto-selects up to 10 recent articles, generates a conversational two-person script, synthesizes audio with two distinct voices, and delivers a playable episode with full transcript.

**Key architectural decision**: New `podcast_episodes` table (not extending `runs`) + new `GENERATE_NEWS_ROUNDUP_PODCAST` prompt + reuse of existing `PodcastScriptOutput` types and HOST/GUEST TTS synthesis pipeline.

## Problem Statement / Motivation

Publishers want a quick way to produce audio content that covers multiple news stories in a category. The current single-article podcast format requires manual article selection and only covers one story. A one-click category roundup dramatically reduces the effort to produce regular audio content and increases content output volume.

## Proposed Solution

### High-Level Architecture

```
/dashboard/podcasts (new page)
  ├── Category grid (tiles for each news category)
  ├── Optional House Lens selector
  ├── "Generate Podcast" button per category
  │
  ├── POST /api/podcasts/generate (new route)
  │   ├── 1. Query news table → top articles by category
  │   ├── 2. Build multi-article prompt input
  │   ├── 3. Insert podcast_episodes row (status: 'generating_script')
  │   ├── 4. Return 200 immediately (fire-and-forget)
  │   └── Background job:
  │       ├── 5. callOpenRouter(GENERATE_NEWS_ROUNDUP_PODCAST)
  │       ├── 6. Update status → 'synthesizing_audio'
  │       ├── 7. TTS synthesis (HOST + GUEST, batched)
  │       ├── 8. Upload WAV to Supabase audio-files bucket
  │       └── 9. Update status → 'completed' + storage_path
  │
  ├── Frontend polls podcast_episodes.status
  ├── Audio player + transcript display on completion
  └── Episode history list (past episodes, re-playable)
```

### Entity Relationship

```mermaid
erDiagram
    publishers ||--o{ podcast_episodes : "creates"
    podcast_episodes }o--o| lens_versions : "optional lens"
    news ||--o{ podcast_episode_articles : "included in"
    podcast_episodes ||--|{ podcast_episode_articles : "contains"

    podcast_episodes {
        uuid id PK
        uuid publisher_id FK
        uuid lens_version_id FK "nullable"
        string category
        string status "pending|generating_script|synthesizing_audio|completed|failed"
        jsonb script_json "PodcastScriptOutput"
        string storage_path "audio-files bucket path"
        string error_message "nullable"
        string host_voice "e.g. Cherry"
        string guest_voice "e.g. Neil"
        string tts_provider "dashscope|elevenlabs"
        int word_count
        int estimated_duration_seconds
        timestamp created_at
        timestamp completed_at "nullable"
    }

    podcast_episode_articles {
        uuid id PK
        uuid episode_id FK
        int news_id FK
        int display_order
    }
```

## Technical Approach

### Phase 1: Database & Backend Foundation

#### 1.1 Database Migration

**File**: `/supabase/migrations/XXXXXX_create_podcast_episodes.sql`

```sql
-- podcast_episodes table
CREATE TABLE IF NOT EXISTS public.podcast_episodes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  lens_version_id UUID REFERENCES public.lens_versions(id) ON DELETE SET NULL,
  category TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'generating_script', 'synthesizing_audio', 'completed', 'failed')),
  script_json JSONB,
  storage_path TEXT,
  error_message TEXT,
  host_voice TEXT NOT NULL DEFAULT 'Cherry',
  guest_voice TEXT NOT NULL DEFAULT 'Neil',
  tts_provider TEXT NOT NULL DEFAULT 'dashscope',
  word_count INTEGER,
  estimated_duration_seconds INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

-- Join table for episode <-> articles
CREATE TABLE IF NOT EXISTS public.podcast_episode_articles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  episode_id UUID NOT NULL REFERENCES public.podcast_episodes(id) ON DELETE CASCADE,
  news_id INTEGER NOT NULL REFERENCES public.news(id) ON DELETE CASCADE,
  display_order INTEGER NOT NULL DEFAULT 0
);

-- Indexes
CREATE INDEX idx_podcast_episodes_publisher ON public.podcast_episodes(publisher_id);
CREATE INDEX idx_podcast_episodes_status ON public.podcast_episodes(status);
CREATE INDEX idx_podcast_episode_articles_episode ON public.podcast_episode_articles(episode_id);

-- RLS
ALTER TABLE public.podcast_episodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.podcast_episode_articles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own episodes"
  ON public.podcast_episodes FOR SELECT
  USING (auth.uid() = publisher_id);

CREATE POLICY "Users can insert own episodes"
  ON public.podcast_episodes FOR INSERT
  WITH CHECK (auth.uid() = publisher_id);

CREATE POLICY "Users can update own episodes"
  ON public.podcast_episodes FOR UPDATE
  USING (auth.uid() = publisher_id);

CREATE POLICY "Users can delete own episodes"
  ON public.podcast_episodes FOR DELETE
  USING (auth.uid() = publisher_id);

-- Episode articles inherit access through episode ownership
CREATE POLICY "Users can view own episode articles"
  ON public.podcast_episode_articles FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.podcast_episodes
      WHERE id = episode_id AND publisher_id = auth.uid()
    )
  );

CREATE POLICY "Service role can manage episode articles"
  ON public.podcast_episode_articles FOR ALL
  USING (true)
  WITH CHECK (true);
```

#### 1.2 TypeScript Types

**File**: `/src/types/podcast.ts` (new)

```typescript
export interface PodcastEpisode {
  id: string
  publisher_id: string
  lens_version_id: string | null
  category: string
  status: 'pending' | 'generating_script' | 'synthesizing_audio' | 'completed' | 'failed'
  script_json: PodcastScriptOutput | null
  storage_path: string | null
  error_message: string | null
  host_voice: string
  guest_voice: string
  tts_provider: 'dashscope' | 'elevenlabs'
  word_count: number | null
  estimated_duration_seconds: number | null
  created_at: string
  completed_at: string | null
  // Joined
  podcast_episode_articles?: PodcastEpisodeArticle[]
}

export interface PodcastEpisodeArticle {
  id: string
  episode_id: string
  news_id: number
  display_order: number
  // Joined
  news?: NewsArticle
}

// Category config for the UI grid
export const PODCAST_CATEGORIES = [
  'Technology',
  'Politics',
  'Business',
  'Science',
  'Lifestyle',
  'Sports',
  'Entertainment',
] as const

export type PodcastCategory = typeof PODCAST_CATEGORIES[number]
```

#### 1.3 Multi-Article Selector

**File**: `/src/lib/podcast/article-selector.ts` (new)

```typescript
export async function selectArticlesForRoundup(
  category: string,
  publisherId: string,
  client: SupabaseClient,
  options?: { maxArticles?: number; recencyDays?: number }
): Promise<NewsArticle[]>
```

- Query `news` table: `category ILIKE '%{category}%'` (fuzzy match for AI-categorized text)
- Filter: `source_type IN ('editorial', 'user_search')` + privacy filter for publisher
- Order by `date DESC`
- Limit to `maxArticles` (default 10)
- Recency window: `recencyDays` (default 7)
- **Minimum 3 articles** required — return empty array if fewer (caller shows error)

#### 1.4 New AI Prompt

**File**: `/src/lib/ai/audio-prompts.ts` (extend)

Add `GENERATE_NEWS_ROUNDUP_PODCAST` prompt:

- **Input**: Array of article summaries (title, summary, category, date per article), optional lens markdown, category name
- **Output**: Same `PodcastScriptOutput` JSON schema (HOST/GUEST `dialogue` arrays within `segments`)
- **Target**: 450-750 words (3-5 min at ~150 WPM)
- **Structure**: Opening → Story 1 → Story 2 → ... → Story N → Wrap-up & Takeaways → Close
- **Tone**: Conversational news anchor style (or lens-filtered if lens provided)
- **Max tokens**: 8192

Register in `AUDIO_FORMAT_PROMPTS` map and `getAudioFormatMaxTokens()`.

Export from `/src/lib/ai/index.ts` barrel.

#### 1.5 API Route — Generate Podcast

**File**: `/src/app/api/podcasts/generate/route.ts` (new)

```
POST /api/podcasts/generate
Body: { category: string, lensVersionId?: string }
Response: { episodeId: string }
```

**Synchronous phase** (within HTTP request):
1. Auth check (`createClient()` + `getUser()`)
2. Validate category is in `PODCAST_CATEGORIES`
3. Call `selectArticlesForRoundup(category, user.id, client)` — fail if < 3 articles
4. Insert `podcast_episodes` row with `status: 'pending'`, get `episodeId`
5. Insert `podcast_episode_articles` join rows
6. Return `{ episodeId }` immediately

**Fire-and-forget** (not awaited, with `.catch()`):
1. Update status → `'generating_script'`
2. Build multi-article prompt input from article summaries
3. If `lensVersionId`: fetch lens markdown
4. Call `callOpenRouter()` with `GENERATE_NEWS_ROUNDUP_PODCAST`
5. Parse response with `parseAIResponse()`
6. Store `script_json`, `word_count`, `estimated_duration_seconds`
7. Update status → `'synthesizing_audio'`
8. TTS synthesis: iterate segments → dialogue turns, assign HOST/GUEST voices
   - Use `getProvider()` from `tts-provider.ts`
   - Batch chunks at 3 concurrent DashScope calls
   - `interleaveWithSilence()` with 0.5s between turns, 1.0s between story segments
9. Upload final WAV to `audio-files/{publisher_id}/podcasts/{episode_id}/episode.wav`
10. Update `storage_path`, status → `'completed'`, `completed_at`
11. On any error: update status → `'failed'`, `error_message`

**Critical**: Use `createServiceClient()` for all DB updates in the background job (RLS bypass for service role).

#### 1.6 API Route — Poll Episode Status

**File**: `/src/app/api/podcasts/[id]/route.ts` (new)

```
GET /api/podcasts/:id
Response: PodcastEpisode (with fresh signed audio URL if completed)
```

- Auth check + ownership check (`publisher_id = user.id`)
- If `status === 'completed'` and `storage_path` exists: generate fresh signed URL (3600s)
- Return episode data with `audio_url` field added dynamically

#### 1.7 API Route — List Episodes

**File**: `/src/app/api/podcasts/route.ts` (new)

```
GET /api/podcasts?category=Technology
Response: PodcastEpisode[] (with joined article titles)
```

- Auth check
- Query `podcast_episodes` filtered by `publisher_id = user.id`
- Optional `category` query param filter
- Order by `created_at DESC`
- Join `podcast_episode_articles` → `news` for article titles
- Generate fresh signed URLs for all completed episodes

### Phase 2: Frontend — Podcast Page

#### 2.1 Page & Layout

**File**: `/src/app/dashboard/podcasts/page.tsx` (new)

Server component that renders the podcast page within the dashboard layout.

#### 2.2 Podcast Page Client Component

**File**: `/src/components/podcast/PodcastPageClient.tsx` (new)

**Layout**:
- Top: Optional lens selector (dropdown, default "No lens")
- Middle: Category grid (responsive tiles, 2-3 columns)
  - Each tile: category name, article count badge, "Generate" button
  - Generating state: spinner + stage label on the tile
- Bottom: Episode history list
  - Cards with: category badge, date, duration, article count, play button
  - Expandable transcript (reuse `PodcastScriptDisplay` component)

#### 2.3 Polling Hook

**File**: `/src/components/podcast/usePodcastPolling.ts` (new)

```typescript
export function usePodcastPolling(episodeId: string | null): {
  episode: PodcastEpisode | null
  isPolling: boolean
  error: string | null
}
```

- Poll `GET /api/podcasts/:id` every 5 seconds via `setTimeout` chain (not `setInterval`)
- Stop when `status === 'completed'` or `status === 'failed'`
- 180-second timeout watchdog
- Use refs for closure-safe state access
- Cleanup on unmount via `useEffect` return

#### 2.4 Audio Player Integration

Reuse existing `AudioPlayer` component from `/src/components/content-display/AudioPlayer.tsx`. Pass the fresh signed URL from the poll/list response.

#### 2.5 Transcript Display

Reuse existing `PodcastScriptDisplay` component from `/src/components/content-display/PodcastScriptDisplay.tsx`. Pass `script_json` from the episode data. Each segment maps to a story — display article title as a segment header for attribution.

#### 2.6 Category Tile Component

**File**: `/src/components/podcast/CategoryTile.tsx` (new)

- Displays category name + icon
- Shows count of available articles (fetched on mount)
- "Generate Podcast" button
- States: idle, generating (with stage label), error
- Disabled if < 3 articles available

### Phase 3: Navigation & Integration

#### 3.1 Sidebar Nav

**File**: `/src/components/dashboard/DashboardNav.tsx` (modify)

Add to `navItems` array:
```typescript
{ label: 'Podcasts', href: '/dashboard/podcasts', icon: Radio }
```

Import `Radio` from `lucide-react` (distinct from existing icons).

#### 3.2 Dashboard Header

**File**: `/src/components/dashboard/DashboardHeader.tsx` (modify)

Add to `PAGE_TITLES`:
```typescript
'/dashboard/podcasts': 'Podcasts'
```

#### 3.3 CLAUDE.md Update

Update sidebar count from 8 to 9 items. Add Podcasts to the sidebar nav list.

## Acceptance Criteria

### Functional Requirements

- [x] User can visit `/dashboard/podcasts` and see a grid of news categories
- [x] Each category tile shows the count of available recent articles
- [x] Categories with fewer than 3 articles show disabled/unavailable state
- [x] User can optionally select a House Lens before generating
- [x] Clicking "Generate Podcast" triggers fire-and-forget background job
- [x] Frontend polls and displays generation progress (stage labels)
- [x] Completed episode shows audio player with playback controls
- [x] Completed episode shows HOST/GUEST transcript with article attribution
- [x] Episode history is browsable — past episodes remain playable (fresh signed URLs)
- [x] `podcast_episodes` table has RLS enforcing publisher ownership
- [x] Background job sets terminal status (`completed`/`failed`) in all code paths
- [x] Failed episodes show error message and allow retry

### Non-Functional Requirements

- [x] TTS synthesis uses batched concurrent calls (max 3 simultaneous DashScope)
- [x] Audio URLs are stored as `storage_path`, not signed URLs (signed URLs generated on demand)
- [x] Background job uses `createServiceClient()` for DB updates
- [x] Polling uses `setTimeout` chains with 180s timeout watchdog
- [x] No double-generation: disable generate button while an episode is in progress for that category

## Dependencies & Risks

| Risk | Mitigation |
|---|---|
| TTS synthesis timeout on Vercel (60s default) | Fire-and-forget pattern — HTTP returns immediately, background job is not bounded by route timeout. If background job fails silently, terminal status update in `.catch()` ensures no stuck rows. |
| Category name mismatch (AI categorizes as "Tech" vs "Technology") | Use `ILIKE '%category%'` for fuzzy matching in article selector |
| Fewer than 3 articles in a category | Validate before generation, show disabled tile with "Not enough articles" message |
| Signed URL expiration for history episodes | Store `storage_path` in DB, generate fresh signed URL on every page load |
| DashScope rate limiting | Batch TTS calls at 3 concurrent max, sequential batches |
| Double-click race condition | Frontend disables button on click, backend checks for in-progress episode for same category before creating |

## Success Metrics

- Users can generate a podcast episode in under 3 minutes (end-to-end)
- Audio plays without interruption on the podcast page and from history
- Episodes cover 3-10 articles accurately per category

## References & Research

### Internal References
- Brainstorm: [docs/brainstorms/2026-02-26-multi-news-podcast-brainstorm.md](docs/brainstorms/2026-02-26-multi-news-podcast-brainstorm.md)
- Existing podcast prompt: [src/lib/ai/audio-prompts.ts](src/lib/ai/audio-prompts.ts) — `GENERATE_PODCAST_SCRIPT`
- Podcast types: [src/types/audio-content.ts](src/types/audio-content.ts) — `PodcastScriptOutput`
- TTS audio route: [src/app/api/runs/[id]/audio/route.ts](src/app/api/runs/%5Bid%5D/audio/route.ts)
- TTS provider: [src/lib/ai/tts-provider.ts](src/lib/ai/tts-provider.ts)
- Article selector: [src/lib/automation/article-selector.ts](src/lib/automation/article-selector.ts)
- Automation TTS: [src/lib/automation/pipeline.ts](src/lib/automation/pipeline.ts) — `synthesizeAudioForRun()`
- Content route: [src/app/api/runs/[id]/content/route.ts](src/app/api/runs/%5Bid%5D/content/route.ts)
- Sidebar nav: [src/components/dashboard/DashboardNav.tsx](src/components/dashboard/DashboardNav.tsx)
- Audio player: [src/components/content-display/AudioPlayer.tsx](src/components/content-display/AudioPlayer.tsx)
- Podcast display: [src/components/content-display/PodcastScriptDisplay.tsx](src/components/content-display/PodcastScriptDisplay.tsx)

### Institutional Learnings Applied
- Fire-and-forget + polling: [docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md](docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md)
- DashScope batching: [docs/solutions/integration-issues/dashscope-t2i-storyboard-images-fire-and-forget-polling.md](docs/solutions/integration-issues/dashscope-t2i-storyboard-images-fire-and-forget-polling.md)
- Column mismatch prevention: [docs/solutions/logic-errors/publishers-table-column-mismatch-silent-failure.md](docs/solutions/logic-errors/publishers-table-column-mismatch-silent-failure.md)
- Navigation wiring checklist: [docs/solutions/ui-bugs/brand-knowledge-page-missing-from-navigation.md](docs/solutions/ui-bugs/brand-knowledge-page-missing-from-navigation.md)
