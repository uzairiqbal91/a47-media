---
title: "feat: Free-Topic Podcast Generation"
type: feat
date: 2026-02-26
brainstorm: docs/brainstorms/2026-02-26-free-topic-podcast-brainstorm.md
supersedes: docs/plans/2026-02-26-feat-multi-news-podcast-roundup-plan.md
---

# feat: Free-Topic Podcast Generation

## Overview

Replace the fixed 7-category grid on the podcast page with a **free-text topic input**. The user types any topic, AI selects relevant articles from the `news` table, then generates a two-person podcast script and audio — same TTS pipeline as before.

This is a refactor of the existing podcast feature (built earlier today), not a net-new feature. Most of the backend (TTS synthesis, polling, signed URLs, episode history) is reused unchanged.

## Problem Statement / Motivation

The category-based design forces users into 7 rigid buckets. Real topics are more nuanced — "tech layoffs and their economic impact" spans Technology + Business. Free-text lets AI do what it's best at: understanding intent and finding relevant content.

## Proposed Solution

**Two-call architecture:**

1. **AI Call 1 (Article Selection)** — synchronous, runs before HTTP response. Send user's topic + candidate article titles/summaries (top 50 by date) to Claude. Returns selected article `news_id` UUIDs.
2. **AI Call 2 (Script Generation)** — async background, same as current `generatePodcastBackground`. Unchanged.

**Why synchronous for Call 1:** We need selected article IDs before inserting `podcast_episode_articles` join rows. The selection call takes 3-8 seconds — well within Vercel's 60s timeout. No new status needed.

## Technical Approach

### Design Decisions

| Decision | Choice | Reasoning |
|----------|--------|-----------|
| DB column | Repurpose `category` → store topic text | Column is `TEXT NOT NULL` already, no migration needed |
| Candidate pool | Top 50 articles by date desc, last 7 days | Balance between coverage and token cost |
| AI Call 1 data | Title + first 200 chars of summary per article | Enough context for relevance scoring without blowing tokens |
| AI Call 1 timing | Synchronous (before row insert) | Must know selected IDs before inserting join rows. 3-8s latency is acceptable. |
| In-progress check | Global per user (not topic-scoped) | One generation at a time regardless of topic |
| Stuck cleanup | Auto-fail episodes > 15 min old | Prevents permanent blocking from orphaned rows |
| Topic validation | 1-500 chars, trimmed | Prevents empty/adversarial input |
| Re-attach polling | On mount, resume polling for any in-progress episode | UX: user navigates away and returns, sees live progress |

### AI Call 1: Article Selection Prompt

```
System: You are an article selector for a news podcast. Given a topic and a list
of recent news articles, select the 3-10 most relevant articles for a podcast
covering this topic.

Return ONLY valid JSON:
{
  "selected": [
    { "news_id": "<uuid>", "relevance": "<1-sentence reason>" }
  ]
}

Rules:
- Select 3-10 articles. If fewer than 3 are relevant, return an empty array.
- Only use news_id values from the provided article list.
- Prioritize relevance to the topic, then recency.
- Include diverse perspectives when available.

User: ## Topic: ${topic}
## Available Articles (${count})
${articles.map(a => `- [${a.news_id}] ${a.title} (${a.date}) — ${a.summary?.slice(0, 200)}`).join('\n')}
```

**Response validation:**
- Parse with `parseAIResponse()` → validate each `news_id` exists in candidate pool
- Filter out any IDs not in the pool (prevents hallucinated/injected IDs)
- If valid count < 3 after filtering → return 404 "Not enough relevant articles"

### Files to Change

#### Delete
- [x] `src/components/podcast/CategoryTile.tsx` — replaced by text input
- [x] `src/app/api/podcasts/article-counts/route.ts` — no longer needed

#### Modify
- [x] `src/types/podcast.ts` — remove `PODCAST_CATEGORIES`, `PodcastCategory`; add `topic` field to `PodcastEpisode` (alias for `category` column)
- [x] `src/lib/podcast/article-selector.ts` — replace ILIKE category match with broad fetch + AI selection
- [x] `src/app/api/podcasts/generate/route.ts` — accept `topic` instead of `category`, add AI selection call, update in-progress check to global, add stuck cleanup
- [x] `src/components/podcast/PodcastPageClient.tsx` — replace category grid with topic input + generate button, add re-attach polling on mount
- [x] `src/lib/ai/audio-prompts.ts` — add `ARTICLE_SELECTION_PROMPT` for AI Call 1
- [x] `src/lib/ai/index.ts` — export new prompt

#### Keep Unchanged
- `src/app/api/podcasts/route.ts` (GET list)
- `src/app/api/podcasts/[id]/route.ts` (GET poll / DELETE)
- `src/components/podcast/usePodcastPolling.ts`
- `src/app/dashboard/podcasts/page.tsx`
- `GENERATE_NEWS_ROUNDUP_PODCAST` prompt
- TTS synthesis pipeline
- Signed URL generation

### Implementation Tasks

#### Phase 1: Backend — Article Selection AI

- [x] **Add `ARTICLE_SELECTION_PROMPT`** in `src/lib/ai/audio-prompts.ts`
  - System prompt for selecting 3-10 relevant articles from a candidate pool
  - Export from barrel `src/lib/ai/index.ts`

