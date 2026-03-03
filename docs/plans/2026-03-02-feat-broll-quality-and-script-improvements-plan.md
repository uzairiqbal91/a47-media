---
title: "feat: B-Roll Quality Improvements + Script Humanization"
type: feat
status: active
date: 2026-03-02
brainstorm: docs/brainstorms/2026-02-27-broll-quality-improvements-brainstorm.md
related: docs/plans/2026-03-02-feat-video-script-humanization-plan.md
---

# feat: B-Roll Quality Improvements + Script Humanization

## Overview

A phased improvement to the video worker pipeline addressing 7 issues across two domains: **B-roll clip quality** (Issues 1-7) and **script humanization** (Issue 8). Two issues are already complete (Issue 2: caption detection prompt, Issue 7: dynamic on-cam/b-roll split). This plan covers the remaining 6 items in dependency order.

**Goal**: Videos that use the right footage, from the right moment, at the right length, with natural-sounding narration.

## Current Status

| Issue | Description | Status |
|-------|-------------|--------|
| 7 | Dynamic on-cam/b-roll split | ✅ Deployed to VPS |
| 2 | Smarter caption detection prompt | ✅ Already live in `clip-validator.ts` |
| 4 | 720x1280 normalization | ✅ Deployed to VPS |
| 3 | ytsearch3 deeper search pool (MAX_CANDIDATES=8) | ✅ Deployed to VPS |
| 5 | Per-clip timestamp intelligence (Gemini + Transcript + fixed fallback) | ✅ Deployed to VPS |
| 6 | Timestamp-aware dedup (segment overlap check) | ✅ Deployed to VPS |
| 1 | Highlight video smart snippeting | ✅ Enabled on VPS (`ENABLE_HIGHLIGHT_SNIPPETING=true`) |
| 8 | Script humanization (prompt + refiner) | 📋 Planned (separate plan doc) |

## Implementation Phases

### Phase 1: Quick Wins (Issues 4, 7 deploy)
*Effort: Small — 1 session. No proxy changes. Independent of all other issues.*

### Phase 2: Deeper Search Pool (Issue 3)
*Effort: Small — GCP proxy + clip-acquirer changes. Independent of Phase 3-4.*

### Phase 3: Timestamp Intelligence (Issue 5)
*Effort: Medium — New module, proxy endpoint, cascade logic.*

### Phase 4: Timestamp-Aware Dedup (Issue 6)
*Effort: Small — Depends on Phase 3 being live. One-line change + overlap check.*

### Phase 5: Highlight Snippeting (Issue 1)
*Effort: Small — Already built behind `ENABLE_HIGHLIGHT_SNIPPETING`. Test and enable.*

### Phase 6: Script Humanization (Issue 8)
*Effort: Medium — Independent of Phases 1-5. Can run in parallel.*

---

## Phase 1: Quick Wins

### Issue 7 Deploy: Dynamic On-Cam / B-Roll Split

**Status**: Code is written in local `worker/scene-processor.ts`. Not yet deployed to VPS.

**What was built** (already in codebase):
- `computeOnCamDuration()` function with 4 constants: `MIN_BROLL_GUARANTEED_SEC=3.0`, `MIN_ONCAM_SEC=2.0`, `ONCAM_RATIO_TARGET=0.6`, `SHORT_TTS_THRESHOLD=8.0`
- Replaces the old `Math.min(scene.onCamDurationSec, Math.floor(fullDuration))` with proportional split logic
- Guarantees minimum 3s b-roll on every scene

**Deploy steps**:
1. SSH to VPS
2. Pull latest code
3. `npm run build && cp worker/remotion/components/*.tsx dist/remotion/components/ && cp worker/remotion/*.tsx dist/remotion/ && pm2 restart a47-video-worker`
4. Run 1 test video, verify scene split logs show "Dynamic on-cam/b-roll split applied"

**Acceptance criteria**:
- [ ] No scene has b-roll < 3s unless TTS < 5s total
- [ ] Run log shows `effective` vs `requested` on-cam values

### Issue 4: 720x1280 Resolution Normalization

