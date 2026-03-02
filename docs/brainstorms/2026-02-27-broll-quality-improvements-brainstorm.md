# B-Roll Quality Improvements Brainstorm

**Date**: 2026-02-27 (updated 2026-03-02)
**Status**: Active (timestamp intelligence, dedup fix, dynamic on-cam split added)
**Context**: Run analysis `778926dc` revealed 4 systemic B-roll issues. The most relevant video (actual match highlights) never surfaced because the system doesn't search for it. 8/11 YouTube clips were rejected by caption detection. Only 1 candidate per scene survived, so scoring (quality comparison) never ran. **Update (Mar 1)**: OpenClaw team's B-roll improvement doc revealed a critical gap — our system has NO intelligent timestamp selection within videos (hardcoded `startSec: 5`). Their 4-tier cascade is a high-impact addition. **Update (Mar 2)**: Added timestamp-aware dedup (Issue 6), dynamic on-cam/b-roll split (Issue 7) — short b-roll segments are a quality killer regardless of how good the clip selection is.

---

## What We're Building

A multi-layered improvement to the B-roll clip acquisition pipeline that addresses 4 issues simultaneously:

1. **Highlight Video Smart Snippeting** — Find the actual match/event highlights video, download its captions, use AI to pick the best timestamp per scene, download only those sections. Multiple scenes can share the same source video at different timestamps.

2. **Smarter Caption Detection** — Update the Haiku vision prompt to distinguish between actual burned-in subtitles (reject) vs. scoreboards, broadcast graphics, and channel watermarks (accept). The current prompt asks "Does this contain burned-in text?" which flags everything.

3. **Deeper Search Pool (ytsearch3)** — Change from `ytsearch1` (1 result) to `ytsearch3` (3 results per query). With 4 queries per scene, this gives up to 12 candidates instead of 4, making scoring meaningful.

4. **Crossfade Resolution Normalization** — Force all clips to normalize to exactly 720x1280 so FFmpeg xfade transitions work consistently.

5. **Per-Clip Timestamp Intelligence** *(Added Mar 1)* — Replace the hardcoded `startSec: 5` with a cascading AI-powered system that finds the best starting timestamp within each YouTube video. Inspired by OpenClaw's 4-tier approach (Gemini visual → transcript analysis → vision frame probe → fixed fallback).

6. **Timestamp-Aware Dedup** *(Added Mar 2)* — Current dedup uses `usedClipIds.add(videoId)` which blocks an entire video after one scene uses it. With smart timestamps, the same video at different timestamps should be allowed. Change dedup key to `videoId:startSec-endSec`.

7. **Dynamic On-Cam / B-Roll Duration Split** *(Added Mar 2)* — The hardcoded 5s on-cam duration creates 1-1.3s b-roll segments on short TTS scenes — a visual blip that cuts away before the viewer processes it. Even with perfect clip selection and timestamp intelligence, a 1s b-roll segment is useless. Fix: proportional split with 3s minimum b-roll guarantee.

---

## Why This Approach

### Highlight Video is the Highest-Impact Fix

The run analysis showed the orchestrator used CAUSE/EFFECT/SYMBOL visual modes to generate conceptual queries ("EuroLeague basketball game action European arenas"). These found *generic* EuroLeague footage (Olympiacos vs Monaco), not the *actual* Dubai vs Lyon-Villeurbanne game.

Meanwhile, the actual match highlights video (`0mXUD3GzhiY`) existed on YouTube and would have been the #1 result for a direct query like "Dubai Basketball Lyon-Villeurbanne EuroLeague highlights." This video is far more relevant — it shows the actual players, venue, and game moments being narrated.

**Key insight from user**: A long highlight video (5-10 min) contains multiple relevant moments — the winning shot, player celebrations, gameplay action. Instead of using a different video per scene, **take different timestamps from the same highlight video**. This ensures visual consistency (same arena, same teams, same color palette) while showing different moments matching each scene's narration.

### Parallel Strategy (Not Replace)

Both approaches run simultaneously:
- **Highlight flow**: Finds the match video → AI picks timestamps per scene → downloads sections
- **Per-scene flow**: Existing orchestrator queries (CAUSE/EFFECT/SYMBOL) find supplementary footage
- **Scoring**: All candidates from both flows compete in the same scoring round per scene

