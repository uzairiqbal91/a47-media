---
title: "HeyGen Engine IV Migration: OmniHuman to HeyGen Presenter Video Generation"
type: migration
status: completed
date: "2026-04-06"
severity: high
component: video-worker/presenter-pipeline
tags:
  - heygen
  - omnihuman
  - presenter-videos
  - provider-migration
  - api-integration
  - performance
  - cost-optimization
related_issues:
  - docs/solutions/integration-issues/heygen-omnihuman-presenter-avatar-api-comparison.md
  - docs/plans/2026-04-06-feat-omnihuman-to-heygen-migration-plan.md
  - docs/brainstorms/2026-04-06-omnihuman-to-heygen-migration-brainstorm.md
  - docs/solutions/integration-issues/byteplus-omnihuman-429-concurrency-limit-timeout.md
---

# HeyGen Engine IV Migration: OmniHuman to HeyGen

## Problem / Motivation

OmniHuman 1.5 (BytePlus CV API) had three critical production bottlenecks:

1. **1 concurrent request limit** — entire pipeline blocked when multiple scenes needed I2V simultaneously
2. **~251 seconds generation time** — slowest pipeline step, compounded by serial processing
3. **960x960 square output** — wastes 9:16 portrait framing, requires normalization step

HeyGen Engine IV eliminated all three while reducing cost by 17% ($6.00/min vs $7.20/min) and achieving 3.5x faster generation (72s vs 251s) at native 1080x1920 resolution.

## Solution

### Phase 0: Portrait Generation
Generated HeyGen-optimized presenter portraits for Ali and Aisha. Uploaded to Supabase `A47` bucket at `A47/Ali/portrait-heygen-v1.png` and `A47/Aisha/portrait-heygen-v1.png`.

### Phase 1: HeyGen Photo Upload
Uploaded portraits to HeyGen via v2 photo avatar API:
1. `POST upload.heygen.com/v1/asset` (raw binary, Content-Type: image/png) → `image_key`
2. `POST /v2/photo_avatar/avatar_group/create` with image_key → `talking_photo_id`
3. Poll `GET /v2/photo_avatar/{id}` until `status=completed`

- Ali: `352f7fe68c6a4b63a53a187e3cee21ee`
- Aisha: `cddc5c1478e94d0cb7e7f661a4fae47a`

### Phase 2: `worker/pipeline/heygen.ts` (NEW)
HeyGen Engine IV module with:
- `POST /v2/video/generate` with `talking_photo_id`, `use_avatar_iv_model: true`, `voice.type: 'audio'`
- Poll `GET /v1/video_status.get?video_id={id}` at 5s intervals, 10min timeout
- 3 retries with exponential backoff (5s/10s/20s) for 429/5xx
- Immediate throw on 401/402/403 (no retry)

Submit body:
```typescript
{
  video_inputs: [{
    character: {
      type: 'talking_photo',
      talking_photo_id: presenter.heygenPhotoId,
      talking_style: 'expressive',
      use_avatar_iv_model: true,
      super_resolution: true,
    },
    voice: { type: 'audio', audio_url: audioUrl },
    background: { type: 'color', value: '#FFFFFF' },
  }],
  dimension: { width: 1080, height: 1920 },
}
```

### Phase 3: `worker/presenters.ts` Updates
- Added `heygenPhotoId?: string` to `PresenterConfig` interface
- Hardcoded fallback IDs with env var override: `process.env.HEYGEN_PHOTO_ID_ALI || '352f7...'`
- Changed Ali voice from Daniel to Liam (`elevenlabs:TX3LPaxmHKxFdv7VOQHJ`)

### Phase 4: Provider Dispatcher in `worker/scene-processor.ts`
```typescript
const PRESENTER_PROVIDER = (process.env.PRESENTER_PROVIDER || 'heygen').toLowerCase();

async function generatePresenterVideo(presenter, audioUrl) {
  if (PRESENTER_PROVIDER === 'heygen') {
    try {
      const result = await generateHeyGen({ talkingPhotoId: presenter.heygenPhotoId, audioUrl });
      return { ...result, provider: 'heygen' };
    } catch (err) {
      if ([401, 402, 403].includes(err.statusCode)) throw err; // no fallback
      return omniFallback(presenter, audioUrl); // auto-fallback on 429/5xx
    }
  }
  return omniFallback(presenter, audioUrl);
}
```

