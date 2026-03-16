---
title: BytePlus TOS SDK Endpoint Mismatch — bytepluses.com vs volces.com
date: 2026-03-15
type: integration-issue
severity: high
modules:
  - ai-video-generation
  - storage-pipeline
  - byteplus-integration
tags:
  - byteplus
  - tos-sdk
  - storage
  - endpoint-configuration
  - volcengine
  - feature-flag
root_cause: SDK configured with China Volcengine endpoint (volces.com) instead of BytePlus international endpoint (bytepluses.com)
time_to_resolve: 3 hours (full integration), 15 minutes (endpoint fix alone)
---

# BytePlus TOS Video Storage — Endpoint Mismatch & Full Integration

## Problem Statement

When integrating BytePlus TOS (Torch Object Storage) for AI video storage, the TOS SDK returned "The specified bucket does not exist" despite the bucket being visible and accessible in the BytePlus console. The bucket `a47-ai-videos` existed in region `ap-southeast-1` (Johor) with public-read access, but SDK operations failed with HTTP 404.

## Symptoms

- `putObject()` returns: `{"Code":"NoSuchBucket","Message":"The specified bucket does not exist."}`
- HTTP status 404 from TOS server
- Bucket visible in BytePlus console at `console.byteplus.com/tos/bucket/setting?id=a47-ai-videos&region=ap-southeast-1`
- IAM user had `TOSFullAccess` policy attached
- Access key (`AKAP...`) was enabled and recently used

## Investigation Steps

1. **Verified bucket exists** — Visible in BytePlus TOS console, region `ap-southeast-1`
2. **Checked IAM permissions** — `TOSFullAccess` attached to user, access key enabled
3. **Tested multiple endpoints** — `ap-southeast-1`, `ap-southeast-2`, `ap-southeast-3` on `volces.com` — all returned "bucket does not exist"
4. **Checked IAM key details** — "Recent access service" showed `cv` (Computer Vision) only, region `ap-singapore-1`
5. **Ran `listBuckets()`** — SDK returned bucket with `ExtranetEndpoint: tos-ap-southeast-1.bytepluses.com` — different domain!

## Root Cause

**BytePlus (international) and Volcengine (China) use different domains:**

| Platform | Domain | Region |
|---|---|---|
| Volcengine (China) | `volces.com` | `cn-*` regions |
| BytePlus (International) | `bytepluses.com` | `ap-*`, `us-*` regions |

The `@volcengine/tos-sdk` documentation references `volces.com` because it's primarily written for Volcengine users. BytePlus customers must use `bytepluses.com`. The SDK does not auto-detect this — you must explicitly provide the correct endpoint.

**Discovery method:** `client.listBuckets()` returns bucket metadata including `ExtranetEndpoint`, which reveals the correct domain for each bucket.

## Working Solution

### 1. Correct TOS Client Configuration

```typescript
// src/lib/storage/tos-client.ts
import TOS from '@volcengine/tos-sdk'

const TOS_REGION = process.env.TOS_REGION || 'ap-southeast-1'
// CRITICAL: bytepluses.com for BytePlus, NOT volces.com (Volcengine)
const TOS_ENDPOINT = process.env.TOS_ENDPOINT || 'tos-ap-southeast-1.bytepluses.com'
const TOS_BUCKET = process.env.TOS_BUCKET || 'a47-ai-videos'

let tosClient: TOS | null = null

export function getTosClient(): TOS {
  if (!tosClient) {
    // Credential fallback: dedicated TOS keys → shared BytePlus keys
    const ak = process.env.TOS_ACCESS_KEY || process.env.BYTEPLUS_AK
    const sk = process.env.TOS_SECRET_KEY || process.env.BYTEPLUS_SK
    if (!ak || !sk) throw new Error('TOS credentials not configured')

    tosClient = new TOS({
      accessKeyId: ak,
      accessKeySecret: sk,  // NOT secretAccessKey
      region: TOS_REGION,
      endpoint: TOS_ENDPOINT,
      bucket: TOS_BUCKET,
    })
  }
  return tosClient
}

export function buildTosPublicUrl(key: string): string {
  return `https://${TOS_BUCKET}.${TOS_ENDPOINT}/${key}`
}
```

### 2. Shared Upload/Delete Functions

```typescript
// src/lib/storage/upload-video.ts
import { Readable } from 'stream'
import { getTosClient, buildTosPublicUrl } from './tos-client'

export type StorageProvider = 'supabase' | 'tos'

export function getStorageProvider(): StorageProvider {
  return process.env.VIDEO_STORAGE_PROVIDER === 'tos' ? 'tos' : 'supabase'
}

