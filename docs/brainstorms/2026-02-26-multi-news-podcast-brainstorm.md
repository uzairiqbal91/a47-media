# Multi-News Podcast Roundup

**Date**: 2026-02-26
**Status**: Brainstorm complete
**Next**: `/workflows:plan`

---

## What We're Building

A **one-click news roundup podcast** feature where two hosts (HOST + GUEST) discuss the top stories from a user-selected news category. The user picks a category, hits generate, and gets a 3-5 minute podcast covering up to 10 auto-selected articles.

### Core Experience
- Dedicated `/dashboard/podcast` page with its own sidebar nav item
- User selects a news category → clicks "Generate Podcast"
- AI auto-selects up to 10 top recent articles from that category
- AI generates a two-person roundup script (HOST + GUEST dialogue)
- Existing TTS pipeline synthesizes audio with two distinct voices
- Result: playable podcast episode with audio player + script display

### Key Characteristics
- **Duration**: 3-5 minutes (~30-60 seconds per story)
- **Format**: News roundup — quick summaries + brief commentary per story
- **Article selection**: Fully automated — AI picks top stories, capped at 10
- **House Lens**: Optional — user can apply a brand lens or use default conversational tone
- **Speakers**: Two voices (HOST + GUEST), reusing existing podcast TTS infrastructure

---

## Why This Approach

**Approach A: Lightweight Extension** — new `podcast_runs` table + new roundup prompt, reuse existing TTS pipeline.

### Reasons
1. **Clean separation**: Doesn't pollute the single-article wizard or `runs` table
2. **Maximum reuse**: Existing `PodcastScriptOutput` types, HOST/GUEST TTS synthesis, `AudioPlayer` component, `PodcastScriptDisplay` all work unchanged
3. **Minimal schema risk**: One new table with its own RLS, no migration risk to existing data
4. **Future-friendly**: Easy to add scheduled automation later (daily/weekly podcast per category)

### Alternatives Considered
- **Extend existing `runs` table** — muddies single-article semantics, harder to query podcasts separately
- **Standalone microservice** — too much code duplication for v1, same TTS pipeline would be reimplemented

---

## Key Decisions

1. **Standalone flow, not in wizard** — the current wizard is deeply tied to single-article processing. A dedicated `/dashboard/podcast` page is cleaner.

2. **New `podcast_runs` table** — stores `publisher_id`, `category`, `news_ids` (JSONB array), `lens_version_id` (nullable), `script` (JSONB), `audio_url`, `status`, `duration_seconds`. Avoids extending `runs`.

3. **Auto-select articles by category** — query `news` table filtered by category, ordered by recency/trending, cap at 10. No manual picking — one-click experience.

4. **Reuse `PodcastScriptOutput` format** — the existing HOST/GUEST dialogue JSON schema works perfectly. New prompt (`GENERATE_NEWS_ROUNDUP_PODCAST`) feeds multiple article summaries but outputs the same structure.

5. **Reuse existing TTS pipeline** — `/src/app/api/runs/[id]/audio/route.ts` iterates segments → dialogue turns with HOST/GUEST voice assignment. Need a new route variant for `podcast_runs`, but core TTS logic is identical.

6. **Optional House Lens** — user can pick a lens to shape the podcast tone, or skip for a default conversational style.

7. **New sidebar nav item** — "Podcasts" added to the 8-item sidebar navigation.

---

## Open Questions

1. **Article freshness window** — how recent should articles be? Last 24h? 48h? 7 days? Should this be configurable?

2. **Episode history** — should past podcast episodes be browsable on the podcast page? (Likely yes — list of past episodes with play buttons)

3. **Voice selection** — should users pick HOST/GUEST voices, or use sensible defaults? (For one-click, defaults seem right, with optional override)

4. **Category list** — are categories already well-defined in the `news` table, or do we need a category taxonomy?

5. **Automation integration** — scheduling daily/weekly podcasts is a natural extension. Defer to v2 or include in v1?

6. **Transcript display** — show the HOST/GUEST script alongside the audio player? (Existing `PodcastScriptDisplay` component handles this)

---

## Existing Infrastructure to Reuse

| Component | Path | What It Does |
|---|---|---|
| Podcast prompt template | `/src/lib/ai/audio-prompts.ts` | `GENERATE_PODCAST_SCRIPT` — adapt for multi-article |
| Podcast types | `/src/types/audio-content.ts` | `PodcastScriptOutput`, `PodcastSegment`, `PodcastDialogueTurn` |
| TTS synthesis | `/src/app/api/runs/[id]/audio/route.ts` | HOST/GUEST voice assignment, WAV concat |
| TTS providers | `/src/lib/ai/tts-provider.ts` | DashScope + ElevenLabs factory |
| Audio player | `/src/components/content-display/AudioPlayer.tsx` | WAV playback UI |
| Script display | `/src/components/content-display/PodcastScriptDisplay.tsx` | HOST/GUEST dialogue display |
| Article selector | `/src/lib/automation/article-selector.ts` | Adapt for multi-article selection |
| OpenRouter client | `/src/lib/ai/openrouter.ts` | `callOpenRouter()` for script generation |

---

## High-Level Flow

```
User visits /dashboard/podcast
  → Sees category grid (Tech, Politics, Business, etc.)
  → Optionally selects a House Lens
  → Clicks "Generate Podcast" on a category
  → Loading state with progress
  → Backend:
    1. Query news table for top articles in category (up to 10)
    2. Build multi-article summary blob
    3. Call OpenRouter with GENERATE_NEWS_ROUNDUP_PODCAST prompt
    4. Parse PodcastScriptOutput (HOST/GUEST segments)
    5. TTS synthesis with two voices
    6. Upload WAV to Supabase audio-files bucket
    7. Save podcast_run record
  → Audio player appears with script display
  → Episode saved to podcast history
```
