---
title: "feat: BytePlus TOS video storage integration with feature flag"
type: feat
status: active
date: 2026-03-15
---

# feat: BytePlus TOS Video Storage Integration

## Overview

Store new AI video outputs on BytePlus TOS (Object Storage) instead of Supabase, behind a `VIDEO_STORAGE_PROVIDER=tos|supabase` feature flag (default `supabase`). Extracts duplicated download+upload logic from polling and webhook handlers into a shared function. Old videos stay on Supabase untouched. Frame uploads unchanged.

## Problem Statement

Currently, completed videos are downloaded from BytePlus CDN and re-uploaded to Supabase storage — a cross-region hop (BytePlus SG → Supabase). BytePlus TOS is same-network, potentially faster, and the recommended storage for BytePlus-generated content. The download+upload logic is also duplicated across two handlers (~70 lines each), creating a maintenance burden.

## Proposed Solution

### Phase 1: Foundation + Standalone Test

1. Install `@volcengine/tos-sdk`
2. Create `src/lib/storage/tos-client.ts` — TOS client singleton + URL builder
3. Create `src/lib/storage/upload-video.ts` — shared `uploadVideoToStorage()` + `deleteVideoFromStorage()` with feature flag routing
4. Create standalone test endpoint to validate TOS works end-to-end
5. Update `next.config.js` — CSP headers + `serverExternalPackages`
6. Add `storage_provider` column to DB
7. Update TypeScript types

### Phase 2: Wire Into Pipeline

1. Replace inline download+upload in polling handler (`[id]/route.ts`) with shared function
2. Replace inline download+upload in webhook handler (`byteplus-video/route.ts`) with shared function
3. Update DELETE handler to route to correct storage backend
4. Update stale job cleanup to include `downloading` status
5. Add env vars to `.env.local`

### Phase 3: Verify + Deploy

1. Test locally with `VIDEO_STORAGE_PROVIDER=supabase` — verify no regression
2. Test locally with `VIDEO_STORAGE_PROVIDER=tos` — verify full flow
3. Verify CSP allows TOS video playback in browser
4. Deploy to Vercel with flag=`supabase` first
5. Once Andre creates TOS bucket under his account, swap env vars and flip flag

## Technical Approach

### New File: `src/lib/storage/tos-client.ts`

```typescript
import TOS from '@volcengine/tos-sdk'

const TOS_REGION = process.env.TOS_REGION || 'ap-southeast-1'
const TOS_ENDPOINT = process.env.TOS_ENDPOINT || 'tos-ap-southeast-1.volces.com'
const TOS_BUCKET = process.env.TOS_BUCKET || 'a47-ai-videos'

// Singleton — one client per cold start
let tosClient: TOS | null = null

export function getTosClient(): TOS {
  if (!tosClient) {
    const ak = process.env.TOS_ACCESS_KEY || process.env.BYTEPLUS_AK
    const sk = process.env.TOS_SECRET_KEY || process.env.BYTEPLUS_SK
    if (!ak || !sk) throw new Error('TOS credentials not configured')

    tosClient = new TOS({
      accessKeyId: ak,
      accessKeySecret: sk,       // NOT secretAccessKey
      region: TOS_REGION,
      endpoint: TOS_ENDPOINT,    // Must be explicit for non-cn regions
      bucket: TOS_BUCKET,
    })
  }
  return tosClient
}

export function buildTosPublicUrl(key: string): string {
  return `https://${TOS_BUCKET}.${TOS_ENDPOINT}/${key}`
}

export { TOS_BUCKET }
```

**Credential resolution**: `TOS_ACCESS_KEY`/`TOS_SECRET_KEY` take priority. Falls back to `BYTEPLUS_AK`/`BYTEPLUS_SK` for local dev where same keys work for both video gen and TOS. Production (Vercel) uses dedicated `TOS_ACCESS_KEY`/`TOS_SECRET_KEY` pointing to Andre's account.

### New File: `src/lib/storage/upload-video.ts`

```typescript
import { Readable } from 'stream'
import { getTosClient, buildTosPublicUrl, TOS_BUCKET } from './tos-client'
import type { SupabaseClient } from '@supabase/supabase-js'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const SUPABASE_BUCKET = 'ai_videos'
const MAX_VIDEO_SIZE = 100 * 1024 * 1024 // 100MB

export type StorageProvider = 'supabase' | 'tos'

export function getStorageProvider(): StorageProvider {
  return process.env.VIDEO_STORAGE_PROVIDER === 'tos' ? 'tos' : 'supabase'
}

export interface UploadResult {
  storagePath: string
  videoUrl: string
  storageProvider: StorageProvider
}

