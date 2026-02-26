---
title: "feat: Replace wan2.6-i2v with OmniHuman 1.5 for Lip Sync"
type: feat
status: active
date: 2026-02-25
brainstorm: docs/brainstorms/2026-02-25-lip-sync-model-upgrade-brainstorm.md
---

# Replace wan2.6-i2v with OmniHuman 1.5 for Lip Sync

## Overview

Replace the DashScope `wan2.6-i2v` image-to-video model with BytePlus **OmniHuman 1.5** for on-cam presenter clips in presenter mode. OmniHuman is purpose-built for audio-driven talking head generation with 96% lip sync accuracy (vs wan2.6-i2v's inconsistent ~70% with >1s drift).

This is a surgical swap of one pipeline step — same inputs (portrait image + TTS audio), same outputs (video clip), better lip sync.

## Problem Statement

The current `wan2.6-i2v` model generates on-cam presenter clips where lip movements are baked into the video frames. The lip sync quality is poor:
- >1s drift by end of clips
- Inconsistent direction (sometimes audio ahead, sometimes behind)
- No way to fix in post-processing — the visual mouth movements are already wrong

The pipeline currently discards the I2V-generated audio and replaces it with clean TTS, but this only fixes audio quality, not visual sync.

## Proposed Solution

Replace `generateI2V()` with `generateOmniHuman()` — a new pipeline module that calls the BytePlus Vision AI API. The rest of the pipeline (TTS, audio split, b-roll acquisition, normalization, concat) is unchanged.

## Technical Approach

### BytePlus OmniHuman 1.5 API

**Base URL**: `https://cv.byteplusapi.com/`

**Authentication**: HMAC-SHA256 signing with Access Key (AK) / Secret Key (SK) — standard BytePlus V4 signature. No Node.js SDK provided; must implement raw HTTP with signature.

**Endpoints** (all POST to same base URL with query params):

| Action | Query Params | Purpose |
|--------|-------------|---------|
| Submit task | `?Action=CVSubmitTask&Version=2024-06-06` | Create video generation job |
| Poll result | `?Action=CVGetResult&Version=2024-06-06` | Check status + get video URL |
| Cancel task | `?Action=CVCancelTask&Version=2024-06-06` | Cancel in-progress job |

**Required Headers**: `Service: cv`, `Region: ap-singapore-1`, plus HMAC auth headers.

**Submit Request Body**:
```json
{
  "req_key": "realman_avatar_picture_omni15_cv",
  "image_url": "<presenter composite URL>",
  "audio_url": "<TTS on-cam audio URL>",
  "output_resolution": 720
}
```

**Poll Response** (success code `10000`):
```json
{
  "code": 10000,
  "data": {
    "task_id": "...",
    "status": "done",
    "video_url": "..."
  }
}
```

**Pricing**: $0.12/sec ($0.36 per 3s clip, ~$1.80 per 5-scene video)
**Concurrency**: 1 concurrent request

### Architecture Change

```
BEFORE (scene-processor.ts lines 294-301):
  generateI2V(client, poller, {
    prompt, negativePrompt, imgUrl, audioUrl, duration
  })
  ↓ DashScopeClient → submitTask → TaskPoller → videoUrl

AFTER:
  generateOmniHuman(omniClient, {
    imageUrl, audioUrl, resolution: 720
  })
  ↓ BytePlusClient → CVSubmitTask → poll CVGetResult → videoUrl
```

Both return `{ taskId, videoUrl, elapsedMs }` — the call site in `scene-processor.ts` barely changes.

### Files Changed

```
worker/pipeline/
  omnihuman.ts          (NEW)  — OmniHuman API client + generateOmniHuman()
  byteplus-signer.ts    (NEW)  — HMAC-SHA256 V4 request signing for BytePlus
  i2v.ts                (KEEP) — Keep on VPS as reference, no longer imported

worker/
  scene-processor.ts    (EDIT) — Swap import + call site in processPresenterScene()
  run-logger.ts         (EDIT) — Update I2VLog type to reflect OmniHuman fields
  sheets-logger.ts      (EDIT) — Update cost constant ($0.12/sec)
  types.ts              (NO CHANGE)

.env (VPS):
  BYTEPLUS_AK           (NEW)  — BytePlus Access Key
  BYTEPLUS_SK           (NEW)  — BytePlus Secret Key
```

### Implementation Phases

#### Phase 1: BytePlus Client + Signing (New Files)

**`worker/pipeline/byteplus-signer.ts`**

Implement BytePlus V4 HMAC-SHA256 request signing. This generates the `Authorization` header from AK/SK + request metadata.

```typescript
// Interface
export function signRequest(options: {
  method: 'POST';
  url: string;
  headers: Record<string, string>;
  body: string;
  ak: string;
  sk: string;
  service: string;
  region: string;
}): Record<string, string>;
// Returns headers with Authorization, X-Date, X-Content-Sha256
```

BytePlus uses the same V4 signing as Volcengine (ByteDance's cloud). The algorithm:
1. Create canonical request (method + path + query + headers + body hash)
2. Create string to sign (algorithm + date + credential scope + canonical request hash)
3. Derive signing key (HMAC chain: SK → date → region → service → request)
4. Compute signature (HMAC of string to sign with derived key)

**`worker/pipeline/omnihuman.ts`**

```typescript
export interface OmniHumanParams {
  imageUrl: string;   // Presenter composite (public Supabase URL)
  audioUrl: string;   // TTS on-cam audio (public Supabase URL)
  resolution?: number; // 720 (default) or 1080
}

export interface OmniHumanResult {
  taskId: string;
  videoUrl: string;
  elapsedMs: number;
}

export async function generateOmniHuman(
  params: OmniHumanParams,
  options?: { maxRetries?: number; pollIntervalMs?: number }
): Promise<OmniHumanResult>;
```

Internal flow:
1. Build request body with `req_key: "realman_avatar_picture_omni15_cv"`
2. Sign request with `byteplus-signer`
3. POST to `CVSubmitTask` → extract `task_id`
4. Poll `CVGetResult` every 5s until `code: 10000` or timeout (180s)
5. On failure: retry once (per brainstorm decision), then throw
6. Return `{ taskId, videoUrl, elapsedMs }`

**Concurrency guard**: Since BytePlus allows only 1 concurrent request, add a simple async mutex (promise-based lock) so parallel scenes queue instead of getting 429s.

#### Phase 2: Pipeline Integration (Edits)

**`worker/scene-processor.ts`** — Minimal changes:

```typescript
// BEFORE (line 10)
import { generateI2V } from './pipeline/i2v.js';

// AFTER
import { generateOmniHuman } from './pipeline/omnihuman.js';
```

```typescript
// BEFORE (lines 294-301 in processPresenterScene)
const [i2vResult, clipResult] = await Promise.all([
  generateI2V(client, poller, {
    prompt: scene.videoPrompt,
    negativePrompt: presenter.negativePrompt,
    imgUrl: presenter.portraitUrl,
    audioUrl: supabaseOnCamUrl,
    duration: effectiveOnCamSec,
  }),
  acquireSceneClips(/* ... */),
]);

// AFTER
const [i2vResult, clipResult] = await Promise.all([
  generateOmniHuman({
    imageUrl: presenter.portraitUrl,
    audioUrl: supabaseOnCamUrl,
    resolution: 720,
  }),
  acquireSceneClips(/* ... */),
]);
```

Note: `scene.videoPrompt` and `presenter.negativePrompt` are dropped — OmniHuman doesn't use text prompts for basic talking head generation (it infers expression from audio). This simplifies the interface.

**`worker/run-logger.ts`** — Update `I2VLog`:

```typescript
// BEFORE
export interface I2VLog {
  model: string;
  prompt: string;
  negativePrompt: string;
  portraitUrl: string;
  audioUrl: string;
  resolution: string;
  durationSec: number;
  taskId: string;
  videoUrl: string;
  elapsedMs: number;
}

// AFTER
export interface I2VLog {
  model: string;           // 'omnihuman-1.5'
  portraitUrl: string;
  audioUrl: string;
  resolution: number;      // 720 or 1080
  durationSec: number;
  taskId: string;
  videoUrl: string;
  elapsedMs: number;
  // Removed: prompt, negativePrompt (OmniHuman doesn't use them)
}
```

**`worker/sheets-logger.ts`** — Update cost constant:

```typescript
// BEFORE
const PRICE_I2V_PER_SEC_720P = 0.10;   // wan2.6-i2v at 720P

// AFTER
const PRICE_I2V_PER_SEC_720P = 0.12;   // OmniHuman 1.5 at 720P
```

**`worker/scene-processor.ts`** — Update log assignment (lines 314-325):

```typescript
// BEFORE
sceneLog.i2v = {
  model: I2V_MODEL,
  prompt: scene.videoPrompt,
  negativePrompt: presenter.negativePrompt,
  portraitUrl: presenter.portraitUrl,
  audioUrl: supabaseOnCamUrl,
  resolution: '720P',
  durationSec: effectiveOnCamSec,
  taskId: i2vResult.taskId,
  videoUrl: i2vResult.videoUrl,
  elapsedMs: i2vResult.elapsedMs,
};

// AFTER
sceneLog.i2v = {
  model: 'omnihuman-1.5',
  portraitUrl: presenter.portraitUrl,
  audioUrl: supabaseOnCamUrl,
  resolution: 720,
  durationSec: effectiveOnCamSec,
  taskId: i2vResult.taskId,
  videoUrl: i2vResult.videoUrl,
  elapsedMs: i2vResult.elapsedMs,
};
```

#### Phase 3: Benchmark Test + Audio Decision

Before deploying to production, run a manual test to answer the two open questions:

1. **Latency**: Call OmniHuman with a 3s audio clip and measure wall time
2. **Audio quality**: Download the OmniHuman video and probe for audio track. Compare to original TTS. Decide whether to keep `replaceAudio()` step or remove it.

Create a test script:

**`worker/scripts/test-omnihuman.ts`** (temporary, not deployed):
```typescript
// 1. Upload test audio to Supabase (3s TTS clip)
// 2. Call generateOmniHuman({ imageUrl: presenterComposite, audioUrl: testAudio })
// 3. Log: elapsed time, video duration, has audio track, audio sample rate
// 4. Download video, probe with ffprobe
// 5. Compare embedded audio vs original TTS
```

#### Phase 4: Deploy to VPS

1. Add `BYTEPLUS_AK` and `BYTEPLUS_SK` to VPS `.env`
2. Build: `npm run build && cp -r worker/remotion dist/`
3. Deploy: `pm2 restart a47-video-worker`
4. Run one production video to verify end-to-end

## Edge Cases & Mitigations

| Edge Case | Mitigation |
|-----------|-----------|
| BytePlus API down/timeout | Retry once after 5s wait. If both fail, scene fails with clear error logged. |
| Audio URL not accessible from BytePlus | Supabase URLs are already public (used by DashScope today). No change needed. |
| OmniHuman generates wrong duration | Keep existing `trimToExactDuration()` logic (lines 337-341). |
| Concurrency limit hit (parallel scenes) | Async mutex in `omnihuman.ts` — scenes queue for the lock. |
| HMAC signature expiry during long polls | Re-sign each poll request (signing is per-request, not session). |
| OmniHuman's audio track quality unknown | Keep `replaceAudio()` step by default. Remove only if Phase 3 benchmark proves audio is clean. |
| Cost tracking breaks | Update `sheets-logger.ts` constant in same deploy. |
| videoPrompt field now unused | Remove from `I2VLog`. Script expander still generates it (harmless), can clean up later. |

## Acceptance Criteria

- [ ] OmniHuman 1.5 generates on-cam clips with visibly improved lip sync vs wan2.6-i2v
- [ ] Pipeline produces complete videos end-to-end with OmniHuman (no regressions)
- [ ] Cost tracking in Google Sheets reflects $0.12/sec pricing
- [ ] Run logs show `model: 'omnihuman-1.5'` in i2v section
- [ ] Retry logic handles transient failures (4% failure rate)
- [ ] Concurrency guard prevents parallel BytePlus calls
- [ ] No changes to voiceover or kinetic modes (they don't use I2V)

## Dependencies & Risks

### Dependencies
- BytePlus account with OmniHuman 1.5 activated and AK/SK credentials
- Presenter composite images must be accessible via public URL (already the case)
- TTS audio must be accessible via public URL (already uploaded to Supabase)

### Risks
| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|-----------|
| OmniHuman latency exceeds current I2V | Medium | Medium | Phase 3 benchmark before full deploy. If >90s for 3s clip, reconsider. |
| BytePlus V4 signing is complex to implement | Low | Low | Well-documented; same as Volcengine/AWS V4. |
| Concurrency limit of 1 bottlenecks multi-scene videos | Medium | Low | Scenes already process sequentially in the main loop. Mutex is safety net. |
| OmniHuman quality varies per generation | Low | Low | Retry once handles the ~4% failure rate. |

## References & Research

### Internal
- Current I2V call site: [scene-processor.ts:294-312](worker/scene-processor.ts#L294-L312)
- I2V log type: [run-logger.ts:52-63](worker/run-logger.ts#L52-L63)
- Cost constants: [sheets-logger.ts:10](worker/sheets-logger.ts#L10)
- A/V sync learnings: [av-sync-drift-ffmpeg-whisper-timing.md](docs/solutions/integration-issues/av-sync-drift-ffmpeg-whisper-timing.md)
- FFmpeg -shortest gotcha: [ffmpeg-shortest-flag-unreliable-video-duration.md](docs/solutions/runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md)

### External
- BytePlus OmniHuman 1.5 overview: https://docs.byteplus.com/en/docs/byteplus-vision/omnihuman1_5overview
- BytePlus API (OmniHuman 1.0 reference, same pattern): https://docs.byteplus.com/en/docs/byteplus-vision/BytePlus_OmniHuman-1_API_Document-BP
- Video generation step: https://docs.byteplus.com/en/docs/byteplus-vision/omnihuman-video_generation
- BytePlus SDK instructions: https://docs.byteplus.com/en/docs/byteplus-vision/SDK-Usage-instructions
- OmniHuman review (96% lip sync accuracy): https://evolink.ai/blog/omnihuman-1-5-review-bytedance-ai-avatar-generator-ultimate-guide
- AI avatar model comparison 2026: https://www.teamday.ai/blog/best-ai-avatar-models-2026/
- Brainstorm: [2026-02-25-lip-sync-model-upgrade-brainstorm.md](docs/brainstorms/2026-02-25-lip-sync-model-upgrade-brainstorm.md)

### Key Institutional Learnings Applied
- **Always `replaceAudio()` BEFORE `normalizeVideo()`** — I2V models generate bad synth audio
- **Never rely on FFmpeg `-shortest`** — use explicit `-t` trim
- **Probe-verify after duration-affecting ops** — tolerance-based (>0.1s)
- **Delete dead code** — remove wan2.6-i2v references after migration is confirmed working
