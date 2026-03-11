---
title: "feat: Merge Podcast into Audio Wizard"
type: feat
status: active
date: 2026-03-11
origin: docs/brainstorms/2026-03-11-merge-podcast-into-audio-wizard-brainstorm.md
---

# feat: Merge Podcast into Audio Wizard

## Overview

Merge the standalone `/dashboard/podcasts` page (News Roundup Podcast) into the content creation wizard as a 4th audio format. Remove the separate podcast route. All audio content — Audio Short, Audio Essay, Podcast (2-person), and News Roundup — lives under a unified workflow with shared TTS infrastructure, hardcoded Ali/Aisha voices, and no storyboard step.

## Problem Statement

The podcast system duplicates infrastructure that already exists in the wizard:
- **3 copies of TTS orchestration code** (podcast route, wizard audio route, automation pipeline)
- **Separate data model** (`podcast_episodes` table vs `runs`/`content_outputs`)
- **Separate UI** (`/dashboard/podcasts` vs wizard flow)
- **Inconsistent voice handling** (hardcoded Aiden/Jennifer vs user-selectable)
- **No library integration** (podcast episodes invisible in `/dashboard/library`)

## Proposed Solution

1. Add "News Roundup Podcast" as a `format_specs` row under the `audio` category
2. When selected, the seed article from Step 1 drives topic extraction + web search for related articles
3. Skip storyboard for all audio formats (already implemented via `shouldSkipStoryboard`)
4. Add script review + edit phase before TTS synthesis
5. Hardcode Ali (narrator/HOST) + Aisha (GUEST) for all audio formats
6. Consolidate TTS orchestration into a shared utility
7. Migrate existing `podcast_episodes` to `runs`/`content_outputs`
8. Remove `/dashboard/podcasts` route, API routes, and sidebar link

## Technical Approach

### Architecture

```
┌─────────────────────────────────────────────────────────┐
│ Content Creation Wizard                                  │
│                                                          │
│ Step 1: Article ─► Step 2: Lens ─► Step 3: Format       │
│                                         │                │
│                              ┌──────────┴──────────┐     │
│                              │  Audio Category     │     │
│                              │  - Audio Short      │     │
│                              │  - Audio Essay      │     │
│                              │  - Podcast 2-person │     │
│                              │  - News Roundup ◄───┼─NEW │
│                              └──────────┬──────────┘     │
│                                         │                │
│         [If News Roundup: trigger article discovery]     │
│                                         │                │
│ Step 4: Angle ─► [SKIP Storyboard] ─► Step 5/6:        │
│                                    Script Review + Edit  │
│                                         │                │
│                               [User approves script]     │
│                                         │                │
│                               TTS Synthesis (Ali/Aisha)  │
│                                         │                │
│                               Output → Library           │
└─────────────────────────────────────────────────────────┘
```

### Data Model (ERD)

```mermaid
erDiagram
    runs ||--o{ run_articles : "has many"
    runs ||--o{ content_outputs : "has many"
    runs }o--|| format_specs : "belongs to"
    runs }o--o| news : "seed article"
    run_articles }o--|| news : "discovered article"

    runs {
        uuid id PK
        uuid publisher_id FK
        uuid news_id FK "seed article (nullable)"
        uuid lens_version_id FK
        uuid format_spec_id FK
        text status
        int selected_angle_index
        text voice_name
        timestamp created_at
    }

    run_articles {
        uuid id PK
        uuid run_id FK
        uuid news_id FK "no FK constraint - news managed externally"
        int display_order
        text relevance_reason "why AI selected this article"
        timestamp created_at
    }

    content_outputs {
        uuid id PK
        uuid run_id FK
        jsonb content "AudioScriptOutput or PodcastScriptOutput"
        jsonb audio_file "AudioFileMetadata"
        int version_number
        boolean is_current
        text status
    }

    format_specs {
        uuid id PK
        text spec_name "e.g. News Roundup Podcast"
        text format "audio"
        jsonb spec_details
        boolean is_active
    }

    news {
        uuid id PK
        text title
        text summary
        text original_url
    }
```

### Implementation Phases

#### Phase 1: Foundation (Safe refactors, no user-facing change)

**1a. Add `maxDuration` to audio route**
- File: `src/app/api/runs/[id]/audio/route.ts`
- Add `export const maxDuration = 120` at top level
- This is a prerequisite — without it, all audio TTS times out on Vercel for content >1 minute
- Already documented as P2 active issue in CLAUDE.md

