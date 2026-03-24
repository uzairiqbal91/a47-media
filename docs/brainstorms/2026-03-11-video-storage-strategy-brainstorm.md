# Brainstorm: Video Storage Strategy — Where to Store User-Generated Videos

**Date:** 2026-03-11
**Status:** Draft
**Author:** Ken (with Claude)

---

## Current State

The pipeline today:

```
BytePlus generates video
    ↓
Vercel serverless function fetches the URL
    ↓
Entire video buffered into RAM (arrayBuffer())
    ↓
Uploaded to Supabase Storage (ai_videos bucket)
    ↓
Public URL stored in DB → served to user
```

**Current storage path:** `{publisher_id}/{video_id}.mp4`
**Bucket:** `ai_videos` (public bucket, Supabase Pro)
**File sizes:** 8–22 MB per 5s @ 720p clip
**TTL/Expiry:** None — videos stored forever
**Alibaba Cloud OSS:** Not used at all currently

---

## The Cost Problem at Scale

Supabase Pro storage pricing:
- **Included:** 100 GB storage, 250 GB bandwidth/month
- **Overage:** $0.021/GB storage, $0.09/GB bandwidth

### Math at Different Scales

Assumptions: average video = 15 MB, 50% of videos are watched 3× after generation (downloads/streams)

| Scale | Videos/event | Storage needed | Bandwidth (egress) | Supabase cost |
|---|---|---|---|---|
| 1,000 users × 5 vids | 5,000 videos | 75 GB | ~225 GB | Within Pro limits |
| 10,000 users × 5 vids | 50,000 videos | 750 GB | ~2.25 TB | **~$200/mo storage + $180/mo bandwidth = $380 overage** |
| 100,000 users × 5 vids | 500,000 videos | 7.5 TB | ~22.5 TB | **$1,500/mo storage + $1,800/mo bandwidth = $3,300 overage** |

**But here's the real issue:** Supabase stores everything forever with no TTL. A hackathon with 5,000 videos stays in your bucket permanently. The cost is cumulative, not per-event.

---

## Option Analysis

### Option 1: Keep Supabase (Current) — Simple, Fine for Now

**How it works:** No change. Videos stay in Supabase `ai_videos` bucket.

**Pros:**
- Zero additional code or infrastructure
- Already working
- RLS policies protect user data correctly
- Public CDN via Supabase Storage CDN (enable in dashboard — not yet on)

**Cons:**
- No TTL — storage grows forever
- Bandwidth overage gets expensive at scale ($0.09/GB — among the priciest)
- 100 GB cap on Pro — exceeded in one large event at 10,000 users
- RAM buffering (full `arrayBuffer()`) on Vercel — risky for large files, ties up serverless memory

**Verdict:** Fine for hackathon at 1,000 users. Becomes costly past 10,000 users without a TTL policy.

**If you keep Supabase, add these:**
1. Enable CDN on the `ai_videos` bucket (cuts bandwidth cost, speeds delivery)
2. Add a TTL: auto-delete videos older than 7 or 30 days via a Supabase Edge Function cron job

---

### Option 2: Alibaba Cloud OSS — Cheapest at Scale, Already in Your Stack

**How it works:** Upload to Alibaba OSS instead of Supabase. Store the OSS public URL in the DB instead of a Supabase URL.

**Alibaba OSS pricing (Southeast Asia region):**
- Storage: **~$0.015/GB/month** (vs Supabase $0.021/GB overage)
- Egress (outbound): **~$0.08/GB** (similar to Supabase)
- CDN via Alibaba CDN: **~$0.008–0.04/GB** — dramatically cheaper than origin egress

**Math at scale:**

| Scale | Storage cost | Egress via CDN | Total/month |
|---|---|---|---|
| 1,000 users × 5 vids (75 GB) | $1.13 | $1.80 | **$2.93** |
| 10,000 users × 5 vids (750 GB) | $11.25 | $18 | **$29.25** |
| 100,000 users × 5 vids (7.5 TB) | $112.50 | $180 | **$292.50** |

vs Supabase at 100,000 scale: **$3,300/month**

**Pros:**
- Dramatically cheaper at scale (10× cheaper bandwidth via Alibaba CDN)
- Native integration with Alibaba cloud ecosystem you already use (DashScope)
- Lifecycle rules built-in — auto-delete after N days (configurable per folder)
- No storage cap — true object storage
- Private + signed URLs supported if you don't want public bucket
- Global CDN via Alibaba CDN with low latency in Southeast Asia specifically

