---
title: B-Roll Clip Quality & Deduplication System
date: 2026-02-25
category: integration-issues
component: video-worker / clip-acquirer
tags:
  - video-worker
  - b-roll
  - vision-scoring
  - deduplication
  - clip-acquirer
  - openrouter
  - ffmpeg
severity: medium
symptoms:
  - Generic or irrelevant B-roll footage in generated videos
  - Same clips repeated across multiple scenes
  - Adjacent scenes with identical visual types (two skyline shots in sequence)
  - No quality validation of downloaded clips
root_cause: |
  Clip selection was first-come-first-served without quality assessment. Pipeline downloaded
  only 1 candidate per scene, immediately committed to first available clip without vision
  analysis. No cross-scene state tracking to prevent repetition or visual category clustering.
  LLM-generated search queries were flat (2-3 generic terms) with no fallback strategy.
resolution_type: enhancement
files_modified:
  - worker/pipeline/clip-scorer.ts (NEW)
  - worker/pipeline/clip-acquirer.ts
  - worker/script-expander.ts
  - worker/scene-processor.ts
  - worker/server.ts
  - worker/run-logger.ts
---

# B-Roll Clip Selection Quality Framework

> **Repo scope.** Every `worker/**` path below lives in the separate VPS video worker
> (`/opt/a47-video-worker`), not in this repository — its history is not here at all.
> This repo reaches it over `VIDEO_WORKER_URL` (`src/lib/agent/agent-tools.ts`). B-roll
> acquisition is a supported platform surface (`README.md:165`) and is **not** part of the
> retired Story Studio / Reels / AI Avatars set. Which model the worker runs today cannot be
> verified from here; the id in the snippet below is corrected to the form this repo's own
> format rule requires.

## Problem

B-roll video clips in AI-generated news videos were often generic or irrelevant because:

1. The LLM generated 2-3 flat search queries with no fallback strategy -- if "Dubai Marina aerial footage" returns nothing useful, there's no progressively broader alternative
2. The pipeline took the first downloadable clip, not the best-matching -- a search for "UAE trade agreement" might return a random vlog
3. No post-download validation -- once downloaded, the clip was used regardless of visual content
4. Same footage could appear in multiple scenes; adjacent clips showed identical visual types (two skyline shots back-to-back)

## Solution: 3-Layer Architecture

### Layer 1: Tiered Query Generation (Zero extra cost)

Modified `worker/script-expander.ts` SHARED_RULES to generate **4 queries per scene** across **2 tiers** instead of 2-3 flat queries:

| Tier | Style | Example (UAE trade deal story) |
|------|-------|-------------------------------|
| **Specific** (2 queries) | Entity names, event names, locations | "ADIPEC 2025 exhibition hall", "UAE Minister Al Jaber trade signing" |
| **Broad** (2 queries) | General visual concepts | "energy conference exhibition floor", "Middle East trade port containers" |

In `clip-acquirer.ts`, tiers are split by array position:

```typescript
// Convention: brollVideoQueries = [specific1, specific2, broad1, broad2]
const specificQueries = videoQueries.slice(0, 2);
const broadQueries = videoQueries.slice(2, 4);
```

**Key constraint**: YouTube API free tier is 100 searches/day. With 4 queries x ~12 clip slots = ~48 searches/video, allowing ~2 videos/day.

### Layer 2: Multi-Candidate Vision Scoring (~$0.024 extra per video)

New module `worker/pipeline/clip-scorer.ts` (222 lines):

**Per clip slot flow:**
1. Download candidate from specific query (YouTube -> Pexels cascade)
2. Download candidate from broad query (YouTube -> Pexels cascade)
3. Extract JPEG thumbnails via FFmpeg (`-ss 2 -vframes 1`)
4. Send thumbnails + scene dialogue to Claude Haiku via OpenRouter (`anthropic/claude-haiku-4.5` — dot-versioned; see [`openrouter-model-format-mismatch.md`](./openrouter-model-format-mismatch.md))
5. Apply dedup + continuity penalties to scores
6. Select highest-scoring clip, discard others

