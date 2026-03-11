# Merge Podcast into Audio Wizard

**Date**: 2026-03-11
**Status**: Brainstorm complete
**Author**: Andre + Claude

---

## What We're Building

Merge the standalone `/dashboard/podcasts` page (News Roundup Podcast) into the content creation wizard as a 4th audio format. Remove the separate podcast route entirely. All audio content — Audio Short, Audio Essay, Podcast (2-person), and News Roundup — lives under a unified audio workflow with shared infrastructure.

### Key changes:
- **News Roundup** becomes a wizard audio format alongside the existing three
- **Storyboard step skipped** for ALL audio formats (straight to script generation)
- **Script review + edit** becomes the approval gate before TTS synthesis
- **Voice selection removed** — hardcoded Ali (narrator/HOST) + Aisha (GUEST) for all formats
- **TTS code consolidated** from 3 duplicated copies into one shared utility
- **Existing podcast episodes migrated** from `podcast_episodes` to `runs`/`content_outputs`
- **`/dashboard/podcasts` route removed**

---

## Why This Approach

The podcast page duplicates infrastructure that already exists in the wizard (TTS synthesis, script display, audio playback, voice routing). Merging it:

1. **Eliminates duplication** — 3 copies of TTS orchestration code → 1
2. **Consistent UX** — all content creation flows through the same wizard
3. **Library-first** — all outputs (including roundups) appear in `/dashboard/library`
4. **Simpler voice management** — hardcoded branded voices (Ali/Aisha) instead of per-format voice pickers

---

## Key Decisions

### 1. Wizard step order: KEEP CURRENT
**Decision**: Article → Lens → Format → Angle → Script → Generate

The dashboard's article-first entry point (`Dashboard → Article → Create`) is the primary UX pattern. Reordering to format-first would break this. The roundup format adapts within the existing flow instead.

### 2. Roundup article input: SEED ARTICLE APPROACH
**Decision**: The single article selected in Step 1 becomes a "seed topic."

When the user picks News Roundup at Step 3:
- AI extracts the topic/theme from the seed article
- Web search (existing Grok keyword search infrastructure) finds 3-10 related articles
- Found articles are shown informationally ("Based on your article, we found these related stories") but don't block the flow
- All articles (seed + discovered) become source material for the roundup script

This reuses the existing `/api/search/keyword` → `/api/search/process` pipeline.

### 3. Storyboard: SKIP FOR ALL AUDIO
**Decision**: No storyboard step for any audio format.

