---
title: TOS AI Video Storage — Scoped Test + Pipeline Integration
topic: byteplus-tos-storage
date: 2026-03-14
status: active
approach: feature-flag-with-shared-upload
---

# TOS AI Video Storage — Scoped Test + Pipeline Integration

## What We're Building

Two-phase validation of BytePlus TOS for AI video output storage:

1. **Standalone test**: Upload a sample video to TOS, verify the URL plays in a browser (confirms SDK, credentials, bucket, CORS, CSP all work).
2. **Pipeline integration**: Wire TOS into the real video pipeline behind a `VIDEO_STORAGE_PROVIDER` feature flag. New videos go to TOS when enabled, Supabase when disabled. Old videos stay on Supabase untouched.

**Scope — TOS ONLY for:**
- Final generated video files (MP4s downloaded from BytePlus after generation)

**Stays on Supabase (unchanged):**
- Frame uploads (`ai_videos/{uid}/uploads/`)
- All other storage buckets (brand_kits, image_automation, figma_templates, etc.)
- All database tables, auth, RLS — everything else

## Why This Approach

- **Feature flag** (`VIDEO_STORAGE_PROVIDER=tos|supabase`): Can flip back to Supabase in <2 min if TOS has issues at hackathon. No code change, just env var + redeploy.
- **Shared upload function**: DRYs up the duplicated download+upload logic currently in both polling handler (`[id]/route.ts`) and webhook handler (`byteplus-video/route.ts`). Both handlers currently have ~70 lines of identical fetch→validate→upload→update code.
- **`storage_provider` column**: Records where each video lives. Delete handler knows which SDK to call. No URL-sniffing hacks.
- **Old videos untouched**: `video_url` column already stores full URLs. Old Supabase URLs keep working. No migration of existing data.

## Current Storage Architecture

### How Videos Flow Today

```
1. POST /api/ai-videos → insert DB row (status: pending) → submit to BytePlus
2. BytePlus generates video → CDN URL (*.volces.com)
3. Webhook OR Polling claims row (CAS: processing → downloading)
4. Handler: fetch(byteplusCdnUrl) → arrayBuffer() → supabase.storage.upload()
5. DB update: video_url = Supabase public URL, storage_path = relative path
6. UI: <video src={video.video_url} /> plays from Supabase
```

### Supabase Bucket: `ai_videos`

| Path Pattern | Purpose | Changes with TOS? |
|---|---|---|
| `{uid}/{video_id}.mp4` | Completed video files | YES — new videos go to TOS |
| `{uid}/uploads/{timestamp}.{ext}` | Frame uploads (first/last frame for I2V) | NO — stays on Supabase |

### Database: `ai_video_generations`

| Column | Role in Storage | TOS Impact |
|---|---|---|
| `storage_path` | Relative path within bucket (e.g., `{uid}/{id}.mp4`) | Same path structure, different bucket |
| `video_url` | Full public URL for playback | Changes from `*.supabase.co` to `*.volces.com` |
| `status` | `pending→processing→downloading→completed` | No change |
| `credit_cost` | Per-video cost for refunds | No change |
| `credits_refunded` | Idempotency guard for refund RPC | No change |

### RLS & Policies

- Storage bucket `ai_videos` has RLS: users can only upload/delete in `{uid}/*`
- TOS has no RLS — access control is bucket-level (public read, credential-gated write)
- DB table `ai_video_generations` has 4 RLS policies (SELECT/INSERT/UPDATE/DELETE) scoped to `publisher_id = auth.uid()`

### Duplicated Download+Upload Code

Both handlers have identical logic (~70 lines each):
- `src/app/api/ai-videos/[id]/route.ts` (lines 102-172) — polling path
- `src/app/api/webhook/byteplus-video/route.ts` (lines 117-191) — webhook path
- Webhook file comment (line 9): "download+reupload logic mirrors [id]/route.ts. Keep in sync."

This duplication is the primary refactoring opportunity.

### Delete Handler

`DELETE /api/ai-videos/[id]` (lines 202-264):
1. Soft-cancel if in-progress (pending/processing) → refund credits
2. Delete from Supabase storage: `serviceClient.storage.from('ai_videos').remove([row.storage_path])`
3. Delete frame uploads from Supabase (parsed from options.firstFrameUrl/lastFrameUrl)
4. Delete DB row with double ownership check

With TOS, step 2 needs to route to TOS SDK instead of Supabase SDK based on `storage_provider` column.

## Key Decisions