**Scoring API call:**

```typescript
const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    model: 'anthropic/claude-haiku-4.5', // OpenRouter form. NEVER the date-suffixed Anthropic-native id — it 502s. See openrouter-model-format-mismatch.md
    messages: [systemMsg, { role: 'user', content: [textPrompt, ...thumbnailImages] }],
    temperature: 0,
    max_tokens: 300,
    response_format: { type: 'json_object' },
  }),
  signal: AbortSignal.timeout(15_000),
});
```

**Penalty system:**
- Dedup: -0.15 if clip ID was used in a previous scene (soft penalty, allows reuse if truly best match)
- Continuity: -0.10 if same visual category as last clip (unless score > 0.90)

**Graceful fallback:** If scoring fails (API error, timeout, parse failure), first candidate is used -- preserving pre-existing behavior.

### Layer 3: Cross-Scene Dedup + Visual Continuity (Zero extra cost)

Two pieces of mutable state thread through the scene loop:

```typescript
// server.ts - initialized once per video run
const usedClipIds = new Set<string>();       // YouTube/Pexels video IDs
const usedCategories: VisualCategory[] = []; // aerial, indoor, outdoor, etc.

for (let i = 0; i < scenes.length; i++) {
  const { result, sceneLog, categories } = await processScene(
    scenes[i], client, poller, workDir, job.runId,
    workerMode, sceneConfig, job.presenterConfig,
    usedClipIds, usedCategories,  // threaded through
  );
  usedCategories.push(...categories);  // accumulate after each scene
}
```

**State mutation pattern:**
- `usedClipIds`: Mutated in-place inside `acquireSceneClips()` via `.add()`
- `usedCategories`: Returned from acquirer as `categories`, accumulated by caller in `server.ts`

**Visual categories:** `aerial | indoor | outdoor | close-up | wide-shot | graphic | archival`

## Files Modified

| File | Change | Lines |
|------|--------|-------|
| `worker/pipeline/clip-scorer.ts` | **NEW** -- Vision scoring + thumbnail extraction | 222 |
| `worker/pipeline/clip-acquirer.ts` | Multi-candidate download, scoring integration | +212/-87 |
| `worker/script-expander.ts` | Tiered query instructions in SHARED_RULES | +28 |
| `worker/scene-processor.ts` | Pass dedup state through 3 mode processors | +28 |
| `worker/server.ts` | Initialize cross-scene dedup state | +14 |
| `worker/run-logger.ts` | Scoring fields in BrollLog interface | +5 |

## Known Issues from Code Review

### Performance Regression (Most Significant)

Sequential processing (was batch-concurrent at 3) adds **3-10 minutes** to the pipeline:

| Metric | Old | New | Delta |
|--------|-----|-----|-------|
| Clip acquisition (12 slots) | 60-100s | 180-780s | +2-11 min |
| FFmpeg normalizations | 12 | 24 (12 wasted on losers) | +60-120s |
| Vision scoring API | 0 | up to 12 calls | +12-36s |

**Quick wins to recover:**
1. Parallelize 2 candidate downloads in `acquireCandidates()` with `Promise.all` (~100-300s savings)
2. Defer `cropAndNormalize` until after scoring -- extract thumbnails from raw clips (~60-120s savings)
3. Use `-preset ultrafast -crf 28` for candidate normalizations (~50-100s savings)

### Dead Code

- `tier` field on `ClipCandidate` interface -- set but never read
- `ScoringResult` type import in `clip-acquirer.ts` -- unused
- `scoringUsed?` and `categoriesAssigned?` on `BrollLog` -- never populated

### Mutable State Asymmetry

`usedClipIds` is mutated in-place by the callee (`acquireSceneClips`), while `usedCategories` is returned and accumulated by the caller (`server.ts`). Inconsistent pattern -- should standardize on one approach.

### Unsafe Category Type Assertion

