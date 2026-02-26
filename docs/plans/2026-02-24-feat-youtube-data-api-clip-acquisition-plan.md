---
title: "feat: YouTube Data API v3 for B-Roll Clip Acquisition"
type: feat
status: completed
date: 2026-02-24
---

# feat: YouTube Data API v3 for B-Roll Clip Acquisition

## Overview

Replace yt-dlp's built-in YouTube search (`ytsearch1:`) with the official YouTube Data API v3 for search, then pass resolved direct URLs to yt-dlp for download. YouTube search via yt-dlp is blocked by bot detection on datacenter VPS IPs, but direct URL downloads work fine with cookies + `--js-runtimes node`.

## Problem Statement

YouTube search via yt-dlp (`ytsearch1:`) returns `LOGIN_REQUIRED` on datacenter VPS IPs due to bot detection. Even with valid browser cookies and `--js-runtimes node`, YouTube's search API rejects the request. However, **direct video URL downloads work perfectly** with cookies.

Current fallback chain: YouTube (always fails on search) → Pexels (catches everything) → T2I+Ken Burns. This means YouTube's superior editorial/news footage library is completely unused.

## Proposed Solution

**Two-step approach per clip:**
1. **YouTube Data API v3** (`search.list`) — find video IDs matching B-roll query (official API, no bot detection)
2. **yt-dlp** — download 5-10s segment from `https://www.youtube.com/watch?v={videoId}` (direct URL, works with cookies)
3. If YouTube fails → **Pexels API** (existing, works)
4. If Pexels fails → **T2I + Ken Burns** (existing, works)

## Technical Approach

### Files to Change

| File | Change | Lines |
|------|--------|-------|
| `worker/pipeline/clip-acquirer.ts` | Add `searchYouTube()`, refactor `downloadYouTube()` to use API search + direct URL, add `--js-runtimes node`, add quota exhaustion flag | ~80 lines added/modified |
| `worker/server.ts` | Add `YOUTUBE_API_KEY` startup validation + log | ~10 lines added |

### New Function: `searchYouTube(query: string)`

```typescript
// worker/pipeline/clip-acquirer.ts

import { z } from 'zod';

const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY || '';
let youtubeApiAvailable = !!YOUTUBE_API_KEY;
let youtubeQuotaExhausted = false;

const YouTubeSearchResponseSchema = z.object({
  items: z.array(z.object({
    id: z.object({
      videoId: z.string(),
    }),
  })).default([]),
});

async function searchYouTube(query: string): Promise<string[]> {
  if (!youtubeApiAvailable || youtubeQuotaExhausted) return [];

  const url = new URL('https://www.googleapis.com/youtube/v3/search');
  url.searchParams.set('part', 'id');
  url.searchParams.set('q', query);
  url.searchParams.set('type', 'video');
  url.searchParams.set('videoEmbeddable', 'true');
  url.searchParams.set('videoDuration', 'short');
  url.searchParams.set('maxResults', '3');
  url.searchParams.set('order', 'relevance');
  url.searchParams.set('safeSearch', 'moderate');
  url.searchParams.set('key', YOUTUBE_API_KEY);

  const res = await fetch(url.toString(), { signal: AbortSignal.timeout(5_000) });

  if (!res.ok) {
    if (res.status === 403) {
      const body = await res.json().catch(() => ({}));
      const reason = body?.error?.errors?.[0]?.reason;
      if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') {
        youtubeQuotaExhausted = true;
        logger.warn('[ClipAcquirer] YouTube API quota exhausted for today');
      }
    }
    return [];
  }

  const parsed = YouTubeSearchResponseSchema.safeParse(await res.json());
  if (!parsed.success) return [];

  return parsed.data.items.map(item => item.id.videoId);
}
```

### Modified `downloadYouTube()` Flow

```
1. searchYouTube(query) → videoIds[]
2. For each videoId (up to 3 attempts):
   a. Build direct URL: https://www.youtube.com/watch?v={videoId}
   b. yt-dlp with --cookies, --js-runtimes node, --download-sections
   c. If success → validate + normalize → return clip
   d. If bot blocked → set ytBotBlocked = true, break to Pexels
   e. If video unavailable/geoblocked → try next videoId
3. If all videoIds exhausted → return { ok: false } → falls through to Pexels
```

### Key Changes to yt-dlp Args

```typescript
// Add --js-runtimes node to yt-dlp args (CRITICAL — already tested on VPS)
const args = [
  directUrl,  // was: `ytsearch1:${query}`
  '-f', 'bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720][ext=mp4]',
  '--download-sections', `*${startSec}-${endSec}`,
  '-o', outPath,
  '--no-playlist',
  '--no-warnings',
  '--js-runtimes', 'node',  // NEW — required for YouTube extraction
];

if (COOKIES_AVAILABLE) {
  args.push('--cookies', COOKIES_PATH);
}
```

### Startup Validation in `server.ts`