1. **Feature flag via env var** — `VIDEO_STORAGE_PROVIDER=tos|supabase` (default `supabase`). Flip in Vercel dashboard, redeploy, takes effect on next cold start.

2. **New DB column `storage_provider`** — `TEXT NOT NULL DEFAULT 'supabase' CHECK (storage_provider IN ('supabase', 'tos'))`. Records where each video lives. Enables correct delete routing without URL-sniffing.

3. **Shared upload function** — `src/lib/storage/upload-video.ts` with `uploadVideoToStorage()` and `deleteVideoFromStorage()`. Routes to Supabase or TOS based on current env var (upload) or row's `storage_provider` column (delete).

4. **TOS path structure mirrors Supabase** — `{publisher_id}/{video_id}.mp4` in TOS bucket `a47-ai-videos`. Same structure, different bucket/domain.

5. **TOS URL pattern** — `https://a47-ai-videos.tos-ap-southeast-1.volces.com/{publisher_id}/{video_id}.mp4`

6. **CSP update required** — Add `https://*.volces.com` to `media-src` and `connect-src` in `next.config.js`. Without this, TOS-hosted videos are silently blocked by the browser.

7. **Frame uploads stay on Supabase** — Frames are <4MB, uploaded once, fetched once by Seedance. Not worth the complexity of dual-routing for frames. The `isValidFrameUrl()` check in POST handler still validates against Supabase URL prefix.

8. **Old videos not migrated** — `video_url` column already stores full URLs. Old Supabase URLs keep working. `storage_provider` defaults to `supabase` so existing rows are handled correctly.

9. **Delete from TOS immediately** — Match current Supabase behavior. When user deletes a video, `deleteVideoFromStorage()` checks `storage_provider` column and calls the appropriate SDK. No orphaned files.

10. **Same BytePlus credentials** — `BYTEPLUS_AK` and `BYTEPLUS_SK` already in `.env.local` have TOS permissions. No new credential setup needed.

11. **TOS SDK gotchas** (from previous research):
    - Constructor param is `accessKeySecret` (not `secretAccessKey`)
    - Must provide `endpoint` explicitly (`tos-ap-southeast-1.volces.com`)
    - Body accepts `Buffer | NodeJS.ReadableStream`, NOT Web `ReadableStream` — use `Readable.fromWeb()`
    - SDK uses Node.js `os`/`fs`/`http` — must be in `serverExternalPackages` in next.config.js

## Credential Strategy (Resolved)

**Problem**: Local `BYTEPLUS_AK`/`BYTEPLUS_SK` (Ken's) differ from Vercel (Andre's). TOS bucket must match the key.

**Plan**: Test first on Ken's account, then swap for production:
1. Build + test TOS integration locally using Ken's bucket (`a47-ai-videos`) + Ken's keys
2. Verify: upload, playback in browser, delete all work
3. Once proven: Andre creates identical bucket under his account (same region `ap-southeast-1`, same CORS)
4. Swap env vars on Vercel to point to Andre's bucket — zero code changes
5. Use separate env vars for TOS credentials (`TOS_ACCESS_KEY`/`TOS_SECRET_KEY`) so video generation keys (`BYTEPLUS_AK`/`BYTEPLUS_SK`) stay independent

## Resolved Questions

1. **Is TOS bucket created?** → Yes, `a47-ai-videos` in `ap-southeast-1` with CORS configured.
2. **Same credentials or separate?** → Same `BYTEPLUS_AK`/`BYTEPLUS_SK` have TOS permissions.
3. **Migrate old videos?** → No. Old videos stay on Supabase, `video_url` already has full URLs.
4. **Delete behavior for TOS videos?** → Delete from TOS immediately on user delete (match Supabase behavior).
5. **Scope of TOS usage?** → AI video output only. Frame uploads, all other buckets, and all DB tables stay on Supabase.

## References

- **Existing TOS migration plan**: `docs/plans/2026-03-13-feat-byteplus-tos-video-storage-migration-plan.md`
- **TOS brainstorm**: `docs/brainstorms/2026-03-13-byteplus-tos-migration-brainstorm.md`
- **Hackathon doc**: `docs/hackathon.md`
- **Storage policies migration**: `supabase/migrations/20260310_ai_videos_storage_policies.sql`
- **Credit system migration**: `supabase/migrations/20260312_ai_video_credits.sql`
- **Polling handler**: `src/app/api/ai-videos/[id]/route.ts`
- **Webhook handler**: `src/app/api/webhook/byteplus-video/route.ts`
- **CSP headers**: `next.config.js` (line 37 — `media-src` needs `*.volces.com`)