**1b. TTS consolidation**
- Create: `src/lib/audio/synthesize-audio.ts`
- Extract shared orchestration logic into:

```typescript
// src/lib/audio/synthesize-audio.ts
interface SynthesizeAudioOptions {
  hostVoice: VoiceConfig
  guestVoice?: VoiceConfig
  silenceGapMs?: number  // default 750ms
  formatName?: string    // for TTS instruction lookup
}

export async function synthesizeAudio(
  script: AudioScriptOutput | PodcastScriptOutput,
  options: SynthesizeAudioOptions
): Promise<{ buffer: Buffer; metadata: AudioFileMetadata }>
```

- Refactor callers:
  - `src/app/api/runs/[id]/audio/route.ts` — use `synthesizeAudio()` with hardcoded Ali/Aisha
  - `src/lib/automation/pipeline.ts` — use `synthesizeAudio()` with `resolveAutomationVoice()` result
  - `src/app/api/podcasts/generate/route.ts` — use `synthesizeAudio()` (temporary, removed in Phase 5)
- Shared utility accepts voice configs as params — automation preserves its own voice resolution
- Test: existing audio generation still works for all formats

**1c. Create `format_specs` row for News Roundup**
- Migration: `supabase/migrations/YYYYMMDD_add_news_roundup_format_spec.sql`

```sql
INSERT INTO format_specs (spec_name, format, spec_details, is_active, automation_eligible)
VALUES (
  'News Roundup Podcast',
  'audio',
  '{"duration": "3-5 min", "speakers": 2, "style": "news roundup", "multi_article": true}'::jsonb,
  true,
  false  -- exclude from automation until multi-article automation support is built
);
```

- Verify `AUDIO_FORMAT_PROMPTS` key `'News Roundup Podcast'` matches exactly (it already does in `audio-prompts.ts:488`)

**1d. Create `run_articles` join table**
- Migration: `supabase/migrations/YYYYMMDD_create_run_articles.sql`

```sql
CREATE TABLE run_articles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  news_id UUID NOT NULL,  -- no FK: news rows may be managed by n8n/external
  display_order INT NOT NULL DEFAULT 0,
  relevance_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_run_articles_run_id ON run_articles(run_id);

-- RLS: access inherited through run ownership
ALTER TABLE run_articles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own run articles"
  ON run_articles FOR SELECT
  USING (run_id IN (SELECT id FROM runs WHERE publisher_id = auth.uid()));

CREATE POLICY "Users can insert their own run articles"
  ON run_articles FOR INSERT
  WITH CHECK (run_id IN (SELECT id FROM runs WHERE publisher_id = auth.uid()));

CREATE POLICY "Users can delete their own run articles"
  ON run_articles FOR DELETE
  USING (run_id IN (SELECT id FROM runs WHERE publisher_id = auth.uid()));
```

- No FK on `news_id` — learned from podcast implementation (see `docs/solutions/architecture-decisions/podcast-generation-topic-driven-article-selection-refactor.md`)

#### Phase 2: Backend — Multi-Article Content Generation

**2a. Extend content route for multi-article support**
- File: `src/app/api/runs/[id]/content/route.ts`
- When format is "News Roundup Podcast":
  1. Fetch seed article from `runs.news_id` (existing)
  2. Fetch additional articles from `run_articles` join table
  3. Construct multi-article prompt context (article summaries + titles)
  4. Use `GENERATE_NEWS_ROUNDUP_PODCAST` system prompt
  5. Pass all articles as user prompt context

```typescript
// Inside the audio content generation branch
const isRoundup = format.spec_name === 'News Roundup Podcast'

let articleContext: string
if (isRoundup) {
  // Fetch additional articles from run_articles
  const { data: runArticles } = await supabase
    .from('run_articles')
    .select('news_id, display_order')
    .eq('run_id', run.id)
    .order('display_order')

  const allNewsIds = [
    run.news_id,
    ...(runArticles?.map(ra => ra.news_id) ?? [])
  ].filter(Boolean)

  const { data: articles } = await supabase
    .from('news')
    .select('id, title, summary, source_name')
    .in('id', allNewsIds)

  articleContext = articles?.map((a, i) =>
    `STORY ${i + 1}: ${a.title}\nSource: ${a.source_name}\n${a.summary}`
  ).join('\n\n---\n\n') ?? ''
} else {
  articleContext = `${news.title}\n${news.summary}`
}
```

