---
title: "Refactor podcast generation from hardcoded category grid to free-text AI article selection"
date: "2026-02-26"
category: "architecture-decisions"
tags:
  - podcast
  - ai-article-selection
  - free-text-input
  - openrouter
  - fire-and-forget
  - hallucination-prevention
  - polling
  - generation-lock
  - stuck-cleanup
severity: "none"
component:
  - src/lib/podcast/article-selector.ts
  - src/app/api/podcasts/generate/route.ts
  - src/components/podcast/PodcastPageClient.tsx
  - src/types/podcast.ts
  - src/lib/ai/audio-prompts.ts
symptom: "Fixed 7-category grid did not allow users to generate podcasts on arbitrary topics; category ILIKE matching was inflexible and limited editorial scope"
root_cause: "Architecture was hardcoded to a finite taxonomy — categories matched via ILIKE against news.category, restricting podcast topics to predefined labels rather than open-ended editorial intent"
status: "resolved"
---

# Podcast Generation: Topic-Driven AI Article Selection Refactor

## Problem

The original podcast generation feature required users to select from 7 hardcoded categories (Technology, Business, Politics, etc.). This was limiting because:

- Users had to match intent to a rigid taxonomy — "climate policy" might not match an article tagged "Environment"
- Categories used exact ILIKE matching against `news.category` — no semantic understanding
- A user wanting a podcast about "AI regulation" needed to know which category it fell under
- Adding new topics required code changes (`PODCAST_CATEGORIES` const + `CategoryTile` components)

## Solution: Two-Call AI Architecture

Replaced the category grid with a free-text topic input + AI-powered article selection.

### Architecture Overview

```
User types topic → POST /api/podcasts/generate { topic, lensVersionId? }
                          │
  ┌───────────────────────┤ SYNCHRONOUS (3-8s, within HTTP request)
  │                       │
  │  1. Validate topic (1-500 chars)
  │  2. Clean stuck episodes (>15 min)
  │  3. Global lock check (one per user)
  │  4. fetchCandidateArticles() → 50 recent articles, 7 days
  │  5. selectArticlesByTopic() → AI Call 1: Claude picks 3-10 articles
  │  6. Validate returned IDs against candidate pool
  │  7. INSERT podcast_episodes + podcast_episode_articles
  │  8. Return { episodeId }
  │                       │
  └───────────────────────┤ ASYNC (fire-and-forget)
                          │
     generatePodcastBackground()
       → Status: generating_script
       → AI Call 2: GENERATE_NEWS_ROUNDUP_PODCAST → script JSON
       → Status: synthesizing_audio
       → DashScope TTS per dialogue turn (HOST=Aiden, GUEST=Jennifer)
       → Upload WAV to Supabase Storage
       → Status: completed (or failed)
```

### Key Pattern 1: AI ID Validation (Hallucination Prevention)

AI returns article IDs that must be validated against a known set. Build a `Set` from fetched candidates, then filter every AI-returned ID.

```typescript
// src/lib/podcast/article-selector.ts
const candidateIdSet = new Set(candidates.map(a => a.news_id))

const validIds: string[] = []
for (const item of parsed.selected) {
  if (item.news_id && candidateIdSet.has(item.news_id)) {
    validIds.push(item.news_id)
  } else {
    console.warn(`[PodcastArticleSelector] AI returned invalid news_id: ${item.news_id}`)
  }
}

if (validIds.length < MIN_ARTICLES) {  // MIN_ARTICLES = 3
  return []
}
```

The prompt sends only `news_id`, title, date, and 200 chars of summary per article — enough for relevance scoring without blowing token budget (~4k input tokens for 50 articles).

**When to apply**: Any AI call that returns IDs/references to database entities.

**Mistakes to avoid**:
- Trusting AI output directly without validation
- Using AI IDs in DB queries before checking they exist
- Not logging rejected IDs (makes debugging impossible)

### Key Pattern 2: Stuck Episode Cleanup

Before accepting a new request, auto-fail episodes stuck in non-terminal status for >15 minutes. Uses `createServiceClient()` to bypass RLS.