Audio has one dimension (what's spoken). The storyboard is redundant — the script itself serves as the narrative outline. User goes from Angle → Script directly. Script review + inline editing replaces the storyboard as the approval checkpoint.

### 4. Voices: HARDCODED ALI + AISHA
**Decision**: Remove voice selection UI entirely.

- **Single-narrator** (Audio Short, Audio Essay): Ali
- **Two-person** (Podcast, News Roundup): Ali (HOST) + Aisha (GUEST)
- TTS model: Qwen3-TTS-VD-2026-01-26 (custom voices)

### 5. Episode history: LIBRARY
**Decision**: All roundup outputs appear in `/dashboard/library`.

No separate podcast section. Users filter by format type in the library if they want to see just podcasts/roundups.

### 6. Data migration: MIGRATE EXISTING EPISODES
**Decision**: Write a migration to move `podcast_episodes` data into `runs` + `content_outputs` tables.

Preserves existing episode history in the unified library view.

### 7. TTS consolidation: IN SCOPE
**Decision**: Extract shared TTS orchestration into a single utility.

Currently duplicated in:
1. `/api/podcasts/generate/route.ts` (podcast page)
2. `/api/runs/[id]/audio/route.ts` (wizard)
3. `/src/lib/automation/pipeline.ts` (automation)

All three use the same underlying utilities (`chunkTextForTTS`, `concatenateWavBuffers`, `interleaveWithSilence`) but duplicate the orchestration logic. Consolidate into one shared function.

---

## Audio Format Summary (Post-Merge)

| Format | Duration | Speakers | Input | Output Type |
|--------|----------|----------|-------|-------------|
| Audio Short | 1-3 min | Ali (single) | 1 article | `AudioScriptOutput` |
| Audio Essay | 10-30 min | Ali (single) | 1 article | `AudioScriptOutput` |
| Podcast (2-person) | 5-10 min | Ali + Aisha | 1 article | `PodcastScriptOutput` |
| News Roundup | 3-5 min | Ali + Aisha | 1 seed article → multi-article | `PodcastScriptOutput` |

---

## Wizard Flow Changes

### Current (6 steps for audio):
```
Step 1: Select Article → Step 2: Select Lens → Step 3: Select Format →
Step 4: Select Angle → Step 5: Review Storyboard → Step 6-7: Generate Content
```

### Proposed (5 steps for audio):
```
Step 1: Select Article → Step 2: Select Lens → Step 3: Select Format (now includes News Roundup) →
Step 4: Select Angle → [SKIP Storyboard] → Step 5: Script Review + Edit → Step 6: Generate Audio
```

### News Roundup special behavior at Step 3:
When user selects News Roundup format:
- AI extracts topic from the seed article (Step 1)
- Web search finds related articles
- Shows found articles inline (informational, non-blocking)
- Proceeds to angle selection with multi-article context

---

## What Gets Removed

- `/src/app/dashboard/podcasts/page.tsx` — SSR page
- `/src/components/podcast/PodcastPageClient.tsx` — client component
- `/src/components/podcast/usePodcastPolling.ts` — polling hook
- `/src/app/api/podcasts/generate/route.ts` — generation API
- `/src/app/api/podcasts/[id]/route.ts` — episode CRUD API
- `podcast_episodes` table (after migration)
- `podcast_episode_articles` table (after migration)
- Sidebar nav link to `/dashboard/podcasts`
- Voice selection UI in wizard Step 7

---

## What Gets Reused

- `AudioPlayer` component — already shared
- `PodcastScriptDisplay` component — already shared
- `AudioScriptDisplay` component — already in wizard
- `FormatContentDisplay` router — already handles type switching
- Audio prompts (`GENERATE_NEWS_ROUNDUP_PODCAST`) — move to wizard's format prompt map (already in `AUDIO_FORMAT_PROMPTS`)
- `ARTICLE_SELECTION_PROMPT` — reused for seed→multi-article expansion
- Keyword search pipeline (`/api/search/keyword`, `/api/search/process`) — reused for article discovery
- TTS utilities (`chunkTextForTTS`, `concatenateWavBuffers`, etc.) — consolidated, not duplicated

---

## Data Model Changes Required

### New database rows
- **`format_specs` row** for "News Roundup" with `format = 'audio'` and appropriate `spec_details`. Must exist before any roundup content can be created or migrated.

### Multi-article support for runs
The `runs` table has a single `news_id` column. News Roundup needs multiple source articles. Options:
- **Option A**: Add a `run_articles` join table (like `podcast_episode_articles`) — normalized, queryable
- **Option B**: Add a JSONB `additional_article_ids` column on `runs` — simpler, less normalized
- **Recommendation**: Option A (join table) — mirrors the existing pattern and supports future multi-article formats

### WizardData type extension
`WizardData` currently has `article: WizardArticle | null` (singular). Needs an `additionalArticles?: WizardArticle[]` field to carry discovered articles across wizard steps.

### Content route changes
`/api/runs/[id]/content/route.ts` fetches `news` by `run.news_id` (singular). For News Roundup, it must fetch all linked articles via the new join table and construct a multi-article prompt context.

### Migration script structure
1. Create "News Roundup" format spec row
2. For each `podcast_episodes` row with `status = 'completed'`:
   - Insert into `runs` (first article as `news_id`, topic stored in metadata)
   - Insert remaining articles into `run_articles` join table
   - Insert into `content_outputs` (construct `AudioFileMetadata` from episode columns: `storage_path`, `host_voice`, `guest_voice`, `tts_provider`)
   - Set `status: 'completed'`, `is_current: true`, `version_number: 1`
3. Skip failed/pending episodes (or mark as failed runs)
4. Audio files stay in place — no storage path remapping needed (playback resolves from stored path)
5. Drop `podcast_episodes` and `podcast_episode_articles` only after verification
6. Add `migrated_from_episode_id` column on `runs` for traceability during rollback window

---

## Script Review Step: New UI Work

The "Script Review + Edit" step does not currently exist as a separate wizard step. Today, audio script generation and TTS synthesis both happen within Step 6/7 (`Step6GenerateContent`).

**What needs to be built:**
- Script generation runs automatically after angle selection (or on user trigger)
- Script is displayed using existing `PodcastScriptDisplay` / `AudioScriptDisplay` components
- User can inline-edit script text before approving
- "Approve & Generate Audio" button triggers TTS synthesis
- This is effectively the current Step 6/7 split into two phases: script review (new gate) → audio generation

**Implementation approach:** Extend the existing Step 6/7 component with a two-phase UI rather than creating an entirely new wizard step. Phase 1 shows the script with edit capability. Phase 2 (after approval) runs TTS and shows the audio player.

---

## Article Discovery Timing

When News Roundup is selected at Step 3, the seed article → web search → article processing pipeline runs. The `/api/search/process` route scrapes URLs, runs deep research, and inserts into the `news` table — this can take 10-30 seconds per article.

**Constraint:** Article processing must complete before content generation (Step 5/6) begins. The angle generation step (Step 4) provides a natural buffer, but if the user moves quickly, a loading state may be needed at the script generation step until all source articles are available.

---

## Timeout Considerations

TTS synthesis for a 5-minute roundup can take 30-60 seconds. The wizard audio route (`/api/runs/[id]/audio/route.ts`) currently lacks a `maxDuration` export (noted as P2 active issue). Adding `maxDuration = 120` to the audio route is a prerequisite for reliable roundup TTS synthesis.

---

## TTS Consolidation: Automation Pipeline Note

The shared TTS utility must accept voice configs as parameters (not hardcode Ali/Aisha). The automation pipeline's `resolveAutomationVoice()` resolves voices from brand kit configuration — this behavior must be preserved. The shared utility signature should be:

```typescript
synthesizeAudio(script: AudioScriptOutput | PodcastScriptOutput, hostVoice: VoiceConfig, guestVoice?: VoiceConfig, options?: { silenceGap?: number }): Promise<Buffer>
```

Callers (wizard, automation) pass their own resolved voice configs. The wizard hardcodes Ali/Aisha at the call site; the automation pipeline continues using `resolveAutomationVoice()`.

---

## Implementation Order

1. **TTS consolidation** — safe refactor, no user-facing change
2. **Format spec + prompt mapping** — add "News Roundup" to `format_specs` and verify `AUDIO_FORMAT_PROMPTS` mapping
3. **Multi-article data model** — `run_articles` join table + `WizardData` type extension
4. **Content route multi-article branch** — fetch linked articles, construct multi-article prompt
5. **Wizard Step 3 article discovery UI** — seed extraction, web search, informational display
6. **Script review phase in Step 6/7** — two-phase UI (review → synthesize)
7. **Voice hardcoding** — remove voice picker, pass fixed Ali/Aisha configs
8. **`maxDuration` on audio route** — prerequisite for reliable TTS
9. **Data migration** — move `podcast_episodes` → `runs`/`content_outputs`
10. **Route removal + sidebar cleanup** — delete podcast page, API routes, nav link

---

## Open Questions

None — all key decisions resolved during brainstorm.

---

## Out of Scope

- Changing the wizard step order for non-audio formats
- Adding voice selection/customization features
- Mobile-specific audio player enhancements
- Automation pipeline changes beyond TTS consolidation (voice resolution preserved, not changed)