**2b. Create article discovery API route**
- Create: `src/app/api/runs/[id]/discover-articles/route.ts`
- POST endpoint triggered when News Roundup format is selected
- Flow:
  1. Extract topic/theme from seed article (AI call via `callOpenRouter`)
  2. Search for related articles using existing `/api/search/keyword` pipeline logic
  3. Deduplicate: compare discovered URLs against seed article's `original_url`
  4. Process discovered articles via `/api/search/process` pipeline logic (scrape + summarize + insert into `news`)
  5. Insert into `run_articles` join table with `relevance_reason`
  6. Return discovered articles list for UI display
- Add `export const maxDuration = 120` — article processing is slow (10-30s per article)

```typescript
// POST /api/runs/[id]/discover-articles
export async function POST(req, { params }) {
  const run = await fetchRunWithOwnershipCheck(params.id)
  const seedArticle = await fetchNews(run.news_id)

  // Step 1: Extract topic from seed article
  const topic = await extractTopicFromArticle(seedArticle)

  // Step 2: Search web for related articles
  const searchResults = await searchForArticles(topic) // reuse Grok search

  // Step 3: Deduplicate against seed URL
  const filtered = searchResults.filter(r => r.url !== seedArticle.original_url)

  // Step 4: Process articles (scrape + summarize + insert into news)
  const processedArticles = await processArticles(filtered.slice(0, 7))

  // Step 5: Insert into run_articles
  await insertRunArticles(run.id, processedArticles)

  return NextResponse.json({
    topic,
    articles: processedArticles,
    status: 'complete'
  })
}
```

- **Zero results handling**: If web search returns 0 articles, return `{ topic, articles: [], status: 'no_results' }`. Frontend shows warning: "No related articles found. Your roundup will be based on the seed article only." User can proceed or switch format.

#### Phase 3: Wizard UI Changes

**3a. Extend `WizardData` type**
- File: `src/types/wizard.ts`
- Add `additionalArticles` field:

```typescript
export interface WizardData {
  article: WizardArticle | null
  additionalArticles: WizardArticle[] | null  // NEW: discovered articles for roundup
  lens: WizardLens | null
  format: WizardFormatSpec | null
  // ... rest unchanged
}
```

- Add to `STEP_DOWNSTREAM_FIELDS` under `format`:

```typescript
format: ['angles', 'storyboard', 'content', 'runId', 'generatedImages',
         'videoType', 'presenterConfig', 'additionalArticles'],  // ADD additionalArticles
```

**3b. Step 3 format selection — trigger article discovery**
- File: `src/components/wizard/Step3SelectFormat.tsx`
- When "News Roundup Podcast" is selected and run is created:
  1. Fire POST to `/api/runs/[id]/discover-articles`
  2. Show loading indicator in right panel: "Finding related stories..."
  3. On completion, show discovered articles informationally (non-blocking)
  4. Store results in `wizardData.additionalArticles`
- Right panel during discovery: Replace `FormatPreviewCard` with a `DiscoveredArticlesPanel` showing:
  - Seed article (highlighted)
  - Loading spinner → discovered articles list
  - Article count: "Found 5 related stories"
- User can proceed to Step 4 while discovery runs, but content generation (Step 5/6) must wait for completion

**3c. Script review + edit phase in Step 6/7**
- File: `src/components/wizard/Step6GenerateContent.tsx` (extend, not new component)
- For audio formats, implement two-phase UI:

**Phase A — Script Review:**
  - Script generation fires automatically (or on button click) after angle selection
  - Display script using existing `PodcastScriptDisplay` / `AudioScriptDisplay` components
  - Add inline text editing for each segment/dialogue turn
  - "Approve & Generate Audio" button gates TTS synthesis
  - "Regenerate Script" button re-runs content generation

**Phase B — Audio Generation:**
  - After script approval, TTS synthesis runs with hardcoded Ali/Aisha voices
  - Show progress: "Synthesizing audio..."
  - On completion, show `AudioPlayer` with download/share options

**3d. Remove voice selection UI**
- File: `src/components/wizard/Step6GenerateContent.tsx`
- Remove: `stockVoices`, `selectedVoice`, `selectedGuestVoice`, `selectedProvider`, `clonedVoices`, `selectedClonedVoice`, `useClonedVoice` state and related UI
- The audio route receives hardcoded voice configs from the frontend:

```typescript
const HARDCODED_HOST_VOICE: VoiceConfig = {
  voiceId: 'Ali',
  provider: 'dashscope-custom',
  model: 'qwen-tts-vd'
}
const HARDCODED_GUEST_VOICE: VoiceConfig = {
  voiceId: 'Aisha',
  provider: 'dashscope-custom',
  model: 'qwen-tts-vd'
}
```

