---
title: Gemini 2.5 Flash via OpenRouter Cannot Process YouTube URLs — Defaults to Constant startSec Value
category: integration-issues
tags: [gemini, openrouter, youtube, video-processing, hallucination, timestamp-selection, broll]
component: worker/pipeline/smart-timestamp.ts
date: 2026-03-02
severity: medium
root_cause: Gemini 2.5 Flash via OpenRouter's chat completions API cannot actually watch/process YouTube video URLs passed as text input. It generates plausible-sounding reasoning but returns a constant numeric default (startSec 10) regardless of actual video content.
---

# Gemini via OpenRouter Video URL Hallucination — Fallback to Transcript

## Problem

In the A47 video worker, `smart-timestamp.ts` implements a tiered cascade to pick the best starting timestamp in YouTube videos for B-roll clips. Tier 0 used Gemini 2.5 Flash via OpenRouter to "watch" a YouTube URL and return a timestamp.

In production (run `4b737d37-ecfb-4d73-85f9-0e8abee9102a`, 2026-03-02), Gemini returned `startSec: 10` for **ALL 24+ clips across 3 scenes**. The reasoning text varied and was plausible:

```
videoId: "MYiF7k0bsH4"  startSec: 10  "dynamic, wide shot of the Dubai Marina skyline..."
videoId: "yr20QTWLnP4"  startSec: 10  "multiple projectiles being intercepted in the night sky..."
videoId: "Tl7qd5-96Rg"  startSec: 10  "dynamic, wide shot of multiple container cranes..."
videoId: "yxwLsEuLz9w"  startSec: 10  "a plane engulfed in flames and smoke..."
```

Different videos, different topics (Dubai skyline, missile interceptions, port footage, plane damage) — all returned 10. Classic hallucination: plausible reasoning, constant output.

## Solution

### Root Cause

OpenRouter's chat completions API for Gemini 2.5 Flash does not support video URL ingestion. When given a YouTube URL as input text, Gemini cannot actually watch or analyze video content. Instead, it generates plausible-sounding reasoning about what the video *might* contain based on the URL, title context, and query — while consistently defaulting to `startSec: 10` regardless of actual video content.

### Fix Applied

1. **Disabled Tier 0 (Gemini) call** in the `selectTimestamp()` function — commented out with explanation
2. **Preserved `tier0Gemini()` function code** intact for future re-testing if OpenRouter adds video support
3. **Promoted Tier 1 (Haiku caption analysis)** as the primary timestamp selection method
4. **Updated module header comments** with explanation of why Gemini was disabled

```typescript
// In selectTimestamp():

// Tier 0: Gemini visual analysis — DISABLED (hallucates, always returns 10s)
// See module header comment for details.

// Tier 1: Caption-based transcript analysis (now primary)
const transcriptResult = await tier1Transcript(videoId, sceneDialogue, brollQuery, clipDurationSec);
```

### Detection Method

- **PM2 logs**: Every `Smart timestamp: Gemini selected` log had identical `startSec: 10` across all 24+ clips
- **Cross-clip validation**: Same value for completely different video content and topics
- **Reasoning mismatch**: `reasoning` text varied contextually but numeric output was constant — classic hallucination signature

### Performance Impact

- **Time saved**: ~15–20 seconds per clip candidate eliminated from Gemini API call
- **Cumulative savings**: With `MAX_CANDIDATES=8` clips per scene and 3 scenes per video, removes ~2 minutes of wasted processing per video generation
- **No quality regression**: Tier 1 (Haiku caption analysis) produces diverse, contextually appropriate timestamps

## Prevention

### 1. Constant Response Detection

When using AI for numeric selection, track variance across calls. If N consecutive calls return the same value, flag as hallucination:

```typescript
// After getting startSec from any AI tier:
recentValues.push(startSec);
if (recentValues.length >= 3) {
  const unique = new Set(recentValues.slice(-5));
  if (unique.size === 1) {
    logger.warn({ value: startSec, calls: recentValues.length },
      'Possible hallucination: constant value across multiple calls');
  }
}
```

### 2. API Capability Verification

Before relying on a model's claimed multimodal capability, verify with a known test case at startup. Don't assume proxy APIs (OpenRouter) pass through all native capabilities.

### 3. Feature Flag Discipline

The existing `ENABLE_SMART_TIMESTAMPS` env var made disabling easy — good pattern. Each experimental tier should have its own kill switch.

### 4. Monitoring

Log timestamp source distribution per run in `run-log.json`. Alert if a single value gets >50% of all responses.

### 5. General Rule

**When using AI models via proxy APIs (OpenRouter, Together, etc.), verify multimodal capabilities actually pass through.** Text-only API wrappers may silently drop non-text inputs (video URLs, audio, images) and the model will hallucinate rather than error.

## Related Documentation

- [OpenRouter Model Format Mismatch](./openrouter-model-format-mismatch.md) — Another OpenRouter integration issue (model ID format)
- [B-Roll Clip Selection Quality Framework](./b-roll-clip-selection-quality-framework.md) — Multi-candidate vision scoring system
- [A/V Sync Drift FFmpeg Whisper Timing](./av-sync-drift-ffmpeg-whisper-timing.md) — Timing orchestrator for video pipeline
- [B-Roll Quality Improvements Brainstorm](../../brainstorms/2026-02-27-broll-quality-improvements-brainstorm.md) — Original brainstorm that included smart timestamps
- [B-Roll Quality and Script Improvements Plan](../../plans/2026-03-02-feat-broll-quality-and-script-improvements-plan.md) — Implementation plan