export async function uploadVideoToStorage(
  videoBuffer: Buffer,
  publisherId: string,
  rowId: string,
  serviceClient: SupabaseClient,   // Passed in, not created internally
): Promise<UploadResult> {
  const provider = getStorageProvider()
  const storagePath = `${publisherId}/${rowId}.mp4`

  if (provider === 'tos') {
    const tos = getTosClient()
    await tos.putObject({
      key: storagePath,
      body: Readable.from(videoBuffer),
      contentType: 'video/mp4',
    })
    return {
      storagePath,
      videoUrl: buildTosPublicUrl(storagePath),
      storageProvider: 'tos',
    }
  }

  // Supabase path (default)
  const { error } = await serviceClient.storage
    .from(SUPABASE_BUCKET)
    .upload(storagePath, videoBuffer, {
      contentType: 'video/mp4',
      upsert: false,
    })
  if (error) throw error

  return {
    storagePath,
    videoUrl: `${SUPABASE_URL}/storage/v1/object/public/${SUPABASE_BUCKET}/${storagePath}`,
    storageProvider: 'supabase',
  }
}

export async function deleteVideoFromStorage(
  storagePath: string,
  storageProvider: StorageProvider,
  serviceClient: SupabaseClient,
): Promise<void> {
  if (storageProvider === 'tos') {
    const tos = getTosClient()
    await tos.deleteObject({ key: storagePath })   // Object param, not bare string
  } else {
    await serviceClient.storage.from(SUPABASE_BUCKET).remove([storagePath])
  }
}
```

**Design decisions**:
- Uses `Buffer` (not streaming) for both paths. Simpler, safer (size guard already validated), avoids partial-stream failure. The buffer is already in memory from the existing `arrayBuffer()` call — no new memory cost.
- `serviceClient` passed as parameter (not created internally) to avoid redundant client creation and missing `await`.
- Error messages from callers will include provider name for debugging.

### Database Migration: `supabase/migrations/20260315_add_storage_provider_column.sql`

```sql
ALTER TABLE public.ai_video_generations
  ADD COLUMN storage_provider TEXT NOT NULL DEFAULT 'supabase'
  CONSTRAINT ai_video_gens_storage_provider_check
  CHECK (storage_provider IN ('supabase', 'tos'));

COMMENT ON COLUMN public.ai_video_generations.storage_provider IS
  'Where the video file is stored. Old videos default to supabase. New videos use VIDEO_STORAGE_PROVIDER env var.';
```

### TypeScript Type Update: `src/lib/ai/ai-video-models.ts`

```typescript
// Add to AiVideoGeneration interface:
storage_provider?: 'supabase' | 'tos'
```

Optional in TS because old API responses from cached pages may not include it. DB column is NOT NULL DEFAULT 'supabase'.

### next.config.js Changes

```javascript
// Line 14: Add TOS SDK to server external packages
serverExternalPackages: ['jszip', 'mammoth', '@volcengine/tos-sdk'],

// Line 37: Add volces.com to media-src
"media-src 'self' blob: https://*.supabase.co https://*.volces.com https://*.heygen.ai ...",

// Line 38: Add volces.com to connect-src
"connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.volces.com https://openrouter.ai",
```

### Handler Changes (Polling + Webhook)

Both handlers replace ~30 lines of inline upload code with:

```typescript
import { uploadVideoToStorage } from '@/lib/storage/upload-video'

// After download + validation (SSRF, content-type, size guard):
const videoBuffer = Buffer.from(await videoResponse.arrayBuffer())
const { storagePath, videoUrl, storageProvider } = await uploadVideoToStorage(
  videoBuffer, row.publisher_id, row.id, serviceClient
)

// DB update includes storage_provider:
await serviceClient
  .from('ai_video_generations')
  .update({
    status: 'completed',
    storage_path: storagePath,
    video_url: videoUrl,
    storage_provider: storageProvider,
    completed_at: new Date().toISOString(),
  })
  .eq('id', row.id)
```

Error handling unchanged — catch block resets to `processing`, refunds credits. Error message includes provider: `"${storageProvider}: upload failed"`.

### DELETE Handler Changes

```typescript
// Line 217: Add storage_provider to SELECT
.select('id, publisher_id, status, storage_path, storage_provider, options, credit_cost')

