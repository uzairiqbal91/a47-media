# YouTube B-Roll Replacement — Brainstorm

**Date:** 2026-02-24
**Status:** Brainstorm
**Author:** Ken + Claude

---

## What We're Building

Replace the AI-generated still images (DashScope T2I + Ken Burns animation) used for B-roll in **all three video modes** (presenter, voiceover, kinetic) with **real video clips** sourced from YouTube (via yt-dlp) and Pexels (stock footage API).

### The Problem

Current B-roll is AI-generated stills animated with Ken Burns zoom/pan. While functional, these look artificial and lack the visual dynamism of real video footage. For a news platform, real video clips (interviews, press conferences, stock footage) are more contextually relevant and visually engaging than AI-imagined scenes.

### The Solution

Integrate a video clip acquisition pipeline into the existing VPS worker that:
1. Uses a dedicated AI step to generate YouTube-optimized search queries per scene
2. Downloads 5-second clips via yt-dlp (YouTube) with Pexels as fallback
3. Falls back to the existing T2I + Ken Burns pipeline if both sources fail
4. Feeds real video clips into the same FFmpeg + Remotion pipeline that currently handles Ken Burns stills

---

## Why This Approach

### Approach Considered: New standalone service
- Separate Remotion pipeline (as described in `yt_broll_plan.md`)
- Own TTS (OpenAI), own scene planner, own caption renderer
- **Rejected**: Duplicates too much infrastructure. The existing worker already handles TTS, FFmpeg stitching, Remotion overlays, and Supabase upload.

### Approach Considered: New `broll` worker mode
- Add a 4th `VideoWorkerMode` alongside presenter/voiceover/kinetic
- Separate processing path in scene-processor
- **Rejected**: The goal is to enhance existing modes, not add a new one. All three modes benefit from real video clips.

### Chosen Approach: Replace T2I B-roll in existing modes
- Swap the T2I image generation step with a video clip download step
- Keep everything else (TTS, FFmpeg pipeline, MasterComposition overlays, upload)
- Add a new AI step for YouTube search query generation
- Graceful fallback to T2I if clip download fails

**Why this wins:**
- Minimal architectural change — same worker process, same queue, same modes
- All three modes immediately benefit
- Fallback ensures zero downtime if YouTube/Pexels are unavailable
- Reuses the battle-tested FFmpeg + Remotion pipeline

---

## Key Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| **Scope** | All 3 modes (presenter, voiceover, kinetic) | Every mode uses B-roll stills — all benefit from real clips |
| **Source priority** | YouTube first, Pexels fallback | YouTube has the most relevant clips for news topics |
| **Query generation** | New dedicated AI step | YouTube search needs different query crafting than T2I prompts |
| **Architecture** | Same VPS worker process | Simpler deployment, acceptable latency |
| **Fallback** | T2I images (existing pipeline) | Ensures every scene has visuals even if downloads fail |
| **TTS** | Keep DashScope (qwen3-tts-instruct-flash) | Consistent with existing pipeline, no new API dependency |
| **Overlays** | Keep MasterComposition | Already feature-rich (captions, lower-thirds, data-cards, logo-bug) |
| **Copyright** | Accept risk (fair use) | Short clips (5s), transformative use, news commentary context |
| **Clip duration** | ~5 seconds per scene segment | Matches plan's `--download-sections *0:05-0:10` approach |
| **Resolution** | 480p download, normalize to 720x1280 | Keep downloads small, normalize to match existing pipeline |
| **B-roll audio** | Configurable via scene_config, default mute | `brollAudioVolume: 0` default, adjustable per video type |
| **Aspect ratio** | Center-crop 16:9 → 9:16 | FFmpeg `crop=ih*9/16:ih`, clean full-frame result |
| **Clip selection** | First YouTube result (`ytsearch1:`) | Simple, fast, AI queries should be specific enough |
| **Rate limiting** | None initially, design for future throttling | Low volume now, add proxy/delay when scaling |

---

## How It Affects Each Mode

### Presenter Mode
**Current**: TTS → split audio → I2V on-cam (3s) + T2I B-roll stills (Ken Burns) → concat
**New**: TTS → split audio → I2V on-cam (3s) + **real video clips** → concat
- On-camera I2V segments stay the same
- Only the B-roll portion changes (T2I stills → real clips)

### Voiceover Mode
**Current**: TTS → T2I stills (3-5 per scene) → Ken Burns → concat
**New**: TTS → **real video clips** (matched to audio duration) → concat
- Biggest visual improvement — entire visual track becomes real footage
- Multiple clips per scene, looped/trimmed to fill audio duration

### Kinetic Mode
**Current**: T2I background (1 per scene) → Ken Burns → text card overlays
**New**: **real video clip** background → text card overlays
- Background becomes dynamic video instead of animated still
- Text cards still rendered by Remotion TextCardComposition

---

## New Pipeline Module: Video Clip Acquisition

### New files needed on VPS worker:

1. **`worker/pipeline/broll-search.ts`** — Core module
   - `searchYouTube(query: string): Promise<string>` — yt-dlp search + download
   - `searchPexels(query: string): Promise<string>` — Pexels API + download
   - `acquireClip(query: string): Promise<string | null>` — YouTube → Pexels → null
   - `validateClip(path: string): Promise<boolean>` — ffprobe check (min size, duration)
   - `normalizeClip(path: string, targetDuration: number): Promise<string>` — resize to 720x1280, trim/loop to target duration

2. **`worker/pipeline/broll-query-gen.ts`** — AI query generator
   - Takes scene narration + topic → produces YouTube-optimized search queries
   - Uses Claude/GPT to craft queries with subject names, searchable terms
   - Returns multiple query variants for retry

3. **Updated `worker/scene-processor.ts`**
   - New step before Ken Burns: attempt clip acquisition
   - If clip acquired: skip T2I + Ken Burns, use real clip directly
   - If clip fails: fall back to existing T2I + Ken Burns path
   - Clip downloaded to `tmp/broll/` (cleaned up after render)

### System dependencies to install on VPS:

```bash
pip3 install yt-dlp        # YouTube search + download
# FFmpeg already installed
# Pexels uses HTTP API (no system dep)
```

### Environment variables to add:

```
PEXELS_API_KEY=...         # Free from pexels.com/api
```

---

## Resolved Questions

1. **yt-dlp rate limiting**: Low volume now, will scale later. Start without proxy support. When scaling, add proxy rotation or rate limiting as needed. Design the download module with a configurable delay between requests so it's easy to throttle later.

2. **Clip relevance quality**: First result (`ytsearch1:`) is good enough. Keep it simple — the AI-generated search queries should be specific enough to get relevant first results. No multi-candidate download.

3. **Audio handling**: Configurable per video type via `scene_config`. Default: mute B-roll audio. Option to mix at a configurable volume level (e.g., `brollAudioVolume: 0.15` in scene_config). This lets us experiment per video type.

4. **Vertical video**: Center-crop 16:9 → 9:16. Use FFmpeg `crop=ih*9/16:ih` to extract the center vertical strip. Clean, full-frame result. No letterboxing.

---

## Success Criteria

- [ ] All three modes produce videos with real YouTube/Pexels clips as B-roll
- [ ] Fallback to T2I works when clips unavailable (no broken videos)
- [ ] No new API dependencies except Pexels (free tier)
- [ ] Video quality is at least as good as current Ken Burns stills
- [ ] Pipeline latency increase is acceptable (< 30s per scene for downloads)
- [ ] yt-dlp and Pexels work reliably on the Hostinger VPS