This way, if no highlight video exists (e.g., a policy article about economic impacts), the per-scene search still works. The highlight flow is additive, not a replacement.

### Captions-First Download Strategy

For the highlight video, don't download the full 5-10 min video. Instead:
1. `yt-dlp --write-auto-subs --skip-download` → fetch just the auto-captions (fast, ~KB)
2. AI reads captions + all scene dialogues → picks best timestamp per scene
3. `yt-dlp --download-sections *start-end` → download only the 2-3s sections needed

This saves bandwidth (KB of captions vs. 100MB+ of video) and is faster.

---

## Key Decisions

### 1. Highlight flow supplements per-scene search (not replaces)
Both run in parallel. All candidates scored together. If no highlights exist, existing flow is unaffected.

### 2. AI analyzes YouTube auto-captions to pick timestamps
Cheaper and faster than frame-by-frame vision analysis. Works well for sports/news highlights that always have auto-captions. Falls back to per-scene search if no captions available.

### 3. ytsearch3 (3 results per query)
3 results × 4 queries = up to 12 candidates per scene. Good balance — meaningful scoring without excessive download time. The GCP proxy's `/search-download` endpoint needs updating to support multiple results.

### 4. Smarter caption detection prompt
Current prompt (line 120-128 of `clip-validator.ts`):
```
"Does this video clip contain burned-in text or captions overlaid on the footage?"
```
This flags scoreboards, broadcast graphics, and watermarks — all normal in sports footage. New prompt should explicitly distinguish:
- **REJECT**: Permanent subtitle text (white/yellow text bars at bottom, covering large area)
- **ACCEPT**: Scoreboards, small channel watermarks, broadcast graphics, game overlays

### 5. Force 720x1280 normalization for crossfade
`cropAndNormalize()` currently produces varying output sizes (704x1248 vs 720x1280) depending on input aspect ratio. Fix: force scale to exactly 720x1280 as the last FFmpeg filter step.

---

## Architecture Overview

```
Article: "Dubai Basketball eases past Lyon-Villeurbanne"
                    │
                    ▼
         ┌─────────────────────┐
         │  Visual Orchestrator │ (Claude Sonnet 4.5)
         │  Reads all scenes    │
         └──────┬──────────────┘
                │
        ┌───────┴────────┐
        ▼                ▼
  HIGHLIGHT FLOW    PER-SCENE FLOW (existing)
        │                │
  1. Generate direct     1. CAUSE/EFFECT/SYMBOL
     match query            queries per scene
        │                │
  2. ytsearch1 →         2. ytsearch3 per query
     find highlights        (3 results each)
        │                │
  3. Fetch auto-caps     3. Download + caption
     (--skip-download)      check + Pexels fallback
        │                │
  4. AI picks best       4. Up to 12 candidates
     timestamp per          per scene
     scene                  │
        │                │
  5. Download only       │
     those sections      │
        │                │
        └───────┬────────┘
                ▼
    ┌───────────────────────┐
    │  Clip Scorer (Haiku)  │
    │  Score ALL candidates │
    │  from both flows      │
    └───────────────────────┘
                │
                ▼
         Best clip per scene
```

---

## Impact Estimate

| Fix | Impact | Effort | Priority |
|-----|--------|--------|----------|
| Highlight video smart snippeting | HIGH — most relevant footage possible | Medium — new flow, AI timestamp picker, proxy changes | P1 |
| Smarter caption detection prompt | HIGH — 73% rejection rate → maybe 20% | Small — prompt change only | P1 |
| ytsearch3 (3 results per query) | MEDIUM — 12 candidates vs 4, scoring actually runs | Small — proxy + acquirer changes | P2 |
| Force 720x1280 normalization | LOW — cosmetic (hard cut vs crossfade) | Small — one-line FFmpeg change | P3 |

---

---

## Issue 5: Per-Clip Timestamp Intelligence (Added 2026-03-01)

### The Problem

Every YouTube clip we download starts from `startSec: 5` — hardcoded in `clip-acquirer.ts` line 311 (`downloadViaProxySearch(sanitized, outputPath, 5, 5, requestId)`) and line 775 (`downloadByVideoId(videoId, ytRawPath, 5, 5, requestId)`).