// Line 236: Route to correct backend
if (row.storage_path) {
  const provider = (row.storage_provider as StorageProvider) || 'supabase'
  await deleteVideoFromStorage(row.storage_path, provider, serviceClient)
}
```

Frame upload cleanup stays on Supabase (unchanged).

### Stale Job Cleanup Fix

Add `downloading` to cleanup statuses in `cleanupStaleJobs()`:

```typescript
// Line 36: Add 'downloading' to stale statuses
.in('status', ['pending', 'processing', 'completing', 'downloading'])
```

Pre-existing gap — TOS streaming makes crash during download more impactful.

### Standalone Test Endpoint: `src/app/api/test/tos-upload/route.ts`

```typescript
// POST /api/test/tos-upload — upload a 1KB test file to TOS, return URL
// Requires auth (no anonymous access)
// Returns { url, bucket, key } on success
// Remove before production deployment
```

Temporary endpoint. Auth-gated. Uploads a small test buffer, returns the public URL for browser verification.

### Environment Variables

```bash
# .env.local — add these:
VIDEO_STORAGE_PROVIDER=supabase          # 'tos' to enable TOS
TOS_ACCESS_KEY=                          # Optional — falls back to BYTEPLUS_AK
TOS_SECRET_KEY=                          # Optional — falls back to BYTEPLUS_SK
TOS_BUCKET=a47-ai-videos
TOS_REGION=ap-southeast-1
TOS_ENDPOINT=tos-ap-southeast-1.volces.com
```

## Technical Considerations

### Credential Strategy

| Environment | Video Gen Keys | TOS Keys | TOS Bucket |
|---|---|---|---|
| Local (Ken) | Ken's `BYTEPLUS_AK`/`SK` | Same keys (fallback) | Ken's `a47-ai-videos` |
| Vercel (Prod) | Andre's `BYTEPLUS_AK`/`SK` | Andre's `TOS_ACCESS_KEY`/`SK` | Andre's `a47-ai-videos` |

Code reads `TOS_ACCESS_KEY` first, falls back to `BYTEPLUS_AK`. Production sets dedicated TOS keys. Local dev uses same keys for everything.

### Why Buffer, Not Streaming

Video is already buffered (existing `arrayBuffer()` call) — no memory savings from streaming. Streaming adds failure modes (partial stream consumed, can't retry; missing content-length bypasses size guard; CDN URL expiry blocks retry). Buffer keeps current safety guarantees.

### Download Button (Cross-Origin Limitation)

The HTML `download` attribute doesn't work cross-origin. For TOS videos, the download button will open in a new tab instead of saving. Options:
- (a) Set `Content-Disposition: attachment` on TOS objects during `putObject` — if SDK supports it
- (b) Proxy download endpoint — adds complexity
- (c) Accept for hackathon, fix post-hackathon

**Decision**: Accept for hackathon. Document as known limitation.

### TOS Public URL Format

Assumed virtual-hosted style: `https://{bucket}.{endpoint}/{key}`. Must verify during Phase 1 standalone test. If path-style, update `buildTosPublicUrl()`.

### CORS on TOS Bucket

Required configuration:
- **Allowed origins**: `*`
- **Allowed methods**: `GET`, `HEAD`, `OPTIONS`
- **Allowed headers**: `Range`
- **Exposed headers**: `Content-Range`, `Accept-Ranges`, `Content-Length`, `Content-Type`

Without `Range` support, video seeking (scrubbing) won't work.

### User Isolation: Supabase RLS vs TOS

Supabase `ai_videos` bucket has storage-level RLS: upload/delete policies enforce `auth.uid() = folder owner`. TOS has **no RLS** — but this doesn't weaken security because:

1. **All TOS writes/deletes go through server-side API routes** (service role key), never client-side. The Next.js API is the sole gatekeeper.
2. **DB RLS is unchanged** — `ai_video_generations` table has 4 policies scoped to `publisher_id = auth.uid()`. Users can only see/modify their own rows.
3. **DELETE handler validates ownership** before calling `deleteVideoFromStorage()` — checks `publisher_id = user.id` on the DB row first.
4. **Path structure mirrors Supabase** — `{publisher_id}/{video_id}.mp4` keeps files organized per-user on TOS.
5. **Read access is public on both** — Supabase bucket is `public: true`, TOS bucket is public-read. Same exposure.

**Net effect**: User A cannot see, modify, or delete User B's videos — enforced at DB layer (RLS) and API layer (ownership check), not storage layer. Same security model as current Supabase setup.

### TOS Lifecycle Rules

**Deferred to post-hackathon.** No auto-delete rules on the bucket initially. Videos persist until manually deleted. Adding lifecycle rules requires building an "expired video" UI state first.

### Feature Flag Rollback Timing

After flipping `VIDEO_STORAGE_PROVIDER` in Vercel: takes effect on next cold start (2-10 min for all instances). Some videos may go to old provider during transition — `storage_provider` column ensures correct delete routing regardless.

