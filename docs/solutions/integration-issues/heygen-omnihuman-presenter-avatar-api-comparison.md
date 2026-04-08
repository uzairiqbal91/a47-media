---
title: HeyGen Photo Avatar vs OmniHuman Comparison — API Pricing, Speed, Quality
date: 2026-04-06
category: integration-issues
tags:
  - heygen
  - omnihuman
  - byteplus
  - video-generation
  - photo-avatar
  - cost-analysis
  - provider-comparison
affected_components:
  - worker/scripts/compare-heygen-omnihuman.ts
  - worker/scripts/heygen-client.ts
  - worker/pipeline/omnihuman.ts
severity: informational
status: documented
---

# HeyGen Photo Avatar vs OmniHuman — Comparison Results

## Problem

Needed to evaluate whether HeyGen Photo Avatar could replace OmniHuman (BytePlus CV API) for presenter video generation. Key concerns: lip sync quality, realism, speed, cost, and concurrency limits.

## Test Setup

- **Image**: AI-generated male podcaster at standing desk (1080x1920 PNG)
- **Audio**: 14-second ElevenLabs TTS clip (Daniel — Steady Broadcaster voice)
- **Script**: `worker/scripts/compare-heygen-omnihuman.ts` — sends same photo + audio to all providers
- **HeyGen client**: `worker/scripts/heygen-client.ts` — standalone, no codebase deps

## Comparison Results (Same Image + Audio, 14s Clip)

| Metric | HeyGen Engine III | HeyGen Engine IV | OmniHuman |
|---|---|---|---|
| **Cost/sec** | $0.0167 | **$0.10** | $0.12 |
| **Cost/min** | $1.00 | **$6.00** | $7.20 |
| **Generation time** | 58s | **72s** | 251s |
| **Output resolution** | 1080x1920 | **1080x1920** | 960x960 |
| **File size** | 1.3MB | **3.8MB** | 2.5MB |
| **FPS** | 25 | 25 | 25 |
| **Max concurrency** | Multiple | **Multiple** | 1 |

**Sources**:
- HeyGen API pricing: https://docs.heygen.com/reference/limits (Pay-As-You-Go rates)
- OmniHuman pricing: https://docs.byteplus.com/en/docs/byteplus-vision/omnihuman1_5overview ($0.12/sec)

## Decision

**HeyGen Engine IV** selected for presenter video generation.

- **17% cheaper** than OmniHuman ($6.00 vs $7.20/min)
- **3.5x faster** (72s vs 251s)
- **Higher resolution** (1080x1920 vs 960x960)
- **No concurrency bottleneck** (OmniHuman limited to 1 concurrent task)

Engine III rejected despite being cheapest ($1/min) — lower quality lip sync not suitable for professional newsroom content.

## Engine III vs Engine IV

- **Engine III**: Basic lip sync to audio. Cheaper ($0.0167/s). Less natural movement.
- **Engine IV**: Analyzes vocal tone, rhythm, emotion. Natural head movements, micro-expressions. `use_avatar_iv_model: true` + `super_resolution: true`. 6x more expensive but significantly better quality.

## API Integration Gotchas

### 1. `talking_photo.list` Returns `id`, Not `talking_photo_id`

The `GET /v1/talking_photo.list` endpoint returns objects with an `id` field, but `POST /v2/video/generate` expects `talking_photo_id` in the request body.

```typescript
// Wrong — returns undefined
talkingPhotoId = photos[0].talking_photo_id;

// Correct — fallback to actual field name
talkingPhotoId = photos[0].talking_photo_id || photos[0].id;
```

### 2. Uploading a Custom Talking Photo

Use the deprecated (but working) upload endpoint with raw binary body:

```typescript
const res = await fetch('https://upload.heygen.com/v1/talking_photo', {
  method: 'POST',
  headers: {
    'x-api-key': apiKey,
    'Content-Type': 'image/png',  // Must match actual image format
  },
  body: imageBuffer,  // Raw binary, NOT FormData
});
// Returns: { data: { talking_photo_id: '...', talking_photo_url: '...' } }
```

### 3. Logger Shim for Local Execution

`worker/pipeline/omnihuman.ts` imports `worker/logger.ts` which only exists on VPS. Created a minimal shim for local script execution:

```typescript
// worker/logger.ts (shim)
export const logger = {
  info: (obj: any, msg?: string) => console.log(msg || '', typeof obj === 'string' ? obj : JSON.stringify(obj)),
  warn: (obj: any, msg?: string) => console.warn(msg || '', typeof obj === 'string' ? obj : JSON.stringify(obj)),
  error: (obj: any, msg?: string) => console.error(msg || '', typeof obj === 'string' ? obj : JSON.stringify(obj)),
  debug: () => {},
};
```

### 4. curl vs Node.js fetch

HeyGen API key works with Node.js `fetch` but fails with `curl` — likely header encoding issue. Always test with Node.js for reliable results.

## Prevention Strategies

1. **Always log raw API responses** when integrating a new endpoint — don't assume field names match documentation
2. **Standalone scripts should have zero codebase deps** — the heygen-client.ts pattern (pure fetch) is correct; omnihuman import pulled in logger dependency
3. **Document API pricing with source links** — OmniHuman was initially mislabeled as "VPS flat rate" when it's actually $0.12/sec API pricing
4. **Upload test assets explicitly** — don't reuse existing account data (wrong talking photo was used on first run)

## File Manifest

| File | Purpose |
|---|---|
| `worker/scripts/compare-heygen-omnihuman.ts` | Main comparison script |
| `worker/scripts/heygen-client.ts` | Standalone HeyGen API client |
| `worker/logger.ts` | Logger shim for local execution |
| `comparison-results/` | Output videos + timing JSON (gitignored) |

## Test Videos

Stored in Supabase `ai_videos` bucket:
- `comparison-test/heygen-engine4.mp4` — HeyGen Engine IV output
- `comparison-test/omnihuman.mp4` — OmniHuman output
- `comparison-test/podcaster.png` — Source image
- `comparison-test/test-10s.wav` — Source audio

## Related Documentation

- Brainstorm: `docs/brainstorms/2026-04-06-heygen-vs-omnihuman-comparison-brainstorm.md`
- Plan: `docs/plans/2026-04-06-feat-heygen-vs-omnihuman-comparison-script-plan.md`
- HeyGen polling timeout: `docs/solutions/ui-bugs/heygen-polling-false-timeout-error.md`
- HeyGen background type: `docs/solutions/integration-issues/heygen-background-type-color-sent-as-video-url.md`
- OmniHuman 429 concurrency: `docs/solutions/integration-issues/byteplus-omnihuman-429-concurrency-limit-timeout.md`
- OmniHuman client timeout: `docs/solutions/integration-issues/byteplus-omnihuman-429-client-timeout-mismatch.md`