This means:
- We find the right video but grab a **random 5-second segment** from near the start
- The best visual moment might be at 42 seconds, but we always get seconds 5-10
- Intros, title cards, static shots dominate the first few seconds of most YouTube videos
- We're leaving the most visually engaging footage on the table

### OpenClaw's 4-Tier Cascade (Reference)

Source: `b_roll_improvement.md` from OpenClaw AI team.

They run a cascading fallback chain per YouTube clip:

```
Tier 0: Gemini 2.5 Flash Visual Analysis  ──► "gemini" (30s timeout)
          │ Watches entire video at ~1 FPS, picks best action moment
          │ (fails: timeout, API error, missing key)
          ▼
Tier 1: GPT-4o-mini Transcript Analysis   ──► "transcript" (5s + 15s caption fetch)
          │ Reads auto-captions, finds topic-relevant timestamp
          │ (fails: no captions available)
          ▼
Tier 2: GPT-4o Vision Frame Probe         ──► "vision" (20s timeout)
          │ Extracts frames at 20%, 45%, 70%, vision model picks best
          │ (fails: API error)
          ▼
Tier 3: Fixed 5-Second Skip               ──► "fixed"
          │ This is ALL we currently do.
```

### Our Adaptation (Mapped to Our Stack)

We don't need to copy their exact implementation — we should adapt it to our existing architecture and models. Here's the proposed adaptation:

```
Tier 0: Gemini 2.5 Flash Visual Analysis          ──► "gemini"
          │ Via OpenRouter (we already use OpenRouter for other calls)
          │ Pass YouTube URL + scene dialogue/brollQuery
          │ Returns: { startSec, reasoning }
          │ Timeout: 30s
          │
Tier 1: Caption-Based Timestamp Analysis           ──► "transcript"
          │ We ALREADY have this in highlight-finder.ts
          │ Just need to generalize it for per-clip use (not just highlights)
          │ yt-dlp --write-auto-subs --skip-download → AI picks timestamp
          │ Model: Haiku 4.5 (cheaper than GPT-4o-mini, already in our stack)
          │
Tier 2: Vision Frame Probe                         ──► "vision"
          │ Extract 3 frames at 20%, 45%, 70% of video
          │ Haiku 4.5 vision picks the most engaging one
          │ (We already use Haiku vision for caption detection + scoring)
          │
Tier 3: Fixed 5-Second Skip (current behavior)     ──► "fixed"
```

### Integration Points

**Where it fits in our pipeline**:

Our multi-result search path (`clip-acquirer.ts:734-846`) already separates search from download:
1. `searchYouTubeViaProxy(query, 3)` → returns `[{ videoId, title }]`
2. `downloadByVideoId(videoId, outputPath, 5, 5, requestId)` → downloads from `startSec: 5`

We insert timestamp selection between steps 1 and 2:
```
searchYouTubeViaProxy(query, 3)
  → for each videoId:
      → smartTimestamp(videoId, sceneDialogue, clipDuration)  ← NEW
      → downloadByVideoId(videoId, outputPath, clipDuration, smartStartSec, requestId)
```

**GCP proxy changes needed**:
- New endpoint: `POST /captions` — fetch auto-captions for a video ID without downloading the video
- New endpoint: `POST /probe-frames` — extract 3 JPEG frames at specified timestamps
- These are lightweight operations (no full video download)

**Alternatively** (simpler, no proxy changes):
- Run Gemini directly against the YouTube URL (Gemini can access YouTube natively)
- If Gemini fails, fall back to fixed 5s (skip caption/vision tiers initially)
- Add caption + vision tiers later as refinement

### Cost Analysis

| Tier | Model | Cost per call | Calls per video (3 scenes × 2 clips) | Total |
|------|-------|--------------|---------------------------------------|-------|
| 0 | Gemini 2.5 Flash (OpenRouter) | ~$0.003 | 6 | ~$0.02 |
| 1 | Haiku 4.5 (transcript) | ~$0.001 | only on Tier 0 failure | ~$0 |
| 2 | Haiku 4.5 (vision, 3 frames) | ~$0.005 | only on Tier 0+1 failure | ~$0 |
| **Total per video** | | | | **~$0.02** |