**3e. Article discovery synchronization gate**
- In the script generation trigger (Step 5/6), check if article discovery is complete:

```typescript
// Before triggering content generation for News Roundup
if (isNewsRoundup && discoveryStatus !== 'complete') {
  // Show: "Waiting for article discovery to complete..."
  // Poll or await completion before allowing script generation
  return
}
```

- This prevents generating a roundup script with incomplete source material
- Non-roundup formats skip this check entirely

#### Phase 4: Data Migration

**4a. Migration script**
- Migration: `supabase/migrations/YYYYMMDD_migrate_podcast_episodes_to_runs.sql`

```sql
-- Step 1: Get or create the News Roundup format_spec ID
-- (Should already exist from Phase 1c migration)

-- Step 2: Migrate completed episodes to runs
INSERT INTO runs (id, publisher_id, news_id, lens_version_id, format_spec_id, status, created_at, completed_at)
SELECT
  pe.id,  -- preserve original UUID for traceability
  pe.publisher_id,
  (SELECT pea.news_id FROM podcast_episode_articles pea
   WHERE pea.episode_id = pe.id ORDER BY pea.display_order LIMIT 1),
  COALESCE(pe.lens_version_id, (
    -- fallback: use publisher's first active lens version if episode had no lens
    SELECT lv.id FROM lens_versions lv
    JOIN lenses l ON l.id = lv.lens_id
    WHERE l.publisher_id = pe.publisher_id AND lv.is_current = true
    LIMIT 1
  )),
  (SELECT id FROM format_specs WHERE spec_name = 'News Roundup Podcast'),
  'completed',
  pe.created_at,
  pe.completed_at
FROM podcast_episodes pe
WHERE pe.status = 'completed';

-- Step 3: Migrate additional articles to run_articles
INSERT INTO run_articles (run_id, news_id, display_order)
SELECT
  pea.episode_id,  -- now matches runs.id
  pea.news_id,
  pea.display_order
FROM podcast_episode_articles pea
JOIN podcast_episodes pe ON pe.id = pea.episode_id
WHERE pe.status = 'completed'
  AND pea.display_order > 1;  -- skip first article (already in runs.news_id)

-- Step 4: Migrate content_outputs (script + audio metadata)
INSERT INTO content_outputs (run_id, content, audio_file, version_number, is_current, status, created_at)
SELECT
  pe.id,
  pe.script_json,
  jsonb_build_object(
    'storage_path', pe.storage_path,
    'duration_seconds', pe.estimated_duration_seconds,
    'word_count', pe.word_count,
    'tts_provider', pe.tts_provider,
    'host_voice', pe.host_voice,
    'guest_voice', pe.guest_voice
  ),
  1,
  true,
  'final',
  pe.completed_at
FROM podcast_episodes pe
WHERE pe.status = 'completed'
  AND pe.storage_path IS NOT NULL;

-- Step 5: Add traceability column (for rollback window)
ALTER TABLE runs ADD COLUMN IF NOT EXISTS migrated_from_episode_id UUID;
UPDATE runs SET migrated_from_episode_id = id
WHERE id IN (SELECT id FROM podcast_episodes WHERE status = 'completed');
```

**4b. Keep old tables during rollback window (2 weeks)**
- Do NOT drop `podcast_episodes` or `podcast_episode_articles` in this migration
- Create a separate follow-up migration to drop them after verification
- Mark old tables with a comment: `COMMENT ON TABLE podcast_episodes IS 'DEPRECATED: migrated to runs/content_outputs. Safe to drop after 2026-03-25.'`

**4c. Handle audio file deletion for migrated runs**
- In the run delete handler, read `storage_path` from `content_outputs.audio_file` metadata
- Do NOT construct path from convention — use the stored path directly
- This ensures both old-pattern paths (`{uid}/podcasts/{id}/episode.wav`) and new-pattern paths (`{uid}/{runId}/v1/audio.wav`) are cleaned up correctly

#### Phase 5: Cleanup

**5a. Remove podcast routes and components**
- Delete: `src/app/dashboard/podcasts/page.tsx`
- Delete: `src/components/podcast/PodcastPageClient.tsx`
- Delete: `src/components/podcast/usePodcastPolling.ts`
- Delete: `src/app/api/podcasts/generate/route.ts`
- Delete: `src/app/api/podcasts/[id]/route.ts`
- Delete: `src/lib/podcast/article-selector.ts` (if not reused)