- [x] **Rewrite `src/lib/podcast/article-selector.ts`**
  - `fetchCandidateArticles(publisherId, client, options?)` — fetch top 50 recent articles (7 days, privacy filtered, no category filter)
  - `selectArticlesByTopic(topic, candidates)` — AI Call 1: send topic + candidate titles/summaries to Claude, parse response, validate IDs against pool, return selected `NewsArticle[]`
  - Fallback: if AI call fails, return empty (don't silently pick random articles)

- [x] **Modify `src/app/api/podcasts/generate/route.ts`**
  - Accept `{ topic, lensVersionId }` instead of `{ category, lensVersionId }`
  - Validate topic: non-empty, 1-500 chars, trimmed
  - Add stuck episode cleanup: mark episodes > 15 min with non-terminal status as `failed`
  - Change in-progress check: remove `.eq('category', category)`, keep only `.eq('publisher_id', user.id)` + status filter (global lock)
  - Call `fetchCandidateArticles()` → `selectArticlesByTopic()` (synchronous)
  - Store `topic` in `category` column of `podcast_episodes` row
  - Update user prompt: `## Topic: ${topic}` instead of `## News Category: ${category}`

#### Phase 2: Frontend — Topic Input UI

- [x] **Rewrite `src/components/podcast/PodcastPageClient.tsx`**
  - Remove: `articleCounts` state, `loadingCounts` state, `fetchCounts()` effect, `PODCAST_CATEGORIES` grid
  - Add: `topic` state (string), text input with placeholder "What topic do you want a podcast about?"
  - Add: `isSubmitting` state for the synchronous AI selection phase (button loading spinner)
  - Rename `generatingCategory` → `isGenerating` (boolean)
  - `handleGenerate()` sends `{ topic, lensVersionId }` instead of `{ category }`
  - Keep: lens selector, episode history, error banner, polling integration
  - Add: on mount, check fetched episodes for any with non-terminal status → auto-resume polling via `setPollingEpisodeId`

- [x] **Delete `src/components/podcast/CategoryTile.tsx`**

- [x] **Delete `src/app/api/podcasts/article-counts/route.ts`**

#### Phase 3: Types & Cleanup

- [x] **Update `src/types/podcast.ts`**
  - Remove `PODCAST_CATEGORIES` const and `PodcastCategory` type
  - Keep `PodcastEpisode.category` field (maps to DB column) — but the UI will display it as "topic"
  - Update any imports that reference `PODCAST_CATEGORIES` or `PodcastCategory`

- [x] **Update `src/app/api/podcasts/article-counts/route.ts`** references
  - Remove import of `PODCAST_CATEGORIES` from article-counts route (file deleted)
  - Check for any other imports of `PODCAST_CATEGORIES` and remove

- [x] **Update episode card display**
  - In `EpisodeCard` within `PodcastPageClient.tsx`, display `episode.category` as the topic label (truncate at ~60 chars with ellipsis if needed)

## Acceptance Criteria

### Functional
- [x] User can type any topic in a text input and click "Generate Podcast"
- [x] AI selects 3-10 relevant articles from the news table based on the topic
- [x] If fewer than 3 relevant articles found, show error message
- [x] Podcast script generation and TTS synthesis work identically to before
- [x] Episode history shows the topic string instead of a category label
- [x] Only one generation at a time per user (global lock, not topic-scoped)
- [x] Stuck episodes (> 15 min) auto-cleaned on next generation attempt

### Input Validation
- [x] Empty topic rejected with error
- [x] Topic > 500 chars rejected with error
- [x] Topic trimmed of leading/trailing whitespace

### UX
- [x] Loading spinner on "Generate" button during AI article selection (3-8s)
- [x] Progress stages shown during background generation (same as before)
- [x] On page return, auto-resume polling for any in-progress episode
- [x] Lens selector retained for optional brand voice

### Cleanup
- [x] `CategoryTile.tsx` deleted
- [x] `article-counts/route.ts` deleted
- [x] `PODCAST_CATEGORIES` and `PodcastCategory` removed from types
- [x] No remaining references to removed exports

## Dependencies & Risks

| Risk | Mitigation |
|------|-----------|
| AI Call 1 latency (3-8s) makes button feel unresponsive | Loading spinner + "Selecting articles..." text on button |
| Large candidate pool (50 articles × 200 char summaries = ~10k chars) | Well within Claude's context; tokens ~4k input |
| AI returns hallucinated article IDs | Validate every returned ID against candidate pool set |
| Topic is adversarial/prompt injection | Topic is user-controlled but surrounded by structured prompt; validate length |
| Vercel kills background job | Stuck cleanup marks orphaned rows as failed after 15 min |

## References

### Internal
- Current generate route: `src/app/api/podcasts/generate/route.ts`
- Current article selector: `src/lib/podcast/article-selector.ts`
- Automation article selector (scoring pattern): `src/lib/automation/article-selector.ts`
- Audio prompts: `src/lib/ai/audio-prompts.ts`
- Fire-and-forget pattern: `docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md`
- Silent failure gotcha: `docs/solutions/logic-errors/publishers-table-column-mismatch-silent-failure.md`

### Brainstorm
- `docs/brainstorms/2026-02-26-free-topic-podcast-brainstorm.md`