**Cons:**
- Requires code changes: replace Supabase upload with `ali-oss` SDK
- Need to set up OSS bucket, IAM credentials, CORS rules
- Supabase RLS no longer protects files — you handle auth at the API layer (already done implicitly: only completed videos are returned to the owner)
- Public URLs are OSS CDN URLs, not Supabase URLs — need to update DB schema expectation (`video_url` column stays the same, just points to OSS)

**Verdict: Best long-term choice.** You're already on Alibaba (DashScope). OSS is a natural fit and 10× cheaper at scale with CDN. About 0.5 days of code changes.

---

### Option 3: Hybrid — Supabase Now, OSS Later (Recommended Pragmatic Path)

**Phase 1 (hackathon):** Keep Supabase, enable CDN, add a 30-day TTL cron job. Cost: $0 extra. Zero code changes to the video pipeline.

**Phase 2 (post-hackathon, if growing):** Migrate new video uploads to Alibaba OSS. Keep Supabase URLs for old videos (they still work). Only new videos go to OSS.

**The migration is 1 file change:** The upload logic is isolated to ~10 lines in `src/app/api/ai-videos/[id]/route.ts`. You swap the Supabase upload for an OSS upload and update `video_url` to point to the OSS CDN URL instead. The rest of the codebase just reads `video_url` from the DB — it doesn't care where the URL points.

---

### Option 4: Don't Store at All — Direct BytePlus URLs

**How it works:** Skip the download → re-upload entirely. Store the BytePlus CDN URL directly in the DB. User's browser fetches the video from BytePlus's CDN, not from you.

**Pros:**
- Zero storage cost
- Zero bandwidth cost on your side
- No RAM buffering on Vercel (removes the 120s timeout risk)
- Simplest possible implementation

**Cons:**
- **BytePlus URLs expire** — they're typically signed CDN URLs valid for 24–72 hours. After that, the video is gone. Users can't go back to their video history.
- You don't own the data — if BytePlus changes their URL structure, all your `video_url` entries in the DB are dead links
- No control over delivery performance — BytePlus's CDN quality vs your own
- Can't apply access control (private videos, watermarking, etc.)

**Verdict:** Only viable if videos are strictly ephemeral (generate, share, discard). Not good for a product where users want a library of their generated content. Use only if storage cost is a blocker with no budget to fix it.

---

## The Memory Buffering Problem

Regardless of which storage provider you choose, the current code has an issue worth fixing:

```typescript
// Current — loads entire file into Vercel serverless RAM
const videoBuffer = await videoResponse.arrayBuffer()
```

**Problem at scale:** A 22 MB video × 50 concurrent completions = 1.1 GB RAM held by Vercel functions simultaneously. Vercel Pro functions have 1 GB RAM default — you'd hit OOM errors under load.

**Fix:** Use a streaming upload instead of buffering. Both Supabase and Alibaba OSS support streaming uploads.

```typescript
// Better — stream directly from BytePlus to storage, no RAM buffer
const videoStream = videoResponse.body  // ReadableStream
await storageClient.upload(storagePath, videoStream, { contentType: 'video/mp4' })
```

This is a ~5-line code change but significantly safer under load.

---

## TTL Strategy: How Long to Keep Videos?

No TTL is a silent cost killer. Recommended:

| User Tier | Retention | Rationale |
|---|---|---|
| Free / hackathon users | 7 days | Enough to share, doesn't accumulate forever |
| Registered users | 30 days | Library feel, bounded cost |
| Pro/paid users | Unlimited | Justified cost for paying customers |

**Implementation:** Supabase Edge Function cron (or Alibaba OSS lifecycle rule) that deletes `storage_path` files where `created_at < now() - interval`.

For OSS: this is a built-in lifecycle rule — no code needed, configure in the OSS console.
For Supabase: write a small Edge Function that runs nightly.

---

## What Actually Migrates vs. What Stays

This is the most important thing to understand clearly before touching anything.

### The Two Independent Systems in Supabase