Negligible cost impact. Gemini 2.5 Flash is very cheap and will succeed >80% of the time.

### `timestampSource` Observability

Add to `AcquiredClip` interface:
```typescript
export interface AcquiredClip {
  // ... existing fields ...
  timestampSource?: 'gemini' | 'transcript' | 'vision' | 'fixed';
  startSec?: number;
}
```

Flows into `sceneLog.broll.clips[].timestampSource` → run-log.json → Supabase.

### What We Already Have vs What's New

| Capability | Our Status | Action Needed |
|-----------|------------|---------------|
| Find the right video | ✅ Multi-query search + scoring | None |
| Find the right moment (highlights) | ✅ highlight-finder.ts (caption-based) | Generalize to per-clip |
| Find the right moment (per-clip) | ❌ Hardcoded startSec: 5 | **NEW: 4-tier cascade** |
| Gemini visual analysis | ❌ Not used | **NEW: Tier 0** |
| Vision frame probing | ❌ Not used for timestamps | **NEW: Tier 2** |
| Timestamp observability | ❌ No tracking | **NEW: timestampSource field** |
| Multi-candidate scoring | ✅ Haiku vision | None |
| Caption detection | ✅ Haiku vision | None |
| Cross-scene dedup | ⚠️ usedClipIds blocks entire video | **FIX: Timestamp-aware dedup key** |
| Dynamic on-cam/b-roll split | ❌ Hardcoded 5s on-cam | **NEW: Proportional split + 3s min b-roll** |

---

## Updated Impact Estimate

| Fix | Impact | Effort | Priority |
|-----|--------|--------|----------|
| Highlight video smart snippeting | HIGH — most relevant footage possible | Medium | P1 |
| Smarter caption detection prompt | HIGH — 73% rejection rate → maybe 20% | Small | P1 |
| **Per-clip timestamp intelligence** | **HIGH — right moment from right video** | **Medium — new module + proxy endpoints** | **P1** |
| **Timestamp-aware dedup** | **MEDIUM — allows same video at different timestamps** | **Small — change dedup key format** | **P1** |
| **Dynamic on-cam/b-roll split** | **HIGH — 1s b-roll blips → 3s+ minimum** | **Small — post-TTS adjustment in scene-processor** | **P1** |
| ytsearch3 (3 results per query) | MEDIUM — 12 candidates vs 4 | Small | P2 |
| Force 720x1280 normalization | LOW — cosmetic | Small | P3 |

---

## Updated Architecture Overview

```
Article: "Dubai Basketball eases past Lyon-Villeurbanne"
                    │
                    ▼
         ┌─────────────────────┐
         │  Visual Orchestrator │ (Claude Sonnet 4.5)
         │  Reads all scenes    │
         └──────┬──────────────┘
                │
        ┌───────┴────────┐
        ▼                ▼
  HIGHLIGHT FLOW    PER-SCENE FLOW (existing + timestamp intelligence)
        │                │
  1. Generate direct     1. CAUSE/EFFECT/SYMBOL
     match query            queries per scene
        │                │
  2. ytsearch1 →         2. ytsearch3 per query → get video IDs
     find highlights        │
        │                3. ★ Smart Timestamp Selection ★
  3. Fetch auto-caps        │  Tier 0: Gemini watches video
     (--skip-download)      │  Tier 1: AI reads auto-captions
        │                   │  Tier 2: Vision probes 3 frames
  4. AI picks best          │  Tier 3: Fixed 5s fallback
     timestamp per          │
     scene               4. ★ Timestamp-Aware Dedup ★
        │                   │  Key: videoId:startSec-endSec
  5. Download only          │  Same video OK at different timestamps
     those sections         │
        │                5. Download at AI-selected startSec
        │                │
        └───────┬────────┘
                ▼
    ┌───────────────────────┐
    │  Clip Scorer (Haiku)  │
    │  Score ALL candidates │
    │  from both flows      │
    └───────────────────────┘
                │
                ▼
         Best clip per scene
         (with timestampSource logged)
                │
                ▼
    ┌───────────────────────────────┐
    │  ★ Dynamic On-Cam/B-Roll Split ★  │
    │  Post-TTS: actual duration known   │
    │  Min 3s b-roll, 60/40 target split │
    │  No more 1s b-roll blips           │
    └───────────────────────────────┘
                │
                ▼
         Final scene assembly
```

