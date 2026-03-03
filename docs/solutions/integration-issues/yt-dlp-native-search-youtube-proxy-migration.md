---
title: "Replace YouTube Data API v3 with GCP Proxy yt-dlp Native Search"
date: 2026-02-25
category: integration-issues
tags:
  - b-roll-acquisition
  - youtube-search
  - gcp-proxy
  - yt-dlp
  - video-pipeline
  - code-review-fixes
  - dead-code-removal
  - performance
severity: medium
components:
  - worker/pipeline/clip-acquirer.ts
  - worker/deploy/gcp-proxy/server.mjs
  - worker/scene-processor.ts
  - worker/run-logger.ts
  - worker/server.ts
symptoms:
  - YouTube Data API v3 quota exhaustion (100 searches/day, ~11 videos/day)
  - Poor B-roll relevance (API ranking differs from web search)
  - No video title/ID traceability in run logs
  - Double yt-dlp invocation wasting 5-15s per clip
  - 100+ lines of dead code (downloadViaProxy, local yt-dlp fallback)
  - decodeURIComponent crash risk on malformed headers
root_cause: "Incremental refactor from YouTube Data API v3 to GCP proxy left intermediate code paths un-consolidated; multi-agent review identified orphaned code, double yt-dlp invocations, and type/security gaps"
resolution_time: "~3 hours (refactor + 5-agent review + fixes)"
status: resolved
---

## Problem

The B-roll clip acquisition pipeline for AI news videos had accumulated operational limitations and technical debt across three systems:

1. **YouTube API quota exhaustion**: 100 searches/day from Hostinger capped production at ~11 videos/day (9 clips each).
2. **Poor B-roll relevance**: YouTube Data API v3 search ranking diverges from the web interface's ranking, degrading clip quality.
3. **No traceability**: Video titles and IDs were never logged, making it impossible to audit or debug B-roll selection.
4. **Redundant network complexity**: Two-step flow (API search from Hostinger -> GCP proxy download by ID) added latency and an extra point of failure.

After the initial refactor, a 5-agent code review (security-sentinel, kieran-typescript-reviewer, performance-oracle, architecture-strategist, code-simplicity-reviewer) found five additional issues:

- **Double yt-dlp invocation**: `lookupVideoMeta()` searched YouTube, then `runYtDlp()` searched again to download -- 5-15s wasted per clip.
- **Dead code**: `downloadViaProxy()` (65 lines, zero callers) and local yt-dlp fallback (always bot-blocked from Hostinger IP).
- **Type smell**: `DownloadResult & { videoTitle?: string }` intersection type instead of proper discriminated union.
- **Security gap**: `decodeURIComponent` without try-catch could crash on malformed headers.
- **Missing limit**: No `express.json()` body size cap on GCP proxy.

## Root Cause

The architecture evolved incrementally. The GCP proxy was added as a download-only shim after YouTube API search was already wired in on the Hostinger side. This left two systems doing overlapping work:

- Hostinger called YouTube Data API to get video IDs, then called GCP proxy to download by ID.
- The GCP proxy internally ran its own `ytsearch:` query to resolve the URL, duplicating the search.
- Neither system surfaced metadata back to the caller, so logging was impossible.

Dead code accumulated as the fallback chain changed -- `downloadViaProxy()` was superseded but never removed, and the local yt-dlp path was retained despite being permanently bot-blocked from Hostinger.

## Solution

The pipeline was collapsed from two network hops into one by moving YouTube search entirely onto the GCP proxy.

### 1. GCP Proxy -- Single yt-dlp Call (`worker/deploy/gcp-proxy/server.mjs`)

New `/search-download` endpoint uses a single yt-dlp invocation with `--print id --print title --no-simulate` alongside download args. `runYtDlp()` now returns stdout (was discarded), and metadata is parsed from the first two lines:

**Critical**: `--no-simulate` is required when using `--print` alongside download flags. Without it, yt-dlp treats `--print` as a simulate-only action and skips the actual download.

```javascript
// runYtDlp now returns stdout for metadata extraction
resolve(stdout || '');  // was: resolve(undefined)

// Single-hop search + download
const args = [
  searchUrl,
  '--print', 'id',      // prints to stdout before download
  '--print', 'title',   // prints to stdout before download
  '--no-simulate',      // REQUIRED: forces download when --print is used
  '-f', 'bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720][ext=mp4]',
  '--download-sections', `*${startSec}-${endSec}`,
  '-o', outPath,
  // ...other flags
];

const stdout = await runYtDlp(args, outPath, requestId);
const printLines = (stdout || '').trim().split('\n');
const videoId = printLines[0] || '';
const videoTitle = printLines[1] || '';
```

Additional hardening:
- `express.json({ limit: '1kb' })` for body size protection
- Deprecation comment on old `/download` endpoint
- Deleted `lookupVideoMeta()` function (32 lines)

### 2. Hostinger Worker -- Simplified Pipeline (`worker/pipeline/clip-acquirer.ts`)

New `downloadViaProxySearch()` calls `POST /search-download` -- single network hop:

```typescript
// Proper discriminated union (no intersection type)
type DownloadResult =
  | { ok: true; videoUrl: string; videoId: string; videoTitle?: string }
  | { ok: false; error: string };

// decodeURIComponent hardened against malformed headers
let videoTitle = '';
try {
  videoTitle = decodeURIComponent(res.headers.get('X-Video-Title') || '');
} catch {
  videoTitle = res.headers.get('X-Video-Title') || '';
}
```