```
Supabase
├── PostgreSQL DB
│   └── ai_video_generations table  ← STAYS IN SUPABASE (metadata only)
│       - publisher_id              (who owns it — drives all privacy)
│       - storage_path              "abc-uid/def-videoid.mp4"
│       - video_url                 just a URL string — can point anywhere
│       - status, prompt, model, timestamps...
│
└── Supabase Storage
    └── ai_videos bucket            ← THIS MOVES TO TOS (the actual .mp4 files)
        └── {publisher_id}/{video_id}.mp4
```

**The DB and the storage bucket are completely independent.** The DB just stores a URL string. Change where that URL points and the DB schema doesn't change at all.

### What Migrates to BytePlus TOS

| Layer | Migrate? | Why |
|---|---|---|
| `ai_video_generations` DB table | **No — stays in Supabase** | Just metadata. RLS keeps it auth-scoped. No reason to move. |
| `ai_videos` storage bucket (MP4 files) | **Yes — moves to TOS** | The actual binary video files. Only thing that changes. |
| RLS policies on the DB table | **No — stays** | `publisher_id = auth.uid()` works identically in Supabase DB. |
| Supabase storage RLS policies | **Replaced** | Irrelevant once files live in TOS. Auth enforced at API layer instead. |

**Only the storage bucket moves. Everything else stays exactly as-is.**

---

## How User Privacy Works After Migration

Currently privacy is enforced at two levels:

**Current (Supabase):**
1. DB RLS — `publisher_id = auth.uid()` — user can only query their own rows
2. Storage RLS — `storage.foldername(name)[1] = auth.uid()` — user can only upload/delete within `{their_uid}/` folder
3. Bucket is **public** — anyone with the URL can watch the video (by design, for sharing)

**After migration to TOS — identical behaviour, different enforcement layer:**

1. **DB RLS stays identical** — `publisher_id = auth.uid()` still fully enforced in Supabase. A user can never get another user's `video_url` from the DB. Nothing changes here.

2. **File access: TOS public bucket** (matches current behaviour)
   - Files publicly readable by URL, just like now
   - Privacy enforced by the DB: users can only retrieve URLs for their own videos via the API
   - Simplest to implement — no signed URLs needed

3. **Upload/delete: enforced by API code** (already was)
   - The API already does `.eq('publisher_id', user.id)` before any storage operation
   - After migration, same check runs before calling `tosClient.putObject()`
   - Note: `serviceClient` (service role) already bypasses Supabase storage RLS — ownership is manually enforced in the API code, not in storage policies. This doesn't change.

**User isolation is fully maintained after migration. The DB RLS is the source of truth for ownership — not the storage layer.**

---

## Exactly 3 Lines of Code Change

All changes are in one file: `src/app/api/ai-videos/[id]/route.ts`

**Line 114–119 — the upload (swap Supabase for TOS):**
```typescript
// BEFORE
await serviceClient.storage.from('ai_videos').upload(storagePath, videoBuffer, { contentType: 'video/mp4' })

// AFTER (streaming — fixes RAM buffering too)
await tosClient.putObject({ bucket: TOS_BUCKET, key: storagePath, body: videoResponse.body, contentType: 'video/mp4' })
```

**Line 129 — the URL (point to TOS instead of Supabase):**
```typescript
// BEFORE
const videoUrl = `${SUPABASE_URL}/storage/v1/object/public/ai_videos/${storagePath}`

// AFTER
const videoUrl = `https://${TOS_BUCKET}.tos-ap-southeast-1.volces.com/${storagePath}`
```

**Line 199 — the delete (swap Supabase for TOS):**
```typescript
// BEFORE
await serviceClient.storage.from('ai_videos').remove([row.storage_path])

