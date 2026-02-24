# Brainstorm: Fix Clip Acquisition (YouTube Bot + Pexels Schema)

**Date**: 2026-02-24
**Status**: Ready for planning
**Related**: `worker/pipeline/clip-acquirer.ts`

## What We're Building

Fixes for two issues discovered during the first test run of the YouTube/Pexels B-roll feature:

1. **YouTube bot detection** — yt-dlp blocked on VPS ("Sign in to confirm you're not a bot")
2. **Pexels Zod schema** — `quality` field returned as `null` from Pexels API, rejected by strict schema
3. **Slow fallback** — YouTube wastes 2-5s per clip before failing, multiplied across 6-10 clips per video

## Why This Approach

### YouTube: Cookie File on VPS
- VPS is headless (no browser), so `--cookies-from-browser` won't work
- Cookie file is the standard yt-dlp approach for headless servers
- One-time extraction from Chrome, uploaded to VPS, valid ~1 year
- No ongoing cost (vs proxy services at $30-300/mo)
- Residential proxy rejected: overkill for current volume (~5-10 videos/day)

### Pexels: Make Zod Schema Permissive
- Pexels API returns `null` for `quality` on many video files
- The `quality` field is only used for filtering (prefer SD), never stored or displayed
- Fix: `z.string().nullable()` — already applied locally, needs deploy

### Fast-Fail: Run-Level YouTube Skip
- If YouTube returns a bot error on the first clip, skip YouTube for ALL remaining clips in that run
- Saves 10-30s per video (avoids 5-10 redundant failed yt-dlp calls)
- Simple: module-level flag, reset per job

## Key Decisions

### 1. Cookie extraction method
- **Chrome extension**: "Get cookies.txt LOCALLY" or "EditThisCookie" export in Netscape format
- User extracts from their Chrome (logged into YouTube), saves as `cookies.txt`
- Upload to VPS at `/opt/a47-video-worker/cookies.txt`
- yt-dlp reads via `--cookies /opt/a47-video-worker/cookies.txt`

### 2. Fast-fail implementation
- Module-level `let ytBotBlocked = false` flag in `clip-acquirer.ts`
- Set to `true` when stderr contains "Sign in to confirm" or "bot"
- `downloadYouTube()` returns early if flag is set
- Flag resets at start of each `acquireSceneClips()` call (per-run, not per-process)

### 3. Pexels quality filter with null
- Schema: `quality: z.string().nullable()`
- Filter logic already handles null gracefully (falls through to "any MP4" predicate)
- No code change needed beyond the schema fix

### 4. Better error visibility
- Remove `--quiet` and `--no-warnings` from yt-dlp args
- Log stderr on failure so bot detection is visible in PM2 logs
- Helps troubleshoot cookie expiration in the future

## Resolved Questions

1. **Which browser for cookies?** Chrome
2. **Keep YouTube or drop it?** Keep it with cookie auth
3. **Add Pixabay as backup?** Not now — Pexels + YouTube with cookies should be sufficient
4. **Fast-fail scope?** Per-run (reset each `acquireSceneClips` call), not per-process

## Changes Summary

| File | Change |
|------|--------|
| `worker/pipeline/clip-acquirer.ts` | Cookie flag, fast-fail flag, nullable quality, remove --quiet |
| VPS `/opt/a47-video-worker/cookies.txt` | New file (user-provided) |

## Open Questions

None — all questions resolved during brainstorm.