```typescript
// src/app/api/podcasts/generate/route.ts
const STUCK_EPISODE_THRESHOLD_MS = 15 * 60 * 1000

const stuckCutoff = new Date(Date.now() - STUCK_EPISODE_THRESHOLD_MS).toISOString()
await serviceClient
  .from('podcast_episodes')
  .update({ status: 'failed', error_message: 'Generation timed out.' })
  .eq('publisher_id', user.id)
  .in('status', ['pending', 'generating_script', 'synthesizing_audio'])
  .lt('created_at', stuckCutoff)
```

Runs **before** the global lock check so a genuinely stuck episode doesn't block the user forever.

**When to apply**: Any async background job without external monitoring, especially on Vercel where functions can be interrupted.

**Mistakes to avoid**:
- Threshold too low (<5 min) — normal jobs get incorrectly orphaned
- Threshold too high (>30 min) — users blocked from retrying too long
- Not setting a *terminal* status — leaves rows in ambiguous state
- Forgetting to use `serviceClient` — RLS might prevent the cleanup query

### Key Pattern 3: Global Resource Lock

One generation at a time per user. Returns 409 Conflict with the existing `episodeId` so the frontend can resume polling instead of showing an error.

```typescript
// src/app/api/podcasts/generate/route.ts
const { data: inProgress } = await supabase
  .from('podcast_episodes')
  .select('id')
  .eq('publisher_id', user.id)
  .in('status', ['pending', 'generating_script', 'synthesizing_audio'])
  .limit(1)

if (inProgress && inProgress.length > 0) {
  return NextResponse.json(
    { error: 'A podcast is already being generated.', episodeId: inProgress[0].id },
    { status: 409 }
  )
}
```

Frontend handles 409 by resuming polling:

```typescript
// src/components/podcast/PodcastPageClient.tsx
if (res.status === 409 && data.episodeId) {
  setIsGenerating(true)
  setPollingEpisodeId(data.episodeId)
  return
}
```

**When to apply**: Expensive per-user operations (audio synthesis, video generation, complex AI processing).

**Mistakes to avoid**:
- Scoping lock too narrowly (per-topic instead of per-user)
- Returning 400 instead of 409 — breaks client retry logic
- Not returning existing `episodeId` in 409 — frontend can't resume polling

### Key Pattern 4: Auto-Resume Polling on Mount

On component mount, fetch episode history and detect any in-progress episodes to auto-resume polling without user interaction.

```typescript
// src/components/podcast/PodcastPageClient.tsx
useEffect(() => {
  async function fetchEpisodes() {
    const res = await fetch('/api/podcasts')
    if (res.ok) {
      const data: PodcastEpisode[] = await res.json()
      setEpisodes(data)

      const inProgress = data.find(ep =>
        ep.status === 'pending' || ep.status === 'generating_script' || ep.status === 'synthesizing_audio'
      )
      if (inProgress) {
        setPollingEpisodeId(inProgress.id)
        setIsGenerating(true)
      }
    }
  }
  fetchEpisodes()
}, [])
```

**When to apply**: Any frontend where users generate content and may navigate away mid-process.

**Mistakes to avoid**:
- Not fetching history on mount — user returns and sees nothing
- Checking for in-progress but not resuming polling — status is fetched once, then stale
- Not matching all non-terminal statuses

### Key Pattern 5: No FK to Externally-Managed Tables

The `podcast_episode_articles.news_id` has no FK constraint to `news.news_id` because the `news` table is managed by n8n. Articles are validated in-memory during selection, then join rows are inserted without constraint. Article titles are hydrated via separate queries (manual hydration).

```typescript
// src/app/api/podcasts/route.ts — manual hydration
const allNewsIds = Array.from(new Set(
  episodes.flatMap(ep => (ep.podcast_episode_articles || []).map(a => a.news_id))
))

const { data: newsRows } = await supabase
  .from('news')
  .select('news_id, title, category, date')
  .in('news_id', allNewsIds)

const newsMap = new Map((newsRows || []).map(n => [n.news_id, n]))

for (const ep of episodes) {
  ep.podcast_episode_articles = ep.podcast_episode_articles.map(a => ({
    ...a,
    news: newsMap.get(a.news_id) || null,
  }))
}
```