// AFTER
await tosClient.deleteObject({ bucket: TOS_BUCKET, key: row.storage_path })
```

**`storage_path` column stays exactly the same** — still `{publisher_id}/{video_id}.mp4`. Old Supabase video URLs for existing videos keep working (public bucket URLs don't expire). Only new videos after migration go to TOS.

---

## Recommendation

### Decision (Updated 2026-03-11)

With 2 weeks before hackathon (March 28), **migrate to BytePlus TOS now**:
- 14 days is enough time to build, test, and have 3 days buffer before the event
- Load tests run against TOS = load tests reflect what actually runs on hackathon day
- Fixes the RAM buffering bug in the same PR
- Same BytePlus credentials (`BYTEPLUS_AK` + `BYTEPLUS_SK`) — no new accounts needed
- Old Supabase video URLs keep working — no user-facing disruption

### Never Do
- Store BytePlus Seedance output URLs directly — they expire after **exactly 24 hours** (`X-Tos-Expires=86400`). Always download and re-upload.
- Let storage grow without TTL — cost compounds silently every month

---

## Cost Comparison Summary

| Option | Hackathon (5k videos) | 10k users (50k videos) | 100k users (500k vids) |
|---|---|---|---|
| Supabase (no CDN) | Free (within Pro) | ~$380/mo overage | ~$3,300/mo |
| Supabase + CDN | Free | ~$200/mo | ~$1,800/mo |
| BytePlus TOS + CDN | ~$3–5 | ~$25–30 | ~$250–300 |
| BytePlus direct URL (no re-upload) | $0 | $0 | $0 — **but all videos dead after 24h** |

---

## BytePlus TOS Setup Guide

### Step 1: Create a TOS Bucket (BytePlus Console)

1. Log in to [console.byteplus.com](https://console.byteplus.com)
2. Navigate to **Products → Torch Object Storage (TOS)**
3. Click **Create Bucket**
4. Fill in:
   - **Bucket name**: `a47-ai-videos` (or your preferred name)
   - **Region**: `ap-southeast-1` (Singapore — same region as Seedance, lowest latency)
   - **Access control**: **Public read** (matches current Supabase bucket — anyone with URL can view)
   - **Storage class**: Standard
5. Click **Create**
6. Note the bucket endpoint: `a47-ai-videos.tos-ap-southeast-1.volces.com`

### Step 2: Create an IAM Access Key

You may already have `BYTEPLUS_AK` and `BYTEPLUS_SK` from OmniHuman/Seedance setup. Check if these keys already have TOS permissions — if yes, skip to Step 3.

If you need a dedicated key:
1. In BytePlus Console → **IAM → Access Keys**
2. Click **Create Access Key**
3. Save the **Access Key ID** and **Secret Access Key** — you only see the secret once
4. Go to **IAM → Policies** → Create a policy with TOS permissions:
   ```json
   {
     "Statement": [{
       "Effect": "Allow",
       "Action": ["tos:PutObject", "tos:GetObject", "tos:DeleteObject", "tos:ListObjects"],
       "Resource": ["trn:tos:::a47-ai-videos/*"]
     }]
   }
   ```
5. Attach the policy to the access key / IAM user

### Step 3: Configure CORS on the Bucket

So browsers can play videos directly from TOS URLs:
1. In TOS Console → select your bucket → **Settings → CORS**
2. Add a rule:
   - **Allowed origins**: `https://your-app.vercel.app` (and `http://localhost:3000` for dev)
   - **Allowed methods**: GET, HEAD
   - **Allowed headers**: `*`
   - **Max age**: 86400

### Step 4: Set Up Lifecycle Rule (Auto-TTL)

1. TOS Console → your bucket → **Lifecycle Rules**
2. Click **Add Rule**
3. Configure:
   - **Rule name**: `delete-old-videos`
   - **Prefix**: *(leave empty — applies to all files)*
   - **Expiration**: Delete objects after **30 days** (adjust per tier strategy)
4. Save

This replaces the cron job you'd need for Supabase. Zero code required.

### Step 5: Install the SDK

```bash
npm install @volcengine/tos-sdk
```

### Step 6: Add Environment Variables

Add to `.env.local` and Vercel environment variables:

```bash
# BytePlus TOS (can reuse existing BytePlus credentials if they have TOS permissions)
BYTEPLUS_TOS_ACCESS_KEY=your_access_key_id
BYTEPLUS_TOS_SECRET_KEY=your_secret_access_key
BYTEPLUS_TOS_BUCKET=a47-ai-videos
BYTEPLUS_TOS_REGION=ap-southeast-1
BYTEPLUS_TOS_ENDPOINT=tos-ap-southeast-1.volces.com
```

### Step 7: Create a TOS Client Helper

Create `src/lib/storage/tos-client.ts`:

```typescript
import { TosClient } from '@volcengine/tos-sdk'

let _client: TosClient | null = null

export function getTosClient(): TosClient {
  if (_client) return _client
  _client = new TosClient({
    accessKeyId: process.env.BYTEPLUS_TOS_ACCESS_KEY!,
    accessKeySecret: process.env.BYTEPLUS_TOS_SECRET_KEY!,
    region: process.env.BYTEPLUS_TOS_REGION ?? 'ap-southeast-1',
    endpoint: process.env.BYTEPLUS_TOS_ENDPOINT ?? 'tos-ap-southeast-1.volces.com',
  })
  return _client
}

export const TOS_BUCKET = process.env.BYTEPLUS_TOS_BUCKET ?? 'a47-ai-videos'

export function tosToCdnUrl(storagePath: string): string {
  // Direct TOS URL (public bucket)
  return `https://${TOS_BUCKET}.tos-ap-southeast-1.volces.com/${storagePath}`
  // If you later configure Alibaba CDN in front: return `https://your-cdn-domain/${storagePath}`
}
```

### Step 8: Update the Video Upload Route

In `src/app/api/ai-videos/[id]/route.ts`, replace the download+upload section:

```typescript
// REMOVE these lines:
const videoBuffer = await videoResponse.arrayBuffer()         // line 111
const { error: uploadError } = await serviceClient.storage   // lines 114-119
  .from(BUCKET)
  .upload(storagePath, videoBuffer, { contentType: 'video/mp4', upsert: false })
const videoUrl = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${storagePath}` // line 129

// REPLACE WITH:
import { getTosClient, TOS_BUCKET, tosToCdnUrl } from '@/lib/storage/tos-client'

const tosClient = getTosClient()
const { error: uploadError } = await tosClient.putObject({
  bucket: TOS_BUCKET,
  key: storagePath,
  body: videoResponse.body,        // streams directly — no arrayBuffer() needed
  contentType: 'video/mp4',
}).catch(e => ({ error: e }))

const videoUrl = tosToCdnUrl(storagePath)
```

Also update the delete in the DELETE handler:

```typescript
// REMOVE:
await serviceClient.storage.from(BUCKET).remove([row.storage_path])

// REPLACE WITH:
const tosClient = getTosClient()
await tosClient.deleteObject({ bucket: TOS_BUCKET, key: row.storage_path })
```

### Step 9: Add TOS Domain to SSRF Allowlist

The existing SSRF check in `src/lib/ai/ai-video-providers.ts` validates hostnames before fetching video URLs from BytePlus. Make sure `tos-ap-southeast-1.volces.com` is already in the allowlist (it should be — Seedance output already uses this domain). Verify it's there, don't add duplicates.

### Step 10: Test Before Deploying

1. Run locally: generate one video, confirm it appears in TOS console
2. Confirm the `video_url` in DB points to `*.volces.com` not `*.supabase.co`
3. Confirm video plays in the browser (CORS configured correctly)
4. Confirm delete works: delete a video, confirm it's removed from TOS bucket
5. Confirm old Supabase videos still play (old `video_url` values still work)

### Step 11: Add Feature Flag for Safe Rollout (Optional but Recommended)

```bash
# .env — set to 'tos' after testing, revert to 'supabase' if issues
VIDEO_STORAGE_PROVIDER=tos
```

```typescript
// In route.ts — easy rollback without redeploy
const useToS = process.env.VIDEO_STORAGE_PROVIDER === 'tos'

if (useToS) {
  // TOS upload path
} else {
  // Supabase upload path (existing code)
}
```

Set `VIDEO_STORAGE_PROVIDER=tos` in Vercel env vars when ready. Revert by changing back to `supabase` — no code change, instant rollback.

---

## Migration Timeline (2 Weeks Before March 28 Hackathon)

```
Mar 11 (today)  — Read this doc, check BytePlus TOS pricing in console
Mar 12          — Create TOS bucket, IAM key, lifecycle rule (Step 1–4, ~1 hour)
Mar 12–13       — Install SDK, write tos-client.ts, update route.ts (Step 5–8, ~3 hours)
Mar 13          — Local testing: generate + delete videos end-to-end
Mar 14          — Deploy to staging/preview branch, smoke test on Vercel
Mar 15–18       — Run k6 load tests (Scenarios 1, 2, 4 free; Scenario 3 at 20 VUs with TOS)
Mar 18          — Fix any issues found in load tests
Mar 20          — Run Scenario 3 at 100 VUs (coordinate with BytePlus)
Mar 22          — Run full E2E test (Scenario 5)
Mar 25          — Feature freeze — no more changes
Mar 27          — Night-before smoke test: generate 5 videos manually
Mar 28          — Hackathon day ✅
```