Deleted entirely:
- `downloadViaProxy()` -- 65 lines, zero callers
- `searchYouTube()` and `YouTubeSearchResponseSchema`
- `YOUTUBE_API_KEY` and quota tracking (`ytApiAvailable`, `ytQuotaExhausted`)
- Local yt-dlp `ytsearch` fallback (always bot-blocked from Hostinger IP)
- Dead `ScoringResult` import
- Redundant `!ytBotBlocked` check after early return
- Client timeout increased from 90s to 120s

`AcquiredClip` extended for logging:

```typescript
export interface AcquiredClip {
  localPath: string;
  source: 'youtube' | 'pexels' | 'ai-generated';
  durationSec: number;
  videoId?: string;    // NEW - from proxy X-Video-Id header
  videoTitle?: string; // NEW - from proxy X-Video-Title header
  query?: string;      // NEW - search query used
}
```

### 3. Scene Processor -- DRY Helper (`worker/scene-processor.ts`)

Three identical 14-line broll log blocks replaced with one helper:

```typescript
function buildBrollLog(
  scene: SceneInstruction,
  clipResult: { clipPaths: string[]; clipLogs: AcquiredClip[] },
): SceneLog['broll'] {
  return {
    queries: scene.brollQueries,
    imagePrompts: scene.brollImagePrompts || [],
    results: [],
    fallbackUsed: clipResult.clipPaths.length === 0,
    totalImages: 0,
    clips: clipResult.clipLogs.map((c) => ({
      source: c.source,
      durationSec: c.durationSec,
      videoId: c.videoId,
      videoTitle: c.videoTitle,
      query: c.query,
    })),
  };
}

// Usage in all three modes (was 14 lines each):
sceneLog.broll = buildBrollLog(scene, clipResult);
```

## Verification

- **Quota eliminated**: YouTube Data API key, quota counter, and `searchYouTube()` removed. GCP proxy uses yt-dlp's `ytsearch1:` directly (no enforced quota).
- **Single yt-dlp invocation**: `lookupVideoMeta()` deleted from proxy; `downloadViaProxy()` deleted from worker. One yt-dlp process per clip.
- **Metadata logged**: `videoId`, `videoTitle`, `query` populated in `AcquiredClip` and written to run-log.json via `buildBrollLog()`.
- **Type safety**: `DownloadResult` is a proper discriminated union; `videoTitle` only accessible on `ok: true` branch.
- **Crash safety**: `decodeURIComponent` wrapped with try-catch and raw fallback.
- **Body size protection**: `express.json({ limit: '1kb' })` on proxy.
- **Latency reduction**: 5-15s per clip eliminated (no redundant YouTube search).
- **Code reduction**: ~100+ lines of dead/redundant code removed across three files.

## Prevention Strategies

### 1. Combine Metadata Extraction with Primary CLI Operation

When wrapping a CLI tool in an API, avoid running it multiple times. Use flags like `--print` or `--dump-json` alongside the main operation to extract all needed data in one invocation.

### 2. Delete Dead Code Immediately on System Replacement

When replacing a system (API v3 -> yt-dlp search), immediately delete the old code path. "Backward compatible" dead code creates maintenance burden and false impressions about active architecture.

### 3. Use Discriminated Unions, Not Intersection Types

`DownloadResult & { videoTitle?: string }` is a code smell. Extend the union's success branch instead -- `videoTitle` only makes sense when `ok: true`.

### 4. Always Try-Catch External Input Decoding

`decodeURIComponent()`, `JSON.parse()`, and `atob()` on external input can throw. Wrap with try-catch and provide a safe fallback.

### 5. Set Body Size Limits on All Express Endpoints

Always configure `express.json({ limit: 'Xkb' })` matched to the endpoint's actual payload size. Prevents abuse and resource exhaustion.

### 6. Multi-Agent Code Review for System Replacements

Single-pass development misses interactions between old and new code paths. Use multi-perspective review (security, performance, architecture, type safety, simplicity) for system-wide changes. The 5-agent review caught issues that the initial implementation missed.

## When This Pattern Applies

- Wrapping CLI tools or external binaries in API endpoints
- Replacing one system (API, service, library) with another
- Building proxy services that delegate to sub-operations
- Handling untrusted external input in HTTP headers or request bodies
- Working on infrastructure refactors or major dependency upgrades

## Related Documentation

- [A/V Sync Drift Fix](./av-sync-drift-ffmpeg-whisper-timing.md) -- Timing orchestrator for multi-scene video sync
- [B-Roll Clip Selection Quality Framework](./b-roll-clip-selection-quality-framework.md) -- Quality criteria for clip acquisition
- [Clip Acquisition YouTube Bot/Pexels Fixes](./clip-acquisition-youtube-bot-pexels-schema-fixes.md) -- Bot blocking and Pexels integration
- [FFmpeg -shortest Flag Unreliable](../runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md) -- Explicit trim instead of -shortest
- [GCP YouTube Download Proxy Plan](../../plans/2026-02-24-feat-gcp-youtube-download-proxy-plan.md) -- Original proxy setup plan
- [YouTube Data API Clip Acquisition Plan](../../plans/2026-02-24-feat-youtube-data-api-clip-acquisition-plan.md) -- Original API integration plan (now superseded)
