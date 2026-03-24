# AI Video Transfer Optimization — Brainstorm

**Date**: 2026-03-24
**Status**: Approved
**Goal**: Reduce perceived wait time for AI video generation by eliminating the download-reupload bottleneck

## Problem

After BytePlus finishes generating a video, the user waits an additional unknown duration while:
1. Vercel serverless function downloads the video from BytePlus CDN (up to 100MB)
2. Buffers it entirely in memory
3. Re-uploads it to Supabase storage

This happens synchronously in `downloadAndUploadVideo()` within a 120s Vercel timeout. The user sees nothing until both transfers complete. Per-step timing is not currently logged, so the exact breakdown is unknown.

## What We're Building

**Serve the BytePlus CDN URL to the user immediately** when generation completes, then reupload to Supabase in the background.

### Flow Change

**Before:**
```
BytePlus done → webhook → download video → upload to Supabase → update DB → user sees video
                          ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
                          User waits for this (unknown duration)
```

**After:**
```
BytePlus done → webhook → save BytePlus URL to DB → user sees video immediately
                          (background) → download → upload to Supabase → swap URL in DB
```

## Why This Approach

- **Biggest UX win**: User sees video the moment BytePlus finishes — zero transfer delay
- **Existing infra**: Cron job (`/api/cron/ai-video-queue`) can trigger background reuploads
- **Low complexity**: Add a `temp_video_url` column, update webhook/poll to set it immediately
- **Hackathon-friendly**: Quick to implement, easy to demo, simple rollback

### Alternatives Considered

1. **Stream-through (pipe download to upload)**: Halves transfer time but doesn't eliminate it. Good fallback if BytePlus URLs expire too quickly.
2. **Instrumentation first**: Data-driven but doesn't improve UX for hackathon timeline.

## Key Decisions

1. **Two-phase URL**: DB gets `temp_video_url` (BytePlus CDN, ephemeral) + `video_url` (Supabase, permanent). Client prefers `video_url`, falls back to `temp_video_url`.
2. **Background reupload**: A dedicated cron endpoint (separate from queue drain) picks up rows where `temp_video_url IS NOT NULL AND video_url IS NULL` and reuploads them. Runs every 60s.
3. **URL expiry risk**: BytePlus CDN URLs (volces.com) are expected to last hours/days. If they expire sooner, fallback to stream-through approach.

## Risks & Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| BytePlus URL expires before reupload | User can't replay later | Reupload within minutes via cron (runs every 60s). Retry with backoff, max 3 attempts. |
| Background reupload fails | Video stuck on ephemeral URL | Cron retries up to 3 times with backoff. Log failures for manual review. |
| User shares BytePlus URL | Link breaks when expired | Only expose Supabase URL in share/download UI. BytePlus URL for inline preview only. |
| BytePlus CDN blocked in user's region | Temp URL won't load | Show "processing" fallback until Supabase URL ready. |
| URL swap mid-playback | Player glitch | Don't swap while playing. Only update on next poll/page load. |

## Resolved Questions

1. **Client video caching**: Don't swap URL while video is playing. Client uses `video_url || temp_video_url` and only updates on next poll cycle.
2. **Batch jobs**: Each video serves immediately as it completes — no waiting for batch.

## Open Questions

1. **BytePlus CDN URL TTL**: How long do generated video URLs remain valid? Need to verify — if <1 hour, the background reupload window is tight. (Can test empirically during implementation.)
2. **CORS on BytePlus CDN**: Will the browser's `<video>` element load a BytePlus CDN URL cross-origin? If CORS headers are restrictive, the temp URL won't play. **Verify early — this is a potential blocker.** Fallback: proxy through a Vercel route that streams the video.

## Success Criteria

- User sees playable video within seconds of BytePlus generation completing (vs current unknown delay)
- Background reupload succeeds for 99%+ of videos
- No increase in failed/lost videos
- Vercel function duration for webhook drops significantly (no longer blocked on transfer)