```typescript
// clip-scorer.ts:146 -- no runtime validation
const category = (clip.category || 'outdoor') as VisualCategory;
```

Fix: Validate against allowed set at runtime:
```typescript
const VALID_CATEGORIES = new Set(['aerial','indoor','outdoor','close-up','wide-shot','graphic','archival']);
const category = VALID_CATEGORIES.has(clip.category) ? clip.category as VisualCategory : 'outdoor';
```

### Per-Scene Flag Reset

`ytBotBlocked`/`ytQuotaExhausted` are reset inside `acquireSceneClips()` (runs per scene), but the comment says "per-run". Should either move reset to `server.ts` or update the comment.

## Prevention Strategies

### YouTube API Quota Management

- Free tier: 100 searches/day. At 24-48 searches/video, allows 2-4 videos/day
- Monitor remaining quota via API response headers
- Consider caching YouTube search results per query string within a run (same broad query reused across clip slots via modulo mapping)
- Request quota increase to 1000/day ($0/free) via GCP console for longer term

### Vision Scoring Reliability

- 15s timeout on each scoring call -- safe but monitor for API degradation
- `response_format: { type: 'json_object' }` enforces JSON response
- Fallback is critical: scoring failure -> first candidate used, never errors the whole video
- Cost: ~$0.002 per scoring call, ~$0.024 per video (12 calls)

### FFmpeg Considerations

- Thumbnail extraction uses `-ss 2 -vframes 1` -- verify candidate clips are >2s (some Pexels clips are 3-5s)
- Never use `-shortest` flag with `-c:v copy` (documented in `docs/solutions/runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md`)
- All external commands use `execFile` (not `exec`) -- eliminates shell injection

### State Management

- `usedClipIds` and `usedCategories` are per-run, not per-scene
- Both are passed by reference -- mutations inside `acquireSceneClips()` are visible to the caller
- If parallelizing scenes in the future, these shared mutable references will need synchronization

## Cost & Performance Budget

| Component | Cost per Video | Time Added |
|-----------|---------------|------------|
| Extra clip downloads (2nd candidate per slot) | $0 | +10-15s per slot |
| Thumbnail extraction (FFmpeg) | $0 | ~2s total |
| Vision scoring (Haiku API) | ~$0.024 | +12-36s total |
| **Total** | **~$0.024** | **+3-10 min** (before optimization) |

## Related Documentation

- [`docs/solutions/code-review/clip-acquirer-multi-agent-review.md`](../code-review/clip-acquirer-multi-agent-review.md) -- Initial clip-acquirer review with 9 actionable todos (P1-P3)
- [`docs/solutions/integration-issues/clip-acquisition-youtube-bot-pexels-schema-fixes.md`](clip-acquisition-youtube-bot-pexels-schema-fixes.md) -- YouTube cookie auth, Pexels schema nullability, fast-fail pattern
- [`docs/solutions/integration-issues/av-sync-drift-ffmpeg-whisper-timing.md`](av-sync-drift-ffmpeg-whisper-timing.md) -- Timing orchestrator is single source of truth for offsets
- [`docs/solutions/runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md`](../runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md) -- Never use `-shortest` with `-c:v copy`
- [`docs/solutions/integration-issues/openrouter-model-format-mismatch.md`](./openrouter-model-format-mismatch.md) -- OpenRouter model-id format: dot-versioned, never date-suffixed

## Deployment

VPS only (no frontend changes). Deploy via:

```bash
# SCP worker files to VPS
scp worker/pipeline/clip-scorer.ts worker/pipeline/clip-acquirer.ts \
    worker/script-expander.ts worker/scene-processor.ts \
    worker/server.ts worker/run-logger.ts \
    comfyui-vps:/opt/a47-video-worker/worker/

# On VPS:
cd /opt/a47-video-worker
npm run build && cp -r worker/remotion dist/ && pm2 restart a47-video-worker
```

**Required env var on VPS:** `OPENROUTER_API_KEY` (for vision scoring)