**5b. Add redirect for bookmarks**
- Create: `src/app/dashboard/podcasts/page.tsx` (minimal redirect)

```typescript
import { redirect } from 'next/navigation'
export default function PodcastsRedirect() {
  redirect('/dashboard/library?format=audio')
}
```

**5c. Update sidebar navigation**
- File: `src/components/dashboard/DashboardNav.tsx`
- Remove: `{ label: 'Podcasts', href: '/dashboard/podcasts', icon: Radio }`

**5d. Update CLAUDE.md**
- Remove podcast-specific sections
- Add News Roundup to the audio format documentation
- Update file path references

## System-Wide Impact

### Interaction Graph

- **Step 3 format selection** → creates `runs` row → triggers `discover-articles` API → web search → article processing → `run_articles` inserts
- **Content generation** → reads `runs` + `run_articles` → constructs multi-article prompt → AI generates script → saves to `content_outputs`
- **TTS synthesis** → reads `content_outputs.content` → calls shared `synthesizeAudio()` → uploads to `audio-files` bucket → updates `content_outputs.audio_file`
- **Library display** → queries `runs` + `content_outputs` + `format_specs` → renders format-specific UI

### Error & Failure Propagation

- **Article discovery failure**: Non-blocking. If web search fails, user proceeds with seed article only. Warning shown in UI.
- **Content generation failure**: Same as existing audio — error banner in Step 6, "Regenerate" button available.
- **TTS synthesis failure**: Same as existing — catch block returns error, `content_outputs` status stays at script phase.
- **Migration failure**: Old tables preserved. Rollback = delete migrated rows from `runs`/`content_outputs`/`run_articles` where `migrated_from_episode_id IS NOT NULL`.

### State Lifecycle Risks

- **Partial article discovery**: If discovery is interrupted (page close, network error), `run_articles` may have partial data. Content route should work with whatever articles are available — do not fail if count < expected.
- **Stale wizard state**: `additionalArticles` cleared via `STEP_DOWNSTREAM_FIELDS` on format change. No orphaned state.
- **Run deletion**: Delete handler must cascade to `run_articles` (handled by FK `ON DELETE CASCADE`) and clean up audio files using stored `storage_path`.

### API Surface Parity

- New route: `POST /api/runs/[id]/discover-articles` — only called by wizard for News Roundup
- Modified route: `POST /api/runs/[id]/content` — new multi-article branch for News Roundup
- Modified route: `POST /api/runs/[id]/audio` — uses shared `synthesizeAudio()`, hardcoded voices
- Removed routes: `POST /api/podcasts/generate`, `GET/DELETE /api/podcasts/[id]`

### Integration Test Scenarios

1. **Full News Roundup flow**: Select article → lens → News Roundup format → verify article discovery fires → select angle → verify script contains multiple articles → approve → verify TTS produces audio with two voices → verify appears in library
2. **Zero discovered articles**: Select niche seed article → News Roundup → web search returns nothing → verify warning shown → verify can proceed with single-article roundup
3. **Format switch mid-flow**: Select News Roundup → articles discovered → go back → switch to Audio Short → verify `additionalArticles` cleared → verify single-article content generation
4. **Migrated episode in library**: Run migration → verify old podcast episode appears in library → verify audio playback works → verify delete cleans up old-pattern storage path
5. **Automation pipeline**: Verify automation audio generation still works with shared TTS utility and brand-kit voice resolution

## Acceptance Criteria

### Functional Requirements

- [ ] "News Roundup Podcast" appears as an audio format option in Step 3
- [ ] Selecting News Roundup triggers article discovery from the seed article
- [ ] Discovered articles shown informationally in the right panel (non-blocking)
- [ ] Script generation uses all source articles (seed + discovered) for News Roundup
- [ ] Script review + edit phase works for ALL audio formats (not just roundup)
- [ ] "Approve & Generate Audio" button gates TTS synthesis
- [ ] Inline script editing works for both `AudioScriptOutput` and `PodcastScriptOutput`
- [ ] All audio formats use hardcoded Ali (single/HOST) + Aisha (GUEST) voices
- [ ] Voice selection UI is removed from Step 6/7
- [ ] Generated audio appears in `/dashboard/library` with correct format label
- [ ] Existing podcast episodes are migrated and visible in library
- [ ] Audio playback works for migrated episodes (old storage path pattern)
- [ ] `/dashboard/podcasts` redirects to `/dashboard/library?format=audio`
- [ ] Sidebar "Podcasts" link is removed
- [ ] Zero discovered articles shows warning, allows proceeding with seed article only

