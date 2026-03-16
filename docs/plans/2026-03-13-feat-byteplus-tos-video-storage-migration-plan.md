---
title: "feat: Migrate AI video storage to BytePlus TOS"
type: feat
status: active
date: 2026-03-13
---

# feat: Migrate AI Video Storage to BytePlus TOS

## Overview

Replace Supabase Storage with BytePlus TOS (Torch Object Storage) as the storage backend for AI-generated videos. Feature-flagged with `VIDEO_STORAGE_PROVIDER=tos|supabase` (default: `supabase`) for zero-risk deployment and instant rollback.

## Motivation

1. **Use $20K BytePlus credits** — video storage costs $0 instead of ~$1-21/mo on Supabase
2. **Same-network transfer** — BytePlus CDN → TOS eliminates cross-region hop (5-15s → 1-3s upload)
3. **Partnership signal** — using 3 BytePlus services (ModelArk + OmniHuman + TOS) instead of 2
4. **Built-in lifecycle rules** — 30-day auto-delete via TOS config, no cron job needed

## Prerequisites (Must Complete Before Coding)

- [ ] **Confirm TOS permissions**: Verify `BYTEPLUS_AK`/`BYTEPLUS_SK` have `tos:PutObject`, `tos:GetObject`, `tos:DeleteObject` permissions. Test with a manual SDK call.
- [ ] **Create TOS bucket**: `a47-ai-videos` in `ap-southeast-1` (Singapore), public-read ACL
- [ ] **Configure CORS on bucket**: Allow `*` origins (tighten post-hackathon), GET/HEAD methods, expose `Content-Length`/`Content-Type`
- [ ] **Configure lifecycle rule**: Delete objects after 30 days
- [ ] **Add env vars to Vercel**: `BYTEPLUS_TOS_BUCKET`, `BYTEPLUS_TOS_REGION` (+ reuse existing `BYTEPLUS_AK`/`BYTEPLUS_SK`)

## Technical Approach

### Architecture

```
BEFORE:
BytePlus CDN → fetch() → arrayBuffer() → Supabase Storage upload → Supabase public URL

AFTER (feature flag = tos):
BytePlus CDN → fetch() → Readable.fromWeb() → TOS putObject (stream) → TOS public URL

AFTER (feature flag = supabase, or unset):
Same as BEFORE (unchanged)
```

### Implementation Phases

#### Phase 1: Foundation (~1 hour)

**1a. Install TOS SDK**

```bash
npm install @volcengine/tos-sdk
```

**1b. Create TOS client helper**

`src/lib/storage/tos-client.ts` (new file)

```typescript
import TOS from '@volcengine/tos-sdk'

const TOS_BUCKET = process.env.BYTEPLUS_TOS_BUCKET || 'a47-ai-videos'
const TOS_REGION = process.env.BYTEPLUS_TOS_REGION || 'ap-southeast-1'
const TOS_ENDPOINT = `tos-${TOS_REGION}.volces.com`

let client: TOS | null = null

export function getTosClient(): TOS {
  if (!client) {
    client = new TOS({
      accessKeyId: process.env.BYTEPLUS_AK!,
      accessKeySecret: process.env.BYTEPLUS_SK!,
      region: TOS_REGION,
      endpoint: TOS_ENDPOINT,
      bucket: TOS_BUCKET,
      requestTimeout: 120_000,
    })
  }
  return client
}

export function buildTosPublicUrl(key: string): string {
  return `https://${TOS_BUCKET}.${TOS_ENDPOINT}/${key}`
}

export { TOS_BUCKET, TOS_REGION, TOS_ENDPOINT }
```

**Key SDK gotchas:**
- Must provide `endpoint` explicitly — auto-detection only handles `cn-*` regions
- Constructor param is `accessKeySecret` (not `secretAccessKey`)
- SDK only accepts `Buffer | NodeJS.ReadableStream` for body, NOT Web `ReadableStream` — use `Readable.fromWeb()` to convert fetch response body
- SDK only works server-side (uses Node.js `os`, `fs`, `http`) — never import in client components

**1c. Create shared upload function**

`src/lib/storage/upload-video.ts` (new file)

Extract the duplicated download+upload logic from both handlers into one shared function:

```typescript
import { Readable } from 'stream'
import { createServiceClient } from '@/lib/supabase/server'
import { getTosClient, buildTosPublicUrl, TOS_BUCKET } from './tos-client'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const SUPABASE_BUCKET = 'ai_videos'

type StorageProvider = 'supabase' | 'tos'

function getStorageProvider(): StorageProvider {
  return process.env.VIDEO_STORAGE_PROVIDER === 'tos' ? 'tos' : 'supabase'
}

interface UploadResult {
  storagePath: string
  videoUrl: string
  storageProvider: StorageProvider
}