### Phase 5: VPS Deployment
```bash
# Env vars added to /opt/a47-video-worker/.env
HEYGEN_API_KEY=<key>
HEYGEN_PHOTO_ID_ALI=352f7fe68c6a4b63a53a187e3cee21ee
HEYGEN_PHOTO_ID_AISHA=cddc5c1478e94d0cb7e7f661a4fae47a
PRESENTER_PROVIDER=heygen
```
Updated Supabase `presenters` table: `thumbnail_url` → new portrait URLs in `video_gen_A47` bucket, Ali `default_voice` → Liam.

## Issues Encountered & Fixes

### 1. VPS `run-logger.ts` missing `provider` field
**Symptom**: Build error on VPS — `provider` not in `I2VLog` interface.
**Fix**: Uploaded local `run-logger.ts` with updated interface.

### 2. VPS `sheets-logger.ts` missing optional fields
**Symptom**: Build error — `frameAnalysisInputTokens`/`frameAnalysisOutputTokens` not in `BrollLog`.
**Fix**: Added optional fields to BrollLog clips interface via sed on VPS.

### 3. Frontend showing old presenter photos
**Symptom**: Dashboard wizard showed old portraits after migration.
**Root cause**: Frontend loads thumbnails from Supabase `presenters` table `thumbnail_url`, not from worker's `presenters.ts`.
**Fix**: Uploaded portraits to `video_gen_A47` bucket and updated DB rows via REST API.

### 4. Dual-bucket architecture
**Symptom**: Portraits in `A47` bucket but not visible to frontend/worker.
**Root cause**: Worker uses `SUPABASE_BUCKET=video_gen_A47`. Frontend `presenters` table points to `video_gen_A47`.
**Fix**: Uploaded portraits to both buckets. Updated `thumbnail_url` in DB to point to `video_gen_A47` paths.

### 5. PM2 stuck in "stopping" state
**Symptom**: `pm2 restart` hung with 120s kill timeout.
**Fix**: `pm2 delete a47-video-worker && pm2 start ecosystem.config.js`

### 6. HeyGen photo ID field mismatch
**Symptom**: `talking_photo.list` returns `id` field, NOT `talking_photo_id`.
**Fix**: Fallback in code: `photos[0].talking_photo_id || photos[0].id`

## Rollback Plan

Revert to OmniHuman without code changes:
```bash
# On VPS
sed -i 's/PRESENTER_PROVIDER=heygen/PRESENTER_PROVIDER=omnihuman/' /opt/a47-video-worker/.env
pm2 restart a47-video-worker
```
Takes ~10 seconds. OmniHuman fallback code remains intact.

## Prevention Strategies

1. **Type-check before VPS deploy**: Run `tsc --noEmit` locally with VPS-equivalent config before uploading files
2. **Document data sources**: Frontend `presenters` table vs worker `presenters.ts` are separate data sources — update both on presenter changes
3. **Dual-bucket sync**: When uploading presenter assets, always upload to both `A47` and `video_gen_A47` buckets
4. **PM2 restart pattern**: Use `pm2 delete + pm2 start` instead of `pm2 restart` for major file changes
5. **API field adapter**: Use fallback accessors for third-party API responses (e.g., `photo.talking_photo_id || photo.id`)

## Metrics Comparison

| Metric | OmniHuman 1.5 | HeyGen Engine IV |
|--------|---------------|-----------------|
| Cost | $0.12/sec ($7.20/min) | $0.10/sec ($6.00/min) |
| Speed | ~251s | ~72s (3.5x faster) |
| Resolution | 960x960 | 1080x1920 |
| Concurrency | 1 max | Multiple |
| Cost for 14s clip | $1.68 | $1.40 (17% savings) |

## Files Changed

| File | Change | Purpose |
|------|--------|---------|
| `worker/pipeline/heygen.ts` | NEW | HeyGen Engine IV client (submit/poll/retry) |
| `worker/scene-processor.ts` | MODIFIED | Provider dispatcher + OmniHuman fallback |
| `worker/presenters.ts` | MODIFIED | `heygenPhotoId` field, Ali voice → Liam |
| `worker/run-logger.ts` | MODIFIED | `provider` field in I2VLog |
| VPS `.env` | MODIFIED | HEYGEN_API_KEY, photo IDs, PRESENTER_PROVIDER |
| Supabase `presenters` table | MODIFIED | thumbnail_url, default_voice |

## Verification

- [x] `PRESENTER_PROVIDER=heygen` generates via HeyGen Engine IV
- [x] HeyGen failure auto-falls back to OmniHuman (429/5xx)
- [x] 401/402/403 fails immediately (no fallback)
- [x] Scene logs record correct `provider` and `model` fields
- [x] Parallel scenes both use HeyGen (no concurrency bottleneck)
- [x] Full 3-scene video renders end-to-end with HeyGen
- [x] Frontend shows updated presenter thumbnails
- [x] Google Sheets logging works with provider field
