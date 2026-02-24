---
title: "YouTube Data API v3 for B-Roll Clip Acquisition"
type: feat
status: brainstorm
date: 2026-02-24
topic: video-pipeline
---

# YouTube Data API v3 for B-Roll Clip Acquisition

## Problem

YouTube search via yt-dlp (`ytsearch1:`) is blocked by bot detection on datacenter VPS IPs. Even with valid browser cookies and `--js-runtimes node`, YouTube's search API returns `LOGIN_REQUIRED`. However, **direct video URL downloads work perfectly** with cookies.

Current fallback chain: YouTube (always fails) -> Pexels (catches everything) -> T2I+Ken Burns.

## What We're Building

Replace yt-dlp's built-in YouTube search with the official YouTube Data API v3 for search, then pass the resolved direct URLs to yt-dlp for download.

**New flow per clip:**
1. **YouTube Data API v3** — `search.list` to find video IDs matching the B-roll query
2. **yt-dlp** — download the 5-10s segment from `https://www.youtube.com/watch?v={videoId}` (direct URL, not search)
3. If YouTube fails → **Pexels API** (existing, works)
4. If Pexels fails → **T2I + Ken Burns** (existing, works)

## Why This Approach

- **Official API**: Google's own search API — no bot detection, no cookies needed for search
- **Direct URLs work**: We proved yt-dlp downloads fine with cookies + `--js-runtimes node` on direct URLs
- **YouTube's library**: News footage, press conferences, aerial shots — Pexels can't match this for editorial B-roll
- **Minimal code change**: Only `downloadYouTube()` in `clip-acquirer.ts` needs refactoring, rest of pipeline unchanged

## Key Decisions

### 1. YouTube Data API Quota
- **Free tier**: 10,000 units/day. Each `search.list` call = 100 units → **100 searches/day**.
- A 3-scene video needs ~6-9 clips → ~6-9 searches → **~11-16 videos/day** within free quota.
- **Decision**: Start with free tier. Track usage. If needed, request quota increase (free for reasonable usage).

### 2. Fallback Chain Priority
- **YouTube first** → Pexels → T2I+Ken Burns
- YouTube has more relevant editorial/news footage
- Worth the extra 2-3s per search for better quality B-roll

### 3. Search Parameters
- `type: video` — only return videos
- `videoDuration: short` — prefer short clips (under 4 min)
- `order: relevance` — best match first
- `maxResults: 1` — take first result (same as current `ytsearch1:`)
- `safeSearch: moderate` — filter explicit content

### 4. Cookies + JS Runtime Still Needed
- YouTube Data API only handles search → returns video IDs
- yt-dlp still needs cookies + `--js-runtimes node` for the actual download
- Keep `COOKIES_AVAILABLE` logic, add `--js-runtimes node` to args

### 5. API Key Storage
- New env var: `YOUTUBE_API_KEY` on VPS `.env`
- Graceful degradation: if not set, skip YouTube entirely (same pattern as `PEXELS_API_KEY`)
- Server startup logs whether YouTube API is configured

### 6. Bot Detection Handling
- **Search** (YouTube Data API): No bot detection — it's an official API with API key auth
- **Download** (yt-dlp direct URL): May still hit bot detection on some videos
- Keep the `ytBotBlocked` flag for download failures, but it should be much rarer with direct URLs

## Implementation Sketch

### New function: `searchYouTube(query: string): Promise<string | null>`

```typescript
const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY || '';

async function searchYouTube(query: string): Promise<string | null> {
  if (!YOUTUBE_API_KEY) return null;

  const url = new URL('https://www.googleapis.com/youtube/v3/search');
  url.searchParams.set('part', 'id');
  url.searchParams.set('q', query);
  url.searchParams.set('type', 'video');
  url.searchParams.set('videoDuration', 'short');
  url.searchParams.set('maxResults', '1');
  url.searchParams.set('order', 'relevance');
  url.searchParams.set('safeSearch', 'moderate');
  url.searchParams.set('key', YOUTUBE_API_KEY);

  const res = await fetch(url.toString(), { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) return null;

  const data = await res.json();
  return data.items?.[0]?.id?.videoId ?? null;
}
```

### Modified `downloadYouTube()` flow

```
1. searchYouTube(query) → videoId
2. If no videoId → return { ok: false }
3. yt-dlp "https://youtube.com/watch?v={videoId}" --cookies ... --js-runtimes node --download-sections "*0:05-0:10" ...
4. Validate + normalize
```

## Files to Change

| File | Change |
|------|--------|
| `worker/pipeline/clip-acquirer.ts` | Add `searchYouTube()`, modify `downloadYouTube()` to use API search + direct URL download, add `--js-runtimes node` |
| `worker/server.ts` | Add `YOUTUBE_API_KEY` startup check/log |

## Open Questions

_None — all questions resolved during brainstorm._

## Resolved Questions

- **GCP Project**: User has one ready, just needs to enable YouTube Data API v3 and create an API key
- **Priority**: YouTube first in fallback chain (better editorial content)
- **Quota**: Free tier (100 searches/day) sufficient for current volume (~11-16 videos/day)