### TOS Bucket ACL

Bucket must be **public-read** for `buildTosPublicUrl()` to work (direct URL access without signed URLs). Verify during Phase 1 standalone test. If bucket is private, we'd need pre-signed URLs — significantly more complex.

### putObject Body Type

The plan uses `Readable.from(videoBuffer)` for `putObject.body`. The TOS SDK may accept `Buffer` directly — test both during Phase 1 standalone test. If `Buffer` works, remove the `Readable` import and conversion.

## Files Changed

| File | Change | Phase |
|------|--------|-------|
| `package.json` | Add `@volcengine/tos-sdk` | 1 |
| `src/lib/storage/tos-client.ts` | **New** — TOS singleton + URL builder | 1 |
| `src/lib/storage/upload-video.ts` | **New** — shared upload/delete with flag routing | 1 |
| `src/app/api/test/tos-upload/route.ts` | **New** — standalone test endpoint (temporary) | 1 |
| `supabase/migrations/20260315_add_storage_provider_column.sql` | **New** — add `storage_provider` column | 1 |
| `src/lib/ai/ai-video-models.ts` | Add `storage_provider` to interface | 1 |
| `next.config.js` | CSP `media-src`/`connect-src` + `serverExternalPackages` | 1 |
| `src/app/api/ai-videos/[id]/route.ts` | Replace inline upload with shared fn; update DELETE; fix stale cleanup | 2 |
| `src/app/api/webhook/byteplus-video/route.ts` | Replace inline upload with shared fn | 2 |
| `src/app/api/ai-videos/route.ts` | Add `downloading` to stale cleanup statuses | 2 |
| `.env.local` | Add TOS env vars | 2 |
| `CLAUDE.md` | Update AI Videos section, env vars | 3 |

**No changes to:**
- UI components (URL-agnostic)
- Frame upload endpoint (stays on Supabase)
- SSRF allowlist (already has `volces.com`)
- Credit system
- Rate limits / concurrency limits

## Acceptance Criteria

### Functional
- [ ] `VIDEO_STORAGE_PROVIDER=supabase` — existing behavior unchanged (regression test)
- [ ] `VIDEO_STORAGE_PROVIDER=tos` — new videos uploaded to TOS, URL plays in browser
- [ ] Old videos (pre-migration, `storage_provider=supabase`) still play and can be deleted
- [ ] TOS videos can be deleted by user (deletes from TOS storage + DB row)
- [x] Webhook handler uses shared upload function
- [x] Polling handler uses shared upload function
- [x] Failed TOS upload → status reset to `processing`, credits refunded, error includes provider name
- [x] `storage_provider` column correctly set on new rows
- [x] Frame uploads unaffected (still go to Supabase)
- [x] CSP allows `*.volces.com` in `media-src` and `connect-src`
- [x] `@volcengine/tos-sdk` in `serverExternalPackages` (no build errors)
- [x] Stale job cleanup includes `downloading` status
- [x] Test endpoint validates TOS connectivity (remove before production)

### Non-Functional
- [x] `npm run build` passes
- [ ] Feature flag flip takes effect on next Vercel cold start
- [x] No env var set → defaults to `supabase` (safe out of the box)

## Known Limitations (Hackathon Acceptable)

1. **Download button**: Opens in new tab for TOS videos (cross-origin `download` attribute limitation)
2. **No lifecycle rules**: Videos persist until manually deleted (no auto-expiry)
3. **Flag rollout time**: 2-10 minutes for all Vercel instances to pick up new flag value
4. **TOCTOU on flag read**: Video could start under one provider and flag could change mid-flight (no impact — provider is read once per invocation)

## Rollback Plan

### Scenario 1: TOS Upload/Playback Broken (Most Likely)

**Symptoms**: Videos fail to upload, or TOS URLs return 403/404 in the browser.