export async function uploadVideoToStorage(
  videoBuffer: Buffer, publisherId: string, rowId: string, serviceClient: SupabaseClient,
): Promise<UploadResult> {
  const provider = getStorageProvider()
  const storagePath = `${publisherId}/${rowId}.mp4`

  if (provider === 'tos') {
    const tos = getTosClient()
    await tos.putObject({
      key: storagePath,
      body: Readable.from(videoBuffer),  // Buffer → ReadableStream
      contentType: 'video/mp4',
    })
    return { storagePath, videoUrl: buildTosPublicUrl(storagePath), storageProvider: 'tos' }
  }

  // Supabase path (default)
  const { error } = await serviceClient.storage
    .from('ai_videos')
    .upload(storagePath, videoBuffer, { contentType: 'video/mp4', upsert: false })
  if (error) throw error
  return {
    storagePath,
    videoUrl: `${SUPABASE_URL}/storage/v1/object/public/ai_videos/${storagePath}`,
    storageProvider: 'supabase',
  }
}

export async function deleteVideoFromStorage(
  storagePath: string, storageProvider: StorageProvider, serviceClient: SupabaseClient,
): Promise<void> {
  if (storageProvider === 'tos') {
    const tos = getTosClient()
    await tos.deleteObject({ key: storagePath })
  } else {
    await serviceClient.storage.from('ai_videos').remove([storagePath])
  }
}
```

### 3. Database Migration

```sql
ALTER TABLE public.ai_video_generations
  ADD COLUMN storage_provider TEXT NOT NULL DEFAULT 'supabase'
  CONSTRAINT ai_video_gens_storage_provider_check
  CHECK (storage_provider IN ('supabase', 'tos'));
```

### 4. CSP Headers (next.config.js)

```javascript
"media-src 'self' blob: https://*.supabase.co https://*.volces.com https://*.bytepluses.com ...",
"connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.volces.com https://*.bytepluses.com ...",
```

### 5. Next.js Config

```javascript
// next.config.js
serverExternalPackages: ['@volcengine/tos-sdk']  // Native Node.js modules
```

### 6. Environment Variables

```bash
VIDEO_STORAGE_PROVIDER=tos          # or 'supabase' (default)
TOS_BUCKET=a47-ai-videos
TOS_REGION=ap-southeast-1
TOS_ENDPOINT=tos-ap-southeast-1.bytepluses.com
TOS_ACCESS_KEY=                     # falls back to BYTEPLUS_AK
TOS_SECRET_KEY=                     # falls back to BYTEPLUS_SK
```

## Prevention Strategies

1. **Always use `listBuckets()` to discover endpoints** — Don't trust documentation endpoint examples. The SDK can tell you the correct endpoint for each bucket.
2. **BytePlus ≠ Volcengine** — When using any `@volcengine/*` SDK on BytePlus, assume the domain is different. Check BytePlus-specific docs.
3. **Test with a simple upload first** — Create a test endpoint (like `/api/test/tos-upload`) before wiring into production pipelines.
4. **Feature flag for storage migration** — Never hard-switch. Use `VIDEO_STORAGE_PROVIDER` env var to toggle without code changes.
5. **Track storage provider in DB** — The `storage_provider` column ensures deletes route to the correct backend, even during migrations.

## Files Changed

| File | Change |
|---|---|
| `package.json` | Added `@volcengine/tos-sdk` ^2.9.0 |
| `src/lib/storage/tos-client.ts` | NEW — TOS client singleton + URL builder |
| `src/lib/storage/upload-video.ts` | NEW — shared upload/delete with feature flag routing |
| `src/app/api/test/tos-upload/route.ts` | NEW — temporary test endpoint (remove before prod) |
| `src/app/api/ai-videos/[id]/route.ts` | Replaced inline upload+delete with shared functions |
| `src/app/api/webhook/byteplus-video/route.ts` | Replaced inline upload with shared function |
| `src/app/api/ai-videos/route.ts` | Added `downloading` to stale job cleanup |
| `src/lib/ai/ai-video-models.ts` | Added `storage_provider` to AiVideoGeneration type |
| `next.config.js` | Added CSP domains + serverExternalPackages |
| `supabase/migrations/20260315_add_storage_provider_column.sql` | NEW — storage_provider column |

## Related Documentation

- [BytePlus Seedance Polling & SSRF Allowlist](byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md) — SSRF allowlist for `volces.com`
- [BytePlus Webhook Race Condition](byteplus-webhook-polling-race-condition-cas-idempotency.md) — CAS idempotency for webhook/polling
- [BytePlus Webhook P1 Fixes](../security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md) — Size guard, credit refund
- [Video Generator Code Review](../security-issues/video-generator-code-review-p1-p2-fixes.md) — SSRF allowlist configuration
- [AI Video Concurrency Rate Limiting](../security-issues/ai-video-api-concurrency-rate-limiting.md) — Per-user limits
- [Hackathon Reference](../../hackathon.md) — Load simulation, cost analysis
- [TOS Integration Plan](../../plans/2026-03-15-feat-byteplus-tos-video-storage-integration-plan.md) — Full implementation plan with rollback procedures