### Non-Functional Requirements

- [ ] `maxDuration = 120` on audio route and discover-articles route
- [ ] TTS consolidation: single `synthesizeAudio()` used by wizard, automation, and (temporarily) podcast route
- [ ] Automation pipeline voice resolution (`resolveAutomationVoice`) preserved
- [ ] Article discovery completes before script generation can start
- [ ] Migration preserves all completed episode data (script, audio, articles)
- [ ] Old tables retained for 2-week rollback window
- [ ] No FK constraint on `run_articles.news_id` (external table)

### Quality Gates

- [ ] All existing audio format tests pass after TTS refactor
- [ ] Migration tested against staging DB copy before production
- [ ] Library correctly displays both new and migrated audio content
- [ ] Back-navigation clears `additionalArticles` correctly

## Dependencies & Prerequisites

| Dependency | Status | Notes |
|------------|--------|-------|
| `maxDuration` on audio route | P2 active issue | Must ship first — blocks all audio TTS |
| `format_specs` row | New migration | Must exist before UI shows News Roundup |
| `run_articles` table | New migration | Must exist before article discovery API |
| Shared `synthesizeAudio()` | Phase 1b | Must be stable before removing podcast routes |
| Web search pipeline | Exists | `/api/search/keyword` + `/api/search/process` already working |
| `shouldSkipStoryboard` for audio | Exists | Already returns `true` for `audio` category |

## Risk Analysis & Mitigation

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Article discovery too slow (>30s) | High | Medium | `maxDuration = 120`, show progress UI, allow proceeding with partial results |
| TTS synthesis timeout | Medium | High | `maxDuration = 120` export (Phase 1a) |
| Migration data loss | Low | High | Keep old tables 2 weeks, `migrated_from_episode_id` traceability |
| Voice selection removal breaks users | Low | Medium | Users haven't customized voices extensively; hardcoded voices are an upgrade (custom > stock) |
| Automation pipeline regression | Medium | High | Shared TTS utility accepts voice params; automation uses its own voice resolver |
| Stale `additionalArticles` after format switch | Low | Low | Cleared via `STEP_DOWNSTREAM_FIELDS` |

## Key Decisions (from brainstorm)

All decisions carried forward from [brainstorm](../brainstorms/2026-03-11-merge-podcast-into-audio-wizard-brainstorm.md):

1. **Keep current wizard step order** — article-first flow is the primary UX pattern
2. **Seed article approach** — Step 1 article becomes topic seed for AI article discovery
3. **Skip storyboard for all audio** — script review replaces storyboard as approval gate
4. **Hardcoded Ali + Aisha** — remove voice picker, use custom branded voices
5. **Library for all content** — remove `/dashboard/podcasts`, everything in library
6. **Migrate existing episodes** — preserve history in unified data model
7. **Consolidate TTS** — shared utility, callers pass voice configs

## Sources & References

### Origin

- **Brainstorm document:** [docs/brainstorms/2026-03-11-merge-podcast-into-audio-wizard-brainstorm.md](../brainstorms/2026-03-11-merge-podcast-into-audio-wizard-brainstorm.md)

### Internal References

- Wizard step machinery: `src/components/wizard/ContentWizard.tsx:44-96`
- Format config: `src/lib/wizard/format-config.ts` (`shouldSkipStoryboard`, `isStoryboardExempt`)
- Audio prompts: `src/lib/ai/audio-prompts.ts:484-498` (`AUDIO_FORMAT_PROMPTS` map)
- Audio TTS route: `src/app/api/runs/[id]/audio/route.ts`
- Content generation: `src/app/api/runs/[id]/content/route.ts:816-848`
- Podcast generate: `src/app/api/podcasts/generate/route.ts`
- WizardData type: `src/types/wizard.ts:97-109`
- Audio types: `src/types/audio-content.ts`
- Automation TTS: `src/lib/automation/pipeline.ts:963-1020`
- Sidebar nav: `src/components/dashboard/DashboardNav.tsx:35`

### Institutional Learnings

- No FK to externally-managed tables: `docs/solutions/architecture-decisions/podcast-generation-topic-driven-article-selection-refactor.md`
- Multi-table state sync: `docs/solutions/logic-errors/storyboard-route-missing-run-status-update.md`
- Fire-and-forget + polling pattern: `docs/solutions/integration-issues/dashscope-t2i-storyboard-images-fire-and-forget-polling.md`