**Fix** (< 1 min):
1. Set `VIDEO_STORAGE_PROVIDER=supabase` in Vercel dashboard (or remove the var entirely — defaults to `supabase`)
2. Redeploy → takes effect on next cold start (2-10 min full rollout)
3. All new videos go back to Supabase immediately
4. Any TOS videos already created still play (TOS bucket isn't deleted)

**No code change. No data loss.**

### Scenario 2: Shared Upload Function Bug (Breaks Both Providers)

**Symptoms**: Both Supabase and TOS uploads fail after deploying the refactored handlers.

**Fix** (< 5 min):
```bash
# Revert the handler refactor commits
git revert <polling-handler-commit> <webhook-handler-commit>
git push
```

Both handlers go back to inline upload code. Videos already uploaded are unaffected — `video_url` column stores the full URL regardless of provider.

**Alternative**: If revert is complex, restore the inline upload code from the pre-refactor versions:
- Polling handler: `src/app/api/ai-videos/[id]/route.ts` lines 102-172 (original)
- Webhook handler: `src/app/api/webhook/byteplus-video/route.ts` lines 117-191 (original)

### Scenario 3: TOS Credentials Invalid on Vercel (Andre's Keys)

**Symptoms**: Works locally (Ken's keys), fails on Vercel (Andre's keys). TOS `putObject` throws auth errors.

**Fix**: Don't flip the flag. Keep `VIDEO_STORAGE_PROVIDER=supabase` on Vercel until Andre:
1. Creates TOS bucket `a47-ai-videos` in `ap-southeast-1` under his account
2. Sets CORS (Allow: `*`, Methods: `GET, HEAD, OPTIONS`)
3. Provides `TOS_ACCESS_KEY` / `TOS_SECRET_KEY` for his account
4. We add those to Vercel env vars and test

**This is expected** — the plan is designed for flag=`supabase` on Vercel until Andre's bucket is ready.

### Scenario 4: `storage_provider` Column Causes Migration Issues

**Symptoms**: Supabase migration fails or breaks existing queries.

**Fix**:
```sql
-- Drop the column (safe — no existing code reads it before migration)
ALTER TABLE public.ai_video_generations DROP COLUMN IF EXISTS storage_provider;
```

The column is purely additive (`NOT NULL DEFAULT 'supabase'`), doesn't modify existing columns, and existing queries don't SELECT it. Dropping it has zero impact on current functionality.

### Scenario 5: CSP Blocks TOS Video Playback

**Symptoms**: Videos upload successfully, URL is correct, but browser shows blank/broken video player. Console shows `Refused to load media` CSP error.

**Fix**: Verify `next.config.js` has `https://*.volces.com` in both `media-src` and `connect-src`. If the domain pattern is wrong, check the actual TOS URL domain from a test upload and update CSP accordingly.

**Temporary workaround**: If CSP is the only issue, keep using TOS — users can still right-click → "Open in new tab" to play videos outside the CSP-restricted page.

### Scenario 6: Nuclear — Revert Everything

**When**: Multiple scenarios above happen simultaneously, or something unexpected breaks.

**Steps**:
1. Set `VIDEO_STORAGE_PROVIDER=supabase` on Vercel (stops new TOS uploads)
2. `git revert` all TOS-related commits (shared function, handler changes, CSP, types)
3. Keep `storage_provider` column in DB (harmless, `DEFAULT 'supabase'`)
4. Keep `@volcengine/tos-sdk` in package.json (unused but harmless) — or remove if clean
5. Redeploy

**Data state after nuclear rollback**:
- Videos with `storage_provider='supabase'` → still work (majority)
- Videos with `storage_provider='tos'` → URLs still resolve (TOS bucket not deleted), but delete handler would need manual cleanup since `deleteVideoFromStorage()` is reverted
- To clean up orphaned TOS videos: manual delete via TOS console or a one-off script

### Rollback Decision Matrix

| Symptom | Severity | Action | Time to Fix |
|---------|----------|--------|-------------|
| TOS upload fails | Low | Flip flag to `supabase` | 1 min + redeploy |
| TOS video won't play in browser | Low | Check CSP, flip flag if urgent | 5 min |
| Both providers broken (shared fn bug) | High | `git revert` handler commits | 10 min |
| Vercel credentials mismatch | Expected | Don't flip flag yet | 0 min (planned) |
| DB migration fails | Medium | `DROP COLUMN storage_provider` | 2 min |
| Everything broken | Critical | Nuclear rollback | 15 min |

## References

### Brainstorms
- `docs/brainstorms/2026-03-14-tos-ai-video-storage-test-brainstorm.md` — scoped test + credential strategy
- `docs/brainstorms/2026-03-13-byteplus-tos-migration-brainstorm.md` — original TOS evaluation

### Previous Plan (Superseded)
- `docs/plans/2026-03-13-feat-byteplus-tos-video-storage-migration-plan.md` — original 3-phase plan. This plan supersedes it with: separate TOS credentials, buffer-not-streaming, test-first approach, credential swap strategy.

### Related Solutions
- `docs/solutions/integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md` — CAS pattern
- `docs/solutions/security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md` — size guard, refund patterns
- `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md` — storage RLS, stale cleanup
- `docs/solutions/integration-issues/byteplus-omnihuman-429-client-timeout-mismatch.md` — timeout patterns

### Hackathon Context
- `docs/hackathon.md` — TOS credential mismatch noted in Ben/Dylan section