export async function uploadVideoToStorage(
  videoResponse: Response,
  publisherId: string,
  rowId: string,
): Promise<UploadResult> {
  const provider = getStorageProvider()
  const storagePath = `${publisherId}/${rowId}.mp4`

  if (provider === 'tos') {
    const nodeStream = Readable.fromWeb(videoResponse.body! as any)
    const tos = getTosClient()
    await tos.putObject({
      key: storagePath,
      body: nodeStream,
      contentType: 'video/mp4',
    })
    return {
      storagePath,
      videoUrl: buildTosPublicUrl(storagePath),
      storageProvider: 'tos',
    }
  } else {
    const videoBuffer = await videoResponse.arrayBuffer()
    const serviceClient = createServiceClient()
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
}

export async function deleteVideoFromStorage(
  storagePath: string,
  storageProvider: StorageProvider,
): Promise<void> {
  if (storageProvider === 'tos') {
    const tos = getTosClient()
    await tos.deleteObject(storagePath)
  } else {
    const serviceClient = createServiceClient()
    await serviceClient.storage.from(SUPABASE_BUCKET).remove([storagePath])
  }
}
```

**1d. Add `storage_provider` column to DB**

`supabase/migrations/20260313_add_storage_provider_column.sql` (new file)

```sql
-- Track which storage backend holds each video file.
-- Enables correct delete routing when both Supabase and TOS videos coexist.
-- Default 'supabase' so all existing rows are correctly tagged.

ALTER TABLE ai_video_generations
  ADD COLUMN storage_provider TEXT NOT NULL DEFAULT 'supabase'
  CHECK (storage_provider IN ('supabase', 'tos'));
```

**1e. Update TypeScript types**

`src/lib/ai/ai-video-models.ts` — add to `AiVideoGeneration` interface:

```typescript
storage_provider?: 'supabase' | 'tos'
```

#### Phase 2: Update Handlers (~1.5 hours)

**2a. Update webhook handler**

`src/app/api/webhook/byteplus-video/route.ts`

Replace the inline download+upload block (lines ~156-189) with:

```typescript
import { uploadVideoToStorage } from '@/lib/storage/upload-video'

// ... after CAS claim and SSRF check ...
const { storagePath, videoUrl, storageProvider } = await uploadVideoToStorage(
  videoResponse, row.publisher_id, row.id
)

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

Keep: SSRF check, CAS claim, content-type validation, size guard, try-catch recovery, credit refund paths, all 5 log points.

Remove: Inline `BUCKET` const, inline `arrayBuffer()` call, inline Supabase upload, inline URL construction.

**2b. Update polling handler**

`src/app/api/ai-videos/[id]/route.ts`

Same pattern as webhook — replace inline upload block with `uploadVideoToStorage()` call. Also update the DB write to include `storage_provider`.

**2c. Update delete handler**

`src/app/api/ai-videos/[id]/route.ts` (DELETE handler)

Replace hardcoded Supabase delete:

```typescript
import { deleteVideoFromStorage } from '@/lib/storage/upload-video'

// ... after ownership check ...
if (row.storage_path) {
  await deleteVideoFromStorage(
    row.storage_path,
    row.storage_provider || 'supabase'  // fallback for pre-migration rows
  )
}
```

Frame upload cleanup stays on Supabase (unchanged).

#### Phase 3: Config & Testing (~1 hour)

**3a. Environment variables**

Add to `.env.local` and Vercel:

```bash
# TOS Storage (new)
BYTEPLUS_TOS_BUCKET=a47-ai-videos
BYTEPLUS_TOS_REGION=ap-southeast-1
VIDEO_STORAGE_PROVIDER=supabase   # flip to 'tos' after testing
# BYTEPLUS_AK and BYTEPLUS_SK already exist (reuse)
```

**3b. Run migration**

Execute the ALTER TABLE in Supabase SQL editor (same as the CHECK constraint fix today).

**3c. Deploy with flag = supabase**

Deploy to Vercel. Existing behavior is unchanged. Verify nothing regresses.

**3d. Flip flag to tos, test end-to-end**

1. Set `VIDEO_STORAGE_PROVIDER=tos` in Vercel env vars, redeploy
2. Submit a test video
3. Verify: file appears in TOS console, `video_url` in DB points to `*.volces.com`, video plays in browser
4. Test delete: file removed from TOS
5. Test old Supabase videos: still play, still deletable

**3e. Update CLAUDE.md**

Add TOS client to file index, update AI Videos section with feature flag and storage provider info, add new env vars to the table.

## Files Changed

| File | Change |
|------|--------|
| `package.json` | Add `@volcengine/tos-sdk` dependency |
| `src/lib/storage/tos-client.ts` | **New** — TOS client singleton + URL builder |
| `src/lib/storage/upload-video.ts` | **New** — shared upload/delete with feature flag routing |
| `src/app/api/webhook/byteplus-video/route.ts` | Replace inline upload with `uploadVideoToStorage()` |
| `src/app/api/ai-videos/[id]/route.ts` | Replace inline upload+delete with shared functions |
| `src/lib/ai/ai-video-models.ts` | Add `storage_provider` to type |
| `supabase/migrations/20260313_add_storage_provider_column.sql` | **New** — add `storage_provider` column |
| `CLAUDE.md` | Update AI Videos section, env vars table |

**Files that do NOT change:**
- All UI components (read `video_url` from DB, URL-agnostic)
- `src/lib/ai/ai-video-providers.ts` (SSRF allowlist already has `volces.com`)
- `src/app/api/ai-videos/route.ts` (POST/GET — doesn't touch storage)
- `src/app/api/ai-videos/upload-frame/route.ts` (frames stay on Supabase)
- DB schema for `storage_path`/`video_url` columns (still TEXT, unchanged)

## Acceptance Criteria

### Functional

- [ ] `VIDEO_STORAGE_PROVIDER=tos` → videos upload to TOS, `video_url` points to TOS domain
- [ ] `VIDEO_STORAGE_PROVIDER=supabase` (or unset) → existing behavior, zero regression
- [ ] Old Supabase videos continue to play, download, and delete correctly
- [ ] TOS videos: playback works in Chrome, Safari, Firefox (no CORS errors)
- [ ] TOS videos: download button triggers file save (not inline playback)
- [ ] TOS videos: "Copy link" → link works in incognito (public access)
- [ ] TOS videos: delete removes file from TOS bucket + DB row
- [ ] Frame uploads unchanged (still go to Supabase)
- [ ] Failed TOS upload → `status=failed`, credits refunded, error includes "TOS" for debugging
- [ ] Both webhook AND polling handlers use shared upload function

### Non-Functional

- [ ] TOS upload latency < 3s (same-network, vs 5-15s for Supabase)
- [ ] No OOM under 10 concurrent uploads (streaming via `Readable.fromWeb()`)
- [ ] Feature flag flip takes effect on next Vercel function cold start (~2 min)
- [ ] `npm run build` passes

## Dependencies & Risks

| Risk | Mitigation |
|------|-----------|
| `BYTEPLUS_AK`/`BYTEPLUS_SK` lack TOS permissions | Test manually before coding. Request IAM policy update from BytePlus if needed. |
| TOS bucket not created or wrong region | Create via TOS console before deployment. Verify `ap-southeast-1` is available. |
| CORS misconfiguration → silent video playback failure | Configure `*` origins on TOS bucket. Test in browser before flipping flag. |
| TOS SDK incompatible with Vercel serverless | SDK uses Node.js APIs (OK for serverless runtime). Must NOT use Edge Runtime. Verify in Vercel build. |
| Feature flag flip during in-flight video | Acceptable: video completes to whichever backend the handler reads at upload time. No data loss. |
| TOS outage during hackathon | Flip `VIDEO_STORAGE_PROVIDER` back to `supabase` in Vercel dashboard (~2 min). |
| `Readable.fromWeb()` not available | Requires Node.js 18+ (Vercel serverless uses Node 18/20 by default). |

## Success Metrics

| Metric | Target |
|--------|--------|
| TOS upload latency (p95) | < 3s |
| Supabase regression (feature flag off) | 0 failures |
| End-to-end video completion | Same ~45s as current |
| Browser CORS errors | 0 |
| Build passes | Yes |

## Post-Hackathon Follow-Up

- [ ] Tighten CORS from `*` to specific production domains
- [ ] Add video expiration UI state for lifecycle-deleted videos
- [ ] Upload latency monitoring dashboard (TOS vs Supabase)
- [ ] Evaluate BytePlus CDN in front of TOS
- [ ] Consider moving frame uploads to TOS for consistency

## References

- **Brainstorm (decision)**: `docs/brainstorms/2026-03-13-byteplus-tos-migration-brainstorm.md`
- **Brainstorm (detailed guide)**: `docs/brainstorms/2026-03-11-video-storage-strategy-brainstorm.md`
- **Webhook CAS fix**: `docs/solutions/integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md`
- **CHECK constraint fix**: `docs/solutions/database-issues/supabase-check-constraint-missing-cas-status.md`
- **Hackathon reference**: `docs/hackathon.md`
- **TOS SDK (npm)**: [@volcengine/tos-sdk](https://www.npmjs.com/package/@volcengine/tos-sdk)
- **TOS SDK (GitHub)**: [volcengine/ve-tos-js-sdk](https://github.com/volcengine/ve-tos-js-sdk)
- **TOS Quick Start**: [BytePlus TOS Node.js SDK](https://docs.byteplus.com/en/docs/tos/Quick-start-node-js-sdk)
- **TOS CORS docs**: [BytePlus TOS CORS Management](https://docs.byteplus.com/en/docs/tos/Manage-cross-origin-resource-sharing-node-js-sdk)
- **TOS S3 compatibility**: [BytePlus TOS S3 Docs](https://docs.byteplus.com/en/docs/tos/docs-compatibility-with-amazon-s3)