**Problem**: `normalizeOnly()` in [clip-acquirer.ts:440](worker/pipeline/clip-acquirer.ts#L440) does `fps=30,setpts=PTS-STARTPTS,setsar=1:1` but does NOT force output to 720x1280. This causes xfade transitions to fail when clips have different resolutions.

**Proven pattern**: `normalizeSnippet()` in [highlight-finder.ts:278](worker/pipeline/highlight-finder.ts#L278) already forces 720x1280:
```
crop=min(iw,ih*9/16):min(ih,iw*16/9),scale=720:1280:force_original_aspect_ratio=disable,setsar=1:1,fps=30
```

**Fix**: Update `normalizeOnly()` to add scale+pad after existing filters.

**File**: `worker/pipeline/clip-acquirer.ts`

```typescript
// BEFORE (line 444):
'-vf', 'fps=30,setpts=PTS-STARTPTS,setsar=1:1',

// AFTER:
'-vf', 'fps=30,setpts=PTS-STARTPTS,scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:black,setsar=1:1',
```

**Why `pad` instead of `force_original_aspect_ratio=disable`**: The highlight-finder approach (`disable`) can stretch non-9:16 content. Using `decrease` + `pad` preserves aspect ratio and adds black bars if needed — safer for clips from Pexels which may be slightly off-ratio.

**Test**: Run a video with mixed YouTube (already 9:16) + Pexels clips. Verify all clips are exactly 720x1280 via `ffprobe -v error -select_streams v:0 -show_entries stream=width,height`.

**Acceptance criteria**:
- [ ] All clips output by `normalizeOnly()` are exactly 720×1280
- [ ] xfade transitions render without FFmpeg errors
- [ ] No visible stretching on vertical clips

---

## Phase 2: Deeper Search Pool (Issue 3)

**Problem**: Currently `downloadViaProxySearch()` in [clip-acquirer.ts:311](worker/pipeline/clip-acquirer.ts#L311) does a single `ytsearch1` call — one result per query. With 4 queries per scene, we get max 4 candidates. Often only 1-2 survive caption detection, so scoring never runs.

**Goal**: 3 results per query via `ytsearch3`, giving up to 12 candidates per scene.

### GCP Proxy Changes

**File**: `worker/deploy/gcp-proxy/server.mjs`

The `/search-download` endpoint currently does `ytsearch1:${query}` (single result, search + download in one call). We need a new approach:

**Option A** (recommended): Leverage the existing `/search` endpoint (already supports `maxResults: 1-5`) + existing `/download` endpoint. The multi-result search path in [clip-acquirer.ts:734](worker/pipeline/clip-acquirer.ts#L734) already does this:
1. `searchYouTubeViaProxy(query, 3)` → returns `[{videoId, title}]`
2. For each result: `downloadByVideoId(videoId, path, dur, start, requestId)`

**No proxy code changes needed.** The existing `/search` and `/download` endpoints already support this flow.

### Worker Changes

**File**: `worker/pipeline/clip-acquirer.ts`

**Change 1**: In `downloadYouTube()` ([line 296](worker/pipeline/clip-acquirer.ts#L296)), switch from single-call `downloadViaProxySearch()` to multi-result search+download:

```typescript
// BEFORE (line 310-311):
if (YT_PROXY_AVAILABLE) {
  const proxyResult = await downloadViaProxySearch(sanitized, outputPath, 5, 5, requestId);
  ...
}

// AFTER: Move to multi-result flow (search 3, download best)
// The existing multi-result path at line 734 already does this correctly.
// Just need to make downloadYouTube() use it.
```

**Change 2**: Make the multi-result search path the default (currently gated behind `!MULTI_ORIENTATION_ENABLED`). The `else` branch at [line 733](worker/pipeline/clip-acquirer.ts#L733) already implements the `searchYouTubeViaProxy(query, 3)` → download loop. Ensure this path is always active.

**Change 3**: Increase `MAX_CANDIDATES` from 5 to 8 in [line 749](worker/pipeline/clip-acquirer.ts#L749). With 4 queries × 3 results, we want to score more candidates:

```typescript
const MAX_CANDIDATES = 8; // Up from 5 — meaningful scoring with ytsearch3
```

**Acceptance criteria**:
- [ ] Run log shows 3+ YouTube search results per query
- [ ] Scoring runs on 3+ candidates (not skipped due to only 1 candidate)
- [ ] Total scene acquisition time stays under 90s (parallelism helps)

---

## Phase 3: Timestamp Intelligence (Issue 5)

**Problem**: Every YouTube clip starts from `startSec: 5` — hardcoded at [clip-acquirer.ts:311](worker/pipeline/clip-acquirer.ts#L311) and [line 775](worker/pipeline/clip-acquirer.ts#L775). We find the right video but grab a random segment from the beginning.

### New Module: `worker/pipeline/smart-timestamp.ts`

A 4-tier cascade that finds the best starting timestamp within a YouTube video:

```
Tier 0: Gemini 2.5 Flash Visual Analysis   → "gemini" (30s timeout)
  │ Passes YouTube URL directly to Gemini (can access YouTube natively)
  │ Prompt: "Watch this video. For the scene about [dialogue], what timestamp
  │          shows the most visually engaging action? Return {startSec, reasoning}"
  ▼
Tier 1: Caption-Based Transcript Analysis   → "transcript" (5s + 15s caption fetch)
  │ Fetches auto-captions via GCP proxy /captions endpoint (already exists, line 439)
  │ AI reads captions + scene dialogue → picks best timestamp
  │ Model: Haiku 4.5 (already in stack)
  │ Reuses captionsToTranscript() pattern from highlight-finder.ts:146
  ▼
Tier 2: Vision Frame Probe                  → "vision" (20s timeout)
  │ Extracts 3 frames at 20%, 45%, 70% of video via ffmpeg on GCP proxy
  │ Haiku 4.5 vision picks the most engaging one
  │ Requires new GCP proxy endpoint: POST /probe-frames
  ▼
Tier 3: Fixed 5-Second Skip (current)      → "fixed"
```

```typescript
// worker/pipeline/smart-timestamp.ts

export interface TimestampResult {
  startSec: number;
  source: 'gemini' | 'transcript' | 'vision' | 'fixed';
  reasoning?: string;
  elapsedMs: number;
}

export async function selectTimestamp(
  videoId: string,
  sceneDialogue: string,
  clipDurationSec: number,
  brollQuery: string,
): Promise<TimestampResult>
```

### Tier 0: Gemini Visual Analysis

**Model**: `google/gemini-2.5-flash` via OpenRouter (already using OpenRouter for all AI calls).

**Key question (from brainstorm)**: Can Gemini via OpenRouter access YouTube URLs directly? If not, we skip Tier 0 initially and start from Tier 1. This needs testing.

**Implementation**:
```typescript
async function tier0Gemini(
  videoId: string,
  sceneDialogue: string,
  brollQuery: string,
): Promise<{ startSec: number; reasoning: string } | null> {
  const youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
      'X-Title': 'A47 Video Worker - Timestamp Selector',
    },
    body: JSON.stringify({
      model: 'google/gemini-2.5-flash',
      messages: [{
        role: 'user',
        content: `Watch this YouTube video: ${youtubeUrl}\n\n`
          + `I need a ${clipDurationSec}-second clip for a news scene about: "${sceneDialogue.slice(0, 200)}"\n`
          + `Search query was: "${brollQuery}"\n\n`
          + `What timestamp shows the most visually engaging and relevant action for this scene?\n`
          + `Avoid intros, title cards, and static shots.\n`
          + `Return JSON only: {"startSec": <number>, "reasoning": "<1 sentence>"}`
      }],
      temperature: 0,
      max_tokens: 100,
      response_format: { type: 'json_object' },
    }),
    signal: AbortSignal.timeout(30_000),
  });

  // Parse response, validate startSec is a number >= 0
  // Return null on any error (cascade to Tier 1)
}
```

### Tier 1: Caption-Based Analysis

Reuses the proven pattern from [highlight-finder.ts:118-141](worker/pipeline/highlight-finder.ts#L118) (`fetchCaptions()`) and [highlight-finder.ts:146](worker/pipeline/highlight-finder.ts#L146) (`captionsToTranscript()`).

**Difference from highlight-finder**: Highlight-finder picks timestamps for ALL scenes from one video. Smart-timestamp picks ONE timestamp for ONE video-scene pair.

```typescript
async function tier1Transcript(
  videoId: string,
  sceneDialogue: string,
  clipDurationSec: number,
): Promise<{ startSec: number; reasoning: string } | null> {
  // 1. Fetch captions via GCP proxy /captions endpoint
  const captions = await fetchCaptionsViaProxy(videoId);
  if (!captions) return null;

  // 2. Convert to transcript with timestamps
  const transcript = captionsToTranscript(captions);
  if (!transcript || transcript.length < 50) return null;

  // 3. AI picks best timestamp
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { /* same as above */ },
    body: JSON.stringify({
      model: HAIKU_MODEL,
      messages: [{
        role: 'system',
        content: 'You select the best timestamp in a YouTube video for a news B-roll clip. Return JSON only.',
      }, {
        role: 'user',
        content: `TRANSCRIPT:\n${transcript.slice(0, 4000)}\n\n`
          + `SCENE NARRATION: "${sceneDialogue.slice(0, 200)}"\n`
          + `CLIP DURATION: ${clipDurationSec}s\n\n`
          + `Pick the timestamp where the most visually relevant action happens for this scene.\n`
          + `Return: {"startSec": <number>, "reasoning": "<1 sentence>"}`
      }],
      temperature: 0,
      max_tokens: 100,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  // Parse and validate
}
```

### Tier 2: Vision Frame Probe

**Requires new GCP proxy endpoint**: `POST /probe-frames`

**GCP proxy addition** (`worker/deploy/gcp-proxy/server.mjs`):
```javascript
// POST /probe-frames - Extract JPEG frames at specified percentages
// Input: { videoId, percentages: [20, 45, 70] }
// Output: multipart response with 3 JPEG frames
// OR: { frames: [{ percent: 20, base64: "..." }, ...] }
app.post('/probe-frames', auth, async (req, res) => {
  // 1. Download video to temp (yt-dlp, 30s clip from start)
  // 2. ffmpeg -ss <percent*duration> -i input -frames:v 1 -q:v 2 frame.jpg
  // 3. Return base64-encoded frames
});
```

**Worker side**: Send 3 frames to Haiku vision, ask which is most engaging for the scene.

### Integration Points

**Where timestamp selection plugs in** — the multi-result search path at [clip-acquirer.ts:760-775](worker/pipeline/clip-acquirer.ts#L760):

```typescript
// BEFORE:
for (const { videoId, title } of searchResults) {
  const dlResult = await downloadByVideoId(videoId, ytRawPath, 5, 5, requestId);

// AFTER:
for (const { videoId, title } of searchResults) {
  // Smart timestamp selection (cascading fallback)
  const ts = await selectTimestamp(videoId, sceneDialogue, clipDuration, query);
  const dlResult = await downloadByVideoId(videoId, ytRawPath, clipDuration, ts.startSec, requestId);
```

Also update `downloadViaProxySearch()` call at [line 311](worker/pipeline/clip-acquirer.ts#L311):
```typescript
// BEFORE:
const proxyResult = await downloadViaProxySearch(sanitized, outputPath, 5, 5, requestId);

// AFTER:
const ts = await selectTimestamp(/* need videoId first — this path doesn't have it */);
// NOTE: downloadViaProxySearch() does search+download in one call, so we can't insert
// timestamp selection between search and download. Either:
// (a) Switch this path to use search → timestamp → download (preferred), or
// (b) Only use smart timestamps in the multi-result path
```

**Recommendation**: Phase 2 already makes multi-result search the default path. Smart timestamps only need to work there.

### Observability

Add `timestampSource` to `AcquiredClip` interface:

```typescript
export interface AcquiredClip {
  // ... existing fields ...
  timestampSource?: 'gemini' | 'transcript' | 'vision' | 'fixed';
  startSec?: number;
}
```

Flows into `clipLogs` → run-log.json → Google Sheets.

### Cost Analysis

| Tier | Model | Cost per call | Calls per video (3 scenes × 3 clips) | Total |
|------|-------|--------------|---------------------------------------|-------|
| 0 | Gemini 2.5 Flash | ~$0.003 | 9 | ~$0.03 |
| 1 | Haiku 4.5 | ~$0.001 | only on Tier 0 failure | ~$0 |
| 2 | Haiku 4.5 vision | ~$0.005 | only on Tier 0+1 failure | ~$0 |
| **Total per video** | | | | **~$0.03** |

### Latency Analysis

| Tier | Time per call | Mitigation |
|------|---------------|------------|
| 0 | ~5-15s | Run in parallel across candidates within a query batch |
| 1 | ~5s (caption fetch) + ~3s (AI) | Caption fetch cacheable per videoId |
| 2 | ~10s (download+extract) + ~5s (AI) | Only on Tier 0+1 failure |
| Total added | ~10-20s per scene | Acceptable — currently 60-120s for scene processing |

**Feature flag**: `ENABLE_SMART_TIMESTAMPS=true` (default: `false` initially)

**Acceptance criteria**:
- [ ] Run log shows `timestampSource` for each clip (gemini/transcript/vision/fixed)
- [ ] Gemini tier succeeds >70% of the time when YouTube URL is accessible
- [ ] Clips start at AI-selected timestamps, not always at 5s
- [ ] Total pipeline time increases by <30s per video
- [ ] Fall-through to fixed:5 when all tiers fail (fail-open)

---

## Phase 4: Timestamp-Aware Dedup (Issue 6)

**Depends on**: Phase 3 (timestamp intelligence). Without smart timestamps, all clips start at `startSec: 5`, making timestamp-aware dedup pointless.

**Problem**: Current dedup at [clip-acquirer.ts:1020](worker/pipeline/clip-acquirer.ts#L1020) uses `usedClipIds.add(selected.clipId)` — blocks the entire video after one scene uses it.

**Fix**: Change dedup key from `videoId` to `videoId:startSec-endSec`.

### Changes

**File**: `worker/pipeline/clip-acquirer.ts`

**Change 1**: Update `usedClipIds.add()` at [line 1020](worker/pipeline/clip-acquirer.ts#L1020):

```typescript
// BEFORE:
if (selected.clipId) {
  usedClipIds.add(selected.clipId);
}

// AFTER:
if (selected.clipId) {
  const startSec = selected.startSec ?? 5;
  const endSec = startSec + clipDuration;
  usedClipIds.add(`${selected.clipId}:${startSec}-${endSec}`);
}
```

**Change 2**: Update within-scene dedup filter at [line 960](worker/pipeline/clip-acquirer.ts#L960):

```typescript
// BEFORE:
const filteredCandidates = candidates.filter(c => {
  if (!c.clipId) return true;
  return !usedClipIds.has(c.clipId);
});

// AFTER:
const filteredCandidates = candidates.filter(c => {
  if (!c.clipId) return true;
  const startSec = c.startSec ?? 5;
  return !isSegmentUsed(c.clipId, startSec, clipDuration, usedClipIds);
});
```

**Change 3**: Add `isSegmentUsed()` overlap check function:

```typescript
function isSegmentUsed(
  videoId: string,
  startSec: number,
  durationSec: number,
  usedClipIds: Set<string>,
): boolean {
  const endSec = startSec + durationSec;
  for (const key of usedClipIds) {
    if (!key.startsWith(`${videoId}:`)) continue;
    const [usedStart, usedEnd] = key.split(':')[1].split('-').map(Number);
    // Reject if segments overlap by more than 1s
    if (startSec < usedEnd - 1 && endSec > usedStart + 1) return true;
  }
  return false;
}
```

**Change 4**: Add `startSec` to `ClipCandidate` interface:

```typescript
interface ClipCandidate {
  // ... existing fields ...
  startSec?: number;  // From smart-timestamp selection
}
```

**Proven pattern**: This is already how highlight-finder integrates at [clip-acquirer.ts:928](worker/pipeline/clip-acquirer.ts#L928):
```typescript
const highlightClipId = `${highlightSnippet.videoId}:${highlightSnippet.startSec}-${highlightSnippet.endSec}`;
```

**Acceptance criteria**:
- [ ] Same YouTube video can appear in 2+ scenes at different timestamps
- [ ] Same video at overlapping timestamps (within 1s) is still blocked
- [ ] Run log shows different `startSec` values for same `videoId` across scenes

---

## Phase 5: Highlight Video Smart Snippeting (Issue 1)

**Status**: Already built in [highlight-finder.ts](worker/pipeline/highlight-finder.ts). Integrated into `server.ts` at [line 15](worker/server.ts#L15). Gated behind `ENABLE_HIGHLIGHT_SNIPPETING` env var.

**What it does**:
1. Builds a direct search query from article title (e.g., "Dubai Basketball Lyon highlights")
2. Searches YouTube via GCP proxy for the highlight video
3. Fetches auto-captions (via `/captions` endpoint)
4. AI (Haiku) picks best timestamp per scene from captions
5. Downloads only those sections, normalizes to 720x1280
6. Injects snippets as extra candidates in each scene's scoring round

**Action needed**: Test and enable.

**Steps**:
1. Set `ENABLE_HIGHLIGHT_SNIPPETING=true` on VPS
2. Run 3 test videos covering:
   - Sports article (should find highlight video)
   - Politics article (likely no highlights — should fall through gracefully)
   - Business article (may or may not have highlights)
3. Verify:
   - Highlight snippets appear in scoring candidates
   - When highlight video wins scoring, it's used
   - When no highlight video found, pipeline proceeds normally
   - No errors or timeouts blocking the pipeline

**Acceptance criteria**:
- [ ] Sports articles use actual match highlight footage
- [ ] Non-sports articles degrade gracefully (no errors)
- [ ] Run log shows `highlight-finder` section with videoId, captions status, snippets

---

## Phase 6: Script Humanization (Issue 8)

**Full plan**: [2026-03-02-feat-video-script-humanization-plan.md](2026-03-02-feat-video-script-humanization-plan.md)

**Summary**: Two parts running independently of B-roll improvements:

### Part 1: Storyboard Prompt Overhaul

**File**: `src/lib/ai/video-storyboard-prompt.ts`

- Strip micro-formatting rules (max 15 words/sentence, comma placement, etc.)
- Simplify Ali/Aisha personas to 2-3 sentences each
- Add conversational voice target ("smart friend explaining news over coffee")
- Add 2-3 example script excerpts
- Keep: scene duration rules, word budget (2.5 wps), banned words, visual description rules

### Part 2: Script Refiner Module

**New file**: `worker/script-refiner.ts` (already created and integrated)

- Runs before `expandStoryboard()` in `server.ts` (line 194-223)
- Rewrites draft narration for natural spoken delivery
- Gated behind `ENABLE_SCRIPT_REFINER` env var
- Model: Claude Sonnet 4.5 via OpenRouter
- Fail-open: falls back to draft narration on error
- Word budget: total must stay within +/-5%

**Remaining work**:
- [ ] Overhaul storyboard prompt (Part 1 — not yet done)
- [ ] Curate 2-3 example scripts after testing with new prompt
- [ ] Enable `ENABLE_SCRIPT_REFINER=true` and test on 5 videos

---

## Deployment Sequence

```
Phase 1 (Day 1):
├── Deploy Issue 7 (dynamic split) — already coded
├── Deploy Issue 4 (720x1280 normalization) — small FFmpeg change
└── Test both with 2-3 videos

Phase 2 (Day 2):
├── Confirm multi-result search path works with ytsearch3
├── Increase MAX_CANDIDATES to 8
└── Test scoring with 5+ candidates

Phase 3 (Day 3-4):
├── Build smart-timestamp.ts module
├── Test Gemini YouTube URL access via OpenRouter
├── If Gemini works: implement full 4-tier cascade
├── If Gemini blocked: start from Tier 1 (captions)
├── Add /probe-frames to GCP proxy (Tier 2)
└── Wire into multi-result search path

Phase 4 (Day 4):
├── Change dedup key format
├── Add isSegmentUsed() overlap check
└── Test same video appearing in multiple scenes

Phase 5 (Day 4-5):
├── Enable ENABLE_HIGHLIGHT_SNIPPETING=true
└── Test on 3 article types

Phase 6 (Can run in parallel with Phases 1-5):
├── Overhaul storyboard prompt
├── Test prompt changes (5 videos, refiner OFF)
├── Enable script refiner (5 videos, refiner ON)
└── Curate example scripts
```

## VPS Deployment Notes

**Critical**: Follow the safe deploy sequence (never `cp -r remotion dist/`):
```bash
npm run build && \
cp worker/remotion/components/*.tsx dist/remotion/components/ && \
cp worker/remotion/*.tsx dist/remotion/ && \
pm2 restart a47-video-worker
```

**GCP proxy deploy** (for Phase 3 Tier 2):
```bash
scp worker/deploy/gcp-proxy/server.mjs a47-yt-proxy:/opt/yt-proxy/server.mjs && \
gcloud compute ssh a47-yt-proxy -- 'pm2 restart yt-proxy'
```

**Environment variables to add**:
```bash
# Phase 3
ENABLE_SMART_TIMESTAMPS=true

# Phase 5
ENABLE_HIGHLIGHT_SNIPPETING=true

# Phase 6
ENABLE_SCRIPT_REFINER=true
```

## Files to Modify

### New Files
- `worker/pipeline/smart-timestamp.ts` — 4-tier timestamp cascade (Phase 3)

### Modified Files
- `worker/pipeline/clip-acquirer.ts` — normalization fix (Phase 1), ytsearch3 (Phase 2), timestamp integration (Phase 3), dedup fix (Phase 4)
- `worker/pipeline/clip-acquirer.ts:AcquiredClip` — add `timestampSource`, `startSec` fields (Phase 3)
- `worker/deploy/gcp-proxy/server.mjs` — add `/probe-frames` endpoint (Phase 3, Tier 2)
- `worker/run-logger.ts` — add timestamp source tracking (Phase 3)
- `worker/sheets-logger.ts` — add timestamp source column (Phase 3)
- `src/lib/ai/video-storyboard-prompt.ts` — prompt overhaul (Phase 6)

### Already Modified (deploy only)
- `worker/scene-processor.ts` — dynamic on-cam/b-roll split (Phase 1 deploy)
- `worker/pipeline/clip-validator.ts` — caption detection prompt (already live)

### Already Built (enable only)
- `worker/pipeline/highlight-finder.ts` — highlight snippeting (Phase 5 enable)
- `worker/script-refiner.ts` — script humanization (Phase 6 enable)
- `worker/server.ts` — refiner integration (Phase 6, lines 194-223)

## Risk Analysis

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Gemini can't access YouTube URLs via OpenRouter | Medium | Low | Skip Tier 0, start from Tier 1 (captions). Test early in Phase 3. |
| Smart timestamps add too much latency | Low | Medium | Feature flag OFF by default. Parallelize across candidates. |
| 720x1280 normalization adds re-encode time | Low | Low | Already re-encoding for fps=30. Scale filter adds <1s. |
| ytsearch3 returns 3 near-identical results | Medium | Low | Dedup by videoId within search results (already done at line 764). |
| Highlight finder finds wrong video | Medium | Low | Snippets compete in scoring — wrong video just loses. |
| Script refiner makes narration worse | Medium | High | Feature flag. Manual review before enabling permanently. |

## Institutional Learnings Applied

From `docs/solutions/`:
- **FFmpeg `-shortest` unreliable**: Use explicit `-t` trim (already applied in scene-processor)
- **A/V sync drift**: All timing through `timing-orchestrator.ts` (no manual offset accumulation)
- **YouTube bot-blocked from Hostinger**: All YouTube access via GCP proxy (never local yt-dlp)
- **VPS deploy**: Never `cp -r remotion dist/` (stale source overwrites compiled JS)
- **OpenRouter model format**: Use `anthropic/claude-haiku-4.5` not date-suffixed variants
- **Clip scorer needs titles**: Pass `candidateTitles` for relevance matching (already done)

## References

### Internal
- Brainstorm: [2026-02-27-broll-quality-improvements-brainstorm.md](../brainstorms/2026-02-27-broll-quality-improvements-brainstorm.md)
- Script humanization plan: [2026-03-02-feat-video-script-humanization-plan.md](2026-03-02-feat-video-script-humanization-plan.md)
- Highlight finder: [highlight-finder.ts](../../worker/pipeline/highlight-finder.ts)
- Clip acquirer: [clip-acquirer.ts](../../worker/pipeline/clip-acquirer.ts)
- Smart timestamp (new): [smart-timestamp.ts](../../worker/pipeline/smart-timestamp.ts) *(to be created)*
- GCP proxy: [server.mjs](../../worker/deploy/gcp-proxy/server.mjs)
- Scene processor: [scene-processor.ts](../../worker/scene-processor.ts)

### External
- OpenClaw B-roll improvement reference: `b_roll_improvement.md` (4-tier cascade inspiration)
- Gemini 2.5 Flash on OpenRouter: model ID `google/gemini-2.5-flash`