**When to apply**: Relationships where the foreign table is managed by an external system.

**Mistakes to avoid**: Using `news:news!podcast_episode_articles_news_id_fkey` Supabase join syntax — requires an actual FK in the DB.

### Key Pattern 6: Fire-and-Forget with Terminal Status Guarantee

The background function is called with `.catch()` and always writes a terminal status even on failure:

```typescript
// Fire-and-forget
generatePodcastBackground(episodeId, user.id, articles, topic, lensVersionId || null, serviceClient)
  .catch(err => console.error('[Podcast] Background generation failed:', err))

return NextResponse.json({ episodeId })
```

Inside the background function, `catch` guarantees terminal status:

```typescript
} catch (error) {
  await serviceClient.from('podcast_episodes').update({
    status: 'failed',
    error_message: errorMessage,
  }).eq('id', episodeId)
}
```

## Key Function Signatures

| Function | File | Purpose |
|----------|------|---------|
| `fetchCandidateArticles(publisherId, client, options?)` | `src/lib/podcast/article-selector.ts` | Fetch 50 recent articles (7 days, privacy-filtered) |
| `selectArticlesByTopic(topic, candidates)` | `src/lib/podcast/article-selector.ts` | AI selects 3-10 relevant articles, validates IDs |
| `generatePodcastBackground(...)` | `src/app/api/podcasts/generate/route.ts` | Script gen + TTS synthesis (async, terminal status guaranteed) |
| `ARTICLE_SELECTION_PROMPT` | `src/lib/ai/audio-prompts.ts` | System prompt for article selection AI call |

## Files Changed

| Action | File | Description |
|--------|------|-------------|
| Rewrite | `src/lib/podcast/article-selector.ts` | Category ILIKE → broad fetch + AI selection |
| Rewrite | `src/app/api/podcasts/generate/route.ts` | Accept topic, stuck cleanup, global lock, AI selection |
| Rewrite | `src/components/podcast/PodcastPageClient.tsx` | Category grid → text input, auto-resume polling |
| Modify | `src/types/podcast.ts` | Remove `PODCAST_CATEGORIES`, `PodcastCategory` |
| Modify | `src/lib/ai/audio-prompts.ts` | Add `ARTICLE_SELECTION_PROMPT` |
| Modify | `src/lib/ai/index.ts` | Export new prompt |
| Delete | `src/components/podcast/CategoryTile.tsx` | No longer needed |
| Delete | `src/app/api/podcasts/article-counts/route.ts` | No longer needed |

## Related Documentation

- [Fire-and-Forget Hero Image Generation](./fire-and-forget-hero-image-generation.md) — foundational fire-and-forget pattern
- [Brand Knowledge Synthesis Panel](./brand-knowledge-synthesis-panel.md) — AI-powered selection with JSON validation
- [DashScope T2I Storyboard Images](../integration-issues/dashscope-t2i-storyboard-images-fire-and-forget-polling.md) — DashScope integration, progressive polling
- [Free-Topic Podcast Brainstorm](../../brainstorms/2026-02-26-free-topic-podcast-brainstorm.md) — design decisions
- [Free-Topic Podcast Plan](../../plans/2026-02-26-feat-free-topic-podcast-generation-plan.md) — implementation spec
- [Multi-News Podcast Roundup Plan](../../plans/2026-02-26-feat-multi-news-podcast-roundup-plan.md) — original category-based plan (superseded)

## Testing Checklist

- [ ] Mock AI to return hallucinated IDs → verify rejection before DB ops
- [ ] Create orphaned records → verify auto-cleanup after 15 min threshold
- [ ] Rapid double-click generate → verify 409 + episodeId, frontend resumes polling
- [ ] Navigate away mid-generation, return → verify auto-resume polling on mount
- [ ] AI selection fails (0 valid articles) → verify 404 before async work starts
- [ ] Background job crashes → verify episode marked `failed`, not stuck
- [ ] Delete article from `news` table → verify episode card still renders (graceful degradation)
