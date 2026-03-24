# Andre Handoff — PR #118: BytePlus TOS Video Storage

**PR**: https://github.com/andreteow/a47-newsroom-platform-andre/pull/118
**Date**: 2026-03-16
**Status**: Ready for merge

## Safe to Merge

Defaults to Supabase. Nothing changes in production until you set the env vars.

## To Enable TOS on Vercel

### 1. DB Migration — Already Done

The `storage_provider` column already exists on `ai_video_generations` (default `'supabase'`, CHECK constraint for `'supabase'`/`'tos'`). No action needed.

### 2. Add Env Vars in Vercel

```
VIDEO_STORAGE_PROVIDER=tos
TOS_BUCKET=a47-ai-videos
TOS_REGION=ap-southeast-1
TOS_ENDPOINT=tos-ap-southeast-1.bytepluses.com
```

### 3. TOS Credentials — Already Done

Ken has added `TOS_ACCESS_KEY` and `TOS_SECRET_KEY` to Vercel. These are dedicated TOS keys (separate from Andre's `BYTEPLUS_AK`/`BYTEPLUS_SK` used for Seedance).

The bucket `a47-ai-videos` already exists (region `ap-southeast-1`, public-read ACL) on the shared BytePlus organization. No bucket creation or IAM changes needed.

## Critical Gotcha

The endpoint is **`bytepluses.com`** NOT `volces.com`. The `@volcengine/tos-sdk` docs reference `volces.com` because they're written for China/Volcengine users. BytePlus (international) uses a different domain. Full root cause documented in `docs/solutions/integration-issues/byteplus-tos-video-storage-endpoint-mismatch.md`.

## What This PR Includes

- BytePlus TOS integration with feature flag `VIDEO_STORAGE_PROVIDER=tos|supabase`
- Shared `uploadVideoToStorage()` / `deleteVideoFromStorage()` (replaces duplicated inline code)
- `storage_provider` DB column — routes deletes to correct backend (old Supabase videos stay on Supabase)
- Per-user concurrency limit (max 2 active jobs, `MAX_USER_CONCURRENT_JOBS` env var)
- Per-user hourly rate limit (max 50/hr, `MAX_USER_HOURLY_VIDEOS` env var)
- 429 toast handler in `AiVideoStudio.tsx`
- CSP headers for `*.bytepluses.com` + `*.volces.com`
- Merged with latest upstream (timing-safe webhook auth, fallback size guard, downloading status)

## Verified

- [x] TOS upload test — file uploads to `a47-ai-videos` bucket
- [x] Full pipeline — generate → webhook → TOS upload → browser playback
- [x] Video URL: `https://a47-ai-videos.tos-ap-southeast-1.bytepluses.com/{publisherId}/{rowId}.mp4`
- [x] Build passes
- [x] Supabase regression — old videos still accessible
- [x] Bucket `a47-ai-videos` already exists (shared BytePlus org — Ken created it)
- [x] TOS credentials added to Vercel by Ken (`TOS_ACCESS_KEY`/`TOS_SECRET_KEY`)
- [x] DB migration already run (`storage_provider` column exists)
- [ ] Andre: add remaining env vars in Vercel (`VIDEO_STORAGE_PROVIDER`, `TOS_BUCKET`, `TOS_REGION`, `TOS_ENDPOINT`)
- [ ] Andre: merge PR #118
- [ ] Andre: test — generate a video, confirm URL is `https://a47-ai-videos.tos-ap-southeast-1.bytepluses.com/...`