---

---

## Issue 6: Timestamp-Aware Dedup (Added 2026-03-02)

### The Problem

Current dedup in `clip-acquirer.ts` uses `usedClipIds.add(videoId)` — once a video is used in one scene, it's blocked from all other scenes. This was fine when every clip started at `startSec: 5` (same video = same footage). But with smart timestamp selection, the same video at a different timestamp is entirely different footage.

**Example**: A 5-minute highlight video could provide:
- Scene 1 (hook): Dramatic opening play at `startSec: 12`
- Scene 2 (context): Mid-game action at `startSec: 87`
- Scene 3 (close): Celebration at `startSec: 234`

All three are from the same `videoId` but show completely different moments. The current dedup blocks scenes 2 and 3 from using this video at all.

### The Fix

Change the dedup key from `videoId` to `videoId:startSec-endSec`:

```typescript
// Current (too aggressive — blocks entire video)
usedClipIds.add(videoId);

// Proposed (timestamp-aware — blocks only the specific segment)
const endSec = startSec + clipDurationSec;
usedClipIds.add(`${videoId}:${startSec}-${endSec}`);
```

**Overlap check** (prevents near-duplicate segments):

```typescript
function isSegmentUsed(videoId: string, startSec: number, durationSec: number): boolean {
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

### Proven Pattern

This is already how `highlight-finder.ts` works (line 928 of `clip-acquirer.ts`):
```typescript
usedClipIds.add(`${videoId}:${startSec}-${startSec + clipDuration}`);
```

Just need to apply the same pattern to the per-scene flow.

### Scope

- **Within a run**: Same video at different timestamps = allowed
- **Cross-run**: No dedup needed (each run starts with fresh `usedClipIds` set)
- **Same scene**: Same video ID should still be blocked within one scene's candidates (handled by scorer picking the best one)

---

## Issue 7: Dynamic On-Cam / B-Roll Duration Split (Added 2026-03-02)

*Cross-reference: Full analysis in `docs/plans/2026-03-02-fix-dynamic-oncam-broll-split-plan.md`*

### The Problem

The expander system prompt instructs the AI to set `onCamDurationSec` but in practice it always outputs `5` for every scene. When TTS audio is short (6-7s), the b-roll segment gets only 1-1.3s — a visual blip that cuts away before the viewer processes it.

**Real data from run `2d993419` (Sonal Chauhan / UAE missile strikes):**

| Scene | TTS Duration | On-Cam | B-Roll | Problem |
|-------|-------------|--------|--------|---------|
| s1-hook | 6.32s | 5s | **1.32s** | Missile strike footage flashes for 1s — no impact |
| s2-context | 10.08s | 5s | 5.08s | Works well — good balance |
| s3-close | 6.0s | 5s | **1.0s** | Hotel footage appears for 1s then video ends |

**Why this matters for the B-roll pipeline**: Even with perfect clip selection (Issue 1-3), perfect timestamp intelligence (Issue 5), and proper dedup (Issue 6) — a 1-second b-roll segment is useless. The viewer can't process what they're seeing. This is the last mile that makes all the upstream improvements actually visible.

### The Fix (Option C — Post-TTS Adjustment)

After TTS generates the actual audio and we know the real duration, adjust the split point before the audio split step in `scene-processor.ts`:

```typescript
// After TTS, before splitAudio()
const actualTtsDuration = getAudioDuration(ttsFullPath);
const minBroll = 3;
const effectiveOnCamSec = Math.min(
  scene.onCamDurationSec,
  Math.max(2, actualTtsDuration - minBroll)
);
```

**Split rules:**
- **Minimum b-roll duration**: 3s (anything shorter is a visual blip)
- **Target split**: ~60% on-cam / ~40% b-roll for standard scenes
- **If TTS < 8s**: Cap on-cam at `TTS - 3s` to guarantee minimum b-roll
- **If TTS >= 8s**: Use 60/40 proportional split
- **Minimum on-cam**: 2s (presenter must appear briefly)

**Expected improvement:**

| Scene | TTS Duration | Current On-Cam | Current B-Roll | Proposed On-Cam | Proposed B-Roll |
|-------|-------------|---------------|---------------|----------------|----------------|
| s1-hook (6.32s) | 6.32s | 5s | 1.32s | 3.3s | **3.0s** |
| s2-context (10.08s) | 10.08s | 5s | 5.08s | 6.0s | **4.08s** |
| s3-close (6.0s) | 6.0s | 5s | 1.0s | 3.0s | **3.0s** |

### Why Option C (Not A or B)

- **Option A** (expander prompt change): AI might not consistently calculate correctly, hard to enforce minimum b-roll
- **Option B** (post-expander in server.ts): Needs TTS duration estimate before actual TTS runs — less accurate
- **Option C** (post-TTS in scene-processor.ts): Uses real TTS duration (most accurate), simple change, localized to audio split logic

### Files to Change

- `worker/scene-processor.ts` — adjust `onCamDurationSec` after TTS based on actual audio duration (primary)
- `worker/script-expander.ts` — (optional) update prompt to suggest better splits, but don't rely on it

### Interaction with Other Issues

This fix is **independent** of timestamp intelligence (Issue 5) and dedup (Issue 6) — it can be implemented and tested separately. But together they compound:

1. **Issue 5** ensures we grab the most relevant moment from a video
2. **Issue 6** lets the same source video appear in multiple scenes at different moments
3. **Issue 7** ensures each b-roll segment is long enough for the viewer to actually see it

Without Issue 7, the other fixes deliver clips that flash for 1 second and disappear.

---

## Open Questions

1. **Gemini YouTube access**: Can Gemini 2.5 Flash via OpenRouter access YouTube URLs directly, or does it need the video downloaded first? If it can't access YouTube URLs, we'd need the GCP proxy to extract and forward frames.
2. **Latency budget**: Adding 30s of Gemini analysis per clip × 6 clips = 3 min extra. Is this acceptable for presenter mode (which already takes 6-8 min)? Could be mitigated by running timestamp selection in parallel across clips.

## Resolved Questions

1. **Should DIRECT queries be on every scene?** → No. The highlight flow finds one video, then AI picks different timestamps per scene from that same video. Each scene gets the most relevant moment.
2. **Primary or supplement?** → Supplement. Both highlight flow and per-scene flow run in parallel. All candidates scored together.
3. **How to find timestamps?** → AI analyzes YouTube auto-captions (fast, cheap). Download only the specific sections needed.
4. **Caption detection fix?** → Smarter prompt. Distinguish subtitles (reject) from scoreboards/graphics (accept).
5. **Search depth?** → ytsearch3 (3 results per query). Proxy needs updating to support multiple results.
6. **Vision model?** → Already in pipeline: Claude Haiku 4.5 via OpenRouter. Just needs a better prompt.
7. **Stack for timestamp tiers?** *(Mar 1)* → Gemini 2.5 Flash via OpenRouter (Tier 0), Haiku 4.5 for transcripts + vision (Tiers 1-2). All models already in our stack or easy to add.
8. **Where does timestamp selection fit?** *(Mar 1)* → Between search (get video IDs) and download (get clip). Our multi-result search path already separates these steps.
9. **Gemini vs Haiku for timestamp analysis?** *(Mar 2)* → Both. Gemini 2.5 Flash as primary (Tier 0) — watches full video, understands motion, best quality. Haiku 4.5 as fallback (Tiers 1-2) — already in stack, proven for vision tasks. Gemini sees motion; Haiku sees static frames. Use both in the cascade.
10. **Dedup: same video different timestamps?** *(Mar 2)* → Allowed. Change dedup key from `videoId` to `videoId:startSec-endSec` with overlap check. Already proven in highlight-finder.ts. No cross-run dedup needed.
11. **On-cam/b-roll split approach?** *(Mar 2)* → Option C (post-TTS adjustment). Uses actual audio duration, most accurate, simple change in scene-processor.ts. Minimum 3s b-roll, proportional 60/40 split.