```typescript
// Add to existing env var validation block (~line 464)
const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY || '';
if (YOUTUBE_API_KEY) {
  logger.info('YOUTUBE_API_KEY configured: true');
} else {
  logger.warn('YOUTUBE_API_KEY not set — YouTube search disabled, using Pexels as primary');
}
```

## Acceptance Criteria

### Functional Requirements

- [ ] `searchYouTube()` calls YouTube Data API v3 `search.list` with API key auth
- [ ] `downloadYouTube()` uses direct URL (not `ytsearch1:`) for yt-dlp download
- [ ] `--js-runtimes node` flag added to all yt-dlp invocations
- [ ] Zod schema validates YouTube API response at system boundary
- [ ] Fallback chain: YouTube API → Pexels → T2I+Ken Burns (all working)
- [ ] Graceful degradation: missing `YOUTUBE_API_KEY` → skip YouTube, start at Pexels
- [ ] Quota exhaustion (403) sets module-level flag, skips YouTube for remaining clips in run
- [ ] Bot detection on download sets `ytBotBlocked` flag (existing behavior preserved)
- [ ] Multiple video IDs tried before falling through to Pexels (up to 3 attempts)
- [ ] Startup logs YouTube API availability

### Non-Functional Requirements

- [ ] API search timeout: 5s (`AbortSignal.timeout(5_000)`)
- [ ] yt-dlp download timeout: existing 30s timeout preserved
- [ ] No API calls made after quota exhaustion flag set
- [ ] Search queries sanitized (existing `sanitizeQuery()` function)
- [ ] Info-level logging: search query, result count, selected video, success/failure reason

## Implementation Checklist

### Phase 1: Core (all required for deploy)

- [ ] Add `YOUTUBE_API_KEY` env var to VPS `.env`
- [ ] Add `YouTubeSearchResponseSchema` Zod schema in `clip-acquirer.ts`
- [ ] Add `searchYouTube()` function with API key auth + Zod validation
- [ ] Add `youtubeApiAvailable` and `youtubeQuotaExhausted` module-level flags
- [ ] Refactor `downloadYouTube()` to call `searchYouTube()` first, then download from direct URL
- [ ] Add `--js-runtimes`, `'node'` to yt-dlp args array
- [ ] Add multi-result retry (try up to 3 video IDs before Pexels fallback)
- [ ] Handle 403 quota errors → set `youtubeQuotaExhausted = true`
- [ ] Add startup check/log for `YOUTUBE_API_KEY` in `server.ts`
- [ ] SCP files to VPS, build, restart PM2
- [ ] Verify startup logs show `YOUTUBE_API_KEY configured: true`

### Phase 2: Polish (can follow in separate deploy)

- [ ] Add search result caching (in-memory Map, 24h TTL)
- [ ] Parse yt-dlp stderr for specific error types (geoblocked, age-restricted, deleted)
- [ ] Add YouTube success metrics to run logger (clips from YouTube vs Pexels vs T2I)

## Dependencies & Risks

### Dependencies
- **GCP project** with YouTube Data API v3 enabled (user has one ready)
- **API key** created and added to VPS `.env` as `YOUTUBE_API_KEY`
- **yt-dlp** v2026.02.21 already installed on VPS
- **node** v20.20.0 already installed on VPS (for `--js-runtimes node`)
- **cookies.txt** already on VPS at `/opt/a47-video-worker/cookies.txt`

### Risks
| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| YouTube API quota exceeded (100 searches/day) | Medium | Low | Falls back to Pexels; track usage |
| Direct URL download still blocked (some videos) | Low | Low | Try next result; Pexels fallback |
| API key compromised | Low | Low | Restrict key to YouTube Data API only; rotate if needed |
| YouTube cookies expire | Medium | Medium | Download fallback to Pexels; refresh cookies periodically |
| API response schema changes | Low | Medium | Zod validation catches; falls back to Pexels |

### Quota Math
- Free tier: 10,000 units/day
- `search.list` = 100 units per call
- → 100 searches/day
- 3-scene video × 3 clips/scene = ~9 searches → **~11 videos/day** within free quota
- If insufficient: request quota increase (free for reasonable usage)

## References

### Internal
- **Brainstorm**: `docs/brainstorms/2026-02-24-youtube-data-api-clip-acquisition-brainstorm.md`
- **Current clip acquirer**: `worker/pipeline/clip-acquirer.ts` (Pexels pattern to follow)
- **Server startup validation**: `worker/server.ts:464-498`
- **Existing Zod pattern**: `PexelsResponseSchema` in `clip-acquirer.ts`
- **A/V sync solution**: `docs/solutions/integration-issues/av-sync-drift-ffmpeg-whisper-timing.md`

### External
- [YouTube Data API v3 Reference](https://developers.google.com/youtube/v3/docs/search/list)
- [YouTube API Quota Calculator](https://developers.google.com/youtube/v3/determine_quota_cost)
