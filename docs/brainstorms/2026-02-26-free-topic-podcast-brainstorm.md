---
title: Free-Topic Podcast Generation
type: feat
date: 2026-02-26
supersedes: 2026-02-26-multi-news-podcast-brainstorm.md
---

# Free-Topic Podcast Generation

## What We're Building

Replace the fixed category grid on the podcast page with a **free-text topic input**. The user types any topic they want (e.g., "AI regulation in Europe", "latest SpaceX launches", "climate policy"), and AI handles:

1. **Article selection** — AI picks the most relevant articles from the existing `news` table
2. **Script generation** — AI generates a HOST + GUEST podcast script covering those articles
3. **TTS synthesis** — Same as current flow (DashScope/ElevenLabs)

The flow remains one-click after typing the topic — no article preview/approval step.

## Why This Approach

The original category-based design forces users into 7 predefined buckets. Real podcast topics are more nuanced — a user might want "tech layoffs and their economic impact" which spans Technology + Business. Free-text input lets the AI do what it's good at: understanding intent and matching relevant content.

## Key Decisions

| Decision | Choice | Reasoning |
|----------|--------|-----------|
| Article source | Existing DB articles only | Fast, simple, uses what's already there |
| UX | Replace category grid entirely | Single text input, clean and focused |
| User review | Skip — go straight to generation | Preserves one-click spirit |
| Article matching | AI-powered selection (two-call) | First call picks articles, second generates script. More transparent than single call. |
| Minimum articles | Keep 3+ requirement | Same as before — need enough material for a roundup |

## Flow

1. User types topic in text input → clicks "Generate"
2. **AI Call 1 (Article Selection):** Send topic + recent article titles/summaries → AI returns selected article IDs + relevance reasoning
3. Insert `podcast_episodes` row (status: pending) + `podcast_episode_articles` join rows
4. **AI Call 2 (Script Generation):** Send selected articles' full content → AI generates HOST + GUEST script (same as current `GENERATE_NEWS_ROUNDUP_PODCAST` prompt)
5. TTS synthesis → upload → complete (unchanged)

## What Changes from Current Implementation

- **Remove:** `PODCAST_CATEGORIES` constant, `CategoryTile` component, `/api/podcasts/article-counts` route
- **Replace:** Category grid with text input + generate button
- **Add:** New AI prompt for article selection (returns article IDs from candidates)
- **Modify:** `article-selector.ts` — instead of ILIKE category filter, fetch recent articles broadly and let AI pick
- **Modify:** `generate/route.ts` — accept `topic` instead of `category`, add article selection AI call before script generation
- **Keep:** Episode history, polling, TTS pipeline, signed URLs, episode card UI

## Open Questions

- Should we store the user's topic text in the `podcast_episodes` table (replacing/alongside `category`)?
- What's the candidate pool size to send to AI? All articles from last 7 days could be 50-100+ — may need to pre-filter or paginate.
- Should the topic input have autocomplete/suggestions based on recent article categories?
