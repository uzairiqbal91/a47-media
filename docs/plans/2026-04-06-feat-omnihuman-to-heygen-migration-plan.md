---
title: "feat: Migrate presenter I2V from OmniHuman to HeyGen Engine IV"
type: feat
status: active
date: 2026-04-06
---

# feat: Migrate Presenter I2V from OmniHuman to HeyGen Engine IV

## Overview

Replace BytePlus OmniHuman 1.5 with HeyGen Engine IV as the primary talking-head generator in the video worker pipeline. HeyGen is 3.5x faster (72s vs 251s), 17% cheaper ($6/min vs $7.20/min), outputs native 1080x1920 (vs 960x960), and removes the 1-concurrent-request bottleneck. OmniHuman stays as fallback during transition.

**Brainstorm**: `docs/brainstorms/2026-04-06-omnihuman-to-heygen-migration-brainstorm.md`
**Comparison doc**: `docs/solutions/integration-issues/heygen-omnihuman-presenter-avatar-api-comparison.md`

## Problem Statement

OmniHuman has three critical limitations:
1. **1 concurrent request** — blocks the entire pipeline when multiple scenes need I2V
2. **~251s generation** — slowest step in the pipeline by far
3. **960x960 square output** — requires normalization to 720x1280, wastes the portrait framing

HeyGen Engine IV eliminates all three while being cheaper.

## Proposed Solution

### Architecture

```
scene-processor.ts:454
       │
       ▼
generatePresenterVideo()  ← NEW dispatcher function
       │
       ├── PRESENTER_PROVIDER=heygen (default)
       │   └── generateHeyGen()  ← worker/pipeline/heygen.ts (NEW)
       │       ├── Success → return { taskId, videoUrl, elapsedMs }
       │       └── Failure (retryable) → fallback to generateOmniHuman()
       │
       └── PRESENTER_PROVIDER=omnihuman
           └── generateOmniHuman()  ← existing, unchanged
```

### Key Design Decisions

1. **Provider abstraction**: Shared `PresenterVideoResult` interface, dispatcher function handles fallback
2. **Pre-uploaded talking photos**: IDs stored in `presenters.ts`, no per-job upload latency
3. **Keep our TTS**: Pass audio URL to HeyGen via `voice: { type: 'audio', audio_url }`
4. **Keep `replaceAudio()`**: Safety net — even though HeyGen uses our audio, keep the FFmpeg pass to guarantee clean TTS. Remove later after quality verification.
5. **Keep 720x1280 normalize target**: Changing to 1080p cascades into Remotion, B-roll, and file sizes — defer to a separate PR
6. **Error classification**: 401/402 = fail immediately (config/billing), 429/5xx/timeout = retry then fallback

---

## Implementation Phases

### Phase 0: Regenerate Presenter Portraits (Pre-Requisite)

Both Ali and Aisha portraits need fresh Gemini-generated versions optimized for HeyGen Engine IV.

**Current state:**
- Ali: `portrait-gemini-v2.png` — AI-generated via Gemini 3 Pro Image (good quality, but may benefit from HeyGen-optimized prompt)
- Aisha: `portrait.png` — source unclear, no version suffix, likely older quality

**HeyGen talking photo best practices:**
- High-resolution (1024x1024+), front-facing, neutral expression
- Clear face with good lighting, minimal occlusion
- No extreme angles, no heavy shadows
- Clean background (solid color or simple)

**Steps:**
1. Update `generate-ali-portrait.py` prompt to optimize for HeyGen (clear face, front-facing, good lighting, simple background)
2. Generate new Ali portrait → `portrait-gemini-v3.png`
3. Create equivalent script/prompt for Aisha → `portrait-gemini-v1.png`
4. Upload both to Supabase at existing paths:
   - `A47/Ali/portrait-gemini-v3.png` (update `presenters.ts` URL)
   - `A47/Aisha/portrait-gemini-v1.png` (update `presenters.ts` URL)
5. Visually verify both portraits before proceeding

---

### Phase 1: Upload Portraits to HeyGen (One-Time Setup)

Upload the regenerated Ali and Aisha portraits to HeyGen, record the `talking_photo_id` values.

**Steps:**
1. Download the new portraits from Supabase
2. Upload each to HeyGen via `POST https://upload.heygen.com/v1/talking_photo` with raw binary body
3. Record the returned `talking_photo_id` values
4. Run a quick test generation with each portrait + a sample audio clip to verify lip sync quality

**Gotcha**: Upload uses raw binary body with `Content-Type: image/png`, NOT FormData. The endpoint is deprecated but working.
**Gotcha**: `talking_photo.list` returns `id` field, NOT `talking_photo_id` — use fallback: `photos[0].talking_photo_id || photos[0].id`

---

### Phase 2: Create `worker/pipeline/heygen.ts`

**New file**: `worker/pipeline/heygen.ts` (~150 lines)

```typescript
// worker/pipeline/heygen.ts
import { logger } from '../logger.js';

const HEYGEN_API_BASE = 'https://api.heygen.com';
const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_TIMEOUT_MS = 600_000; // 10 min (same as OmniHuman)

// ── Types ───────────────────────────────────────────────────────────

export interface HeyGenParams {
  talkingPhotoId: string;   // Pre-uploaded HeyGen talking photo ID
  audioUrl: string;         // Public URL to TTS WAV/MP3
  width?: number;           // Default 1080
  height?: number;          // Default 1920
}

export interface HeyGenResult {
  taskId: string;           // HeyGen video_id
  videoUrl: string;
  elapsedMs: number;
}

// ── Main function ───────────────────────────────────────────────────

export async function generateHeyGen(
  params: HeyGenParams,
  options?: { maxRetries?: number; pollIntervalMs?: number; timeoutMs?: number },
): Promise<HeyGenResult> {
  const apiKey = process.env.HEYGEN_API_KEY;
  if (!apiKey) throw new Error('HEYGEN_API_KEY not set');

  const maxRetries = options?.maxRetries ?? 3;
  const pollInterval = options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const timeout = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  // Submit
  const start = Date.now();
  const videoId = await submitVideo(apiKey, params);
  logger.info({ videoId }, 'HeyGen video submitted');

  // Poll
  const videoUrl = await pollStatus(apiKey, videoId, pollInterval, timeout);
  const elapsedMs = Date.now() - start;
  logger.info({ videoId, elapsedMs }, 'HeyGen video completed');

  return { taskId: videoId, videoUrl, elapsedMs };
}
```

**Submit request body** (Engine IV):
```typescript
{
  video_inputs: [{
    character: {
      type: 'talking_photo',
      talking_photo_id: params.talkingPhotoId,
      talking_style: 'expressive',
      use_avatar_iv_model: true,
      super_resolution: true,
    },
    voice: {
      type: 'audio',
      audio_url: params.audioUrl,
    },
    background: {
      type: 'color',
      value: '#FFFFFF',
    },
  }],
  dimension: { width: params.width ?? 1080, height: params.height ?? 1920 },
}
```

**Polling**: `GET /v1/video_status.get?video_id={id}`, 5s interval, 10min timeout, log every 30s.

**Retry logic**: 3 retries with exponential backoff (5s/10s/20s) for 429 and 5xx. **No retry** for 401/402/403 (immediate throw).

**No concurrency mutex needed** — HeyGen supports multiple concurrent requests.

---

### Phase 3: Add `heygenPhotoId` to Presenter Config

**File**: `worker/presenters.ts`

```typescript
export interface PresenterConfig {
  name: string;
  voice: string;
  portraitUrl: string;
  videoPromptBase: string;
  negativePrompt: string;
  heygenPhotoId?: string;  // ← NEW: pre-uploaded HeyGen talking photo ID
}

export const PRESENTERS: Record<'ali' | 'aisha', PresenterConfig> = {
  ali: {
    // ... existing fields ...
    heygenPhotoId: '<ali-talking-photo-id>',  // ← from Phase 1
  },
  aisha: {
    // ... existing fields ...
    heygenPhotoId: '<aisha-talking-photo-id>',  // ← from Phase 1
  },
};
```

Also update `getPresenterFromPayload()` to pass through `heygenPhotoId` from the hardcoded config (line 65 already looks up by slug).

---

### Phase 4: Create Provider Dispatcher in `scene-processor.ts`

**File**: `worker/scene-processor.ts`

**4a. Add imports and constant:**

```typescript
import { generateHeyGen } from './pipeline/heygen.js';
// existing: import { generateOmniHuman } from './pipeline/omnihuman.js';

const PRESENTER_PROVIDER = (process.env.PRESENTER_PROVIDER || 'heygen').toLowerCase();
const I2V_MODEL = PRESENTER_PROVIDER === 'heygen' ? 'heygen-engine-iv' : 'omnihuman-1.5';
```

**4b. Replace the direct `generateOmniHuman()` call** at line 454:

```typescript
// 4+5. I2V + B-roll clip acquisition in parallel
const [i2vResult, clipResult] = await Promise.all([
  generatePresenterVideo(presenter, supabaseOnCamUrl),
  acquireSceneClips(/* ... unchanged ... */),
]);
```

**4c. New dispatcher function** (add near top of file or extract to a helper):

```typescript
interface PresenterVideoResult {
  taskId: string;
  videoUrl: string;
  elapsedMs: number;
  provider: 'heygen' | 'omnihuman';
}

async function generatePresenterVideo(
  presenter: PresenterConfig,
  audioUrl: string,
): Promise<PresenterVideoResult> {
  const provider = PRESENTER_PROVIDER;

  // ── HeyGen primary ──
  if (provider === 'heygen') {
    if (!presenter.heygenPhotoId) {
      logger.warn('No heygenPhotoId for presenter, falling back to OmniHuman');
      return omniFallback(presenter, audioUrl);
    }

    try {
      const result = await generateHeyGen({
        talkingPhotoId: presenter.heygenPhotoId,
        audioUrl,
      });
      return { ...result, provider: 'heygen' };
    } catch (err: any) {
      // Non-retryable errors: don't waste time on fallback
      if (err.statusCode === 401 || err.statusCode === 402 || err.statusCode === 403) {
        throw err;
      }
      logger.warn({ err: err.message }, 'HeyGen failed, falling back to OmniHuman');
      return omniFallback(presenter, audioUrl);
    }
  }

  // ── OmniHuman primary ──
  return omniFallback(presenter, audioUrl);
}

async function omniFallback(
  presenter: PresenterConfig,
  audioUrl: string,
): Promise<PresenterVideoResult> {
  const result = await generateOmniHuman({
    imageUrl: presenter.portraitUrl,
    audioUrl,
    resolution: 720,
  });
  return { ...result, provider: 'omnihuman' };
}
```

**4d. Update scene log** (line 475):

```typescript
sceneLog.i2v = {
  model: i2vResult.provider === 'heygen' ? 'heygen-engine-iv' : 'omnihuman-1.5',
  provider: i2vResult.provider,  // NEW
  // ... rest unchanged
};
```

---

### Phase 5: VPS Deployment

1. **Set env vars** on VPS (PM2 ecosystem or `.env`):
   ```bash
   HEYGEN_API_KEY=<key>
   PRESENTER_PROVIDER=heygen
   ```

2. **Build and deploy**:
   ```bash
   npm run build && cp worker/remotion/components/*.tsx dist/remotion/components/ && cp worker/remotion/*.tsx dist/remotion/ && pm2 restart a47-video-worker
   ```

3. **Verify** with a single test job before switching all traffic.

---

## Acceptance Criteria

### Functional Requirements
- [ ] `PRESENTER_PROVIDER=heygen` generates presenter clips via HeyGen Engine IV
- [ ] `PRESENTER_PROVIDER=omnihuman` generates via OmniHuman (unchanged behavior)
- [ ] HeyGen failure falls back to OmniHuman automatically (logged)
- [ ] 401/402/403 from HeyGen fails immediately (no fallback)
- [ ] Scene log records correct `provider` and `model` fields
- [ ] Pre-uploaded talking photo IDs work for both Ali and Aisha

### Non-Functional Requirements
- [ ] HeyGen generation completes in <120s (typical ~72s)
- [ ] No concurrency bottleneck (parallel scenes can both use HeyGen)
- [ ] Pipeline output quality matches or exceeds OmniHuman

### Quality Gates
- [ ] Single test job succeeds with `PRESENTER_PROVIDER=heygen`
- [ ] Fallback test: invalid HeyGen key → OmniHuman produces valid output
- [ ] Full video (3+ scenes) renders correctly end-to-end

---

## Files Changed

| File | Action | Description |
|------|--------|-------------|
| `worker/pipeline/heygen.ts` | **NEW** | HeyGen Engine IV I2V module (~150 lines) |
| `worker/scene-processor.ts` | **EDIT** | Replace direct OmniHuman call with dispatcher + fallback |
| `worker/presenters.ts` | **EDIT** | Add `heygenPhotoId` field to `PresenterConfig` |
| VPS `.env` / PM2 config | **EDIT** | Add `HEYGEN_API_KEY`, `PRESENTER_PROVIDER` |

---

## Storage & File Path Safety

All storage and file paths are **unchanged** by the migration. The swap only affects which external URL the pipeline downloads the I2V video from.

| Step | Path | Change? | Notes |
|------|------|---------|-------|
| TTS audio upload | `runs/{runId}/audio/{prefix}_oncam.wav` → Supabase public URL | **No** | HeyGen downloads from same public URL OmniHuman uses |
| I2V video download | HeyGen CDN URL → `/tmp/{runId}/{prefix}_oncam_raw.mp4` | **URL changes** | Different CDN (HeyGen vs BytePlus), same local path pattern |
| Trim, replaceAudio, normalize | `/tmp/{runId}/{prefix}_oncam_*.mp4` | **No** | All local temp paths identical |
| Final upload | `runs/{runId}/final.mp4` → Supabase | **No** | Same upload path and bucket |
| Presenter portrait | `A47/{name}/portrait-*.png` (Supabase) | **Path updated** | New Gemini v3 filenames, but OmniHuman fallback still uses `portraitUrl` |
| Temp cleanup | `/tmp/{runId}/` deleted after job | **No** | Unchanged cleanup behavior |

**Key safety points:**
- Supabase audio URLs are public (`/object/public/`) — HeyGen can download them (OmniHuman already does)
- HeyGen CDN URLs may expire but we download immediately after poll completion (same as OmniHuman)
- HeyGen output is larger (~3.8MB vs ~2.5MB for 14s) but normalize downscales to 720x1280 — final size comparable
- `talking_photo_id` replaces `imageUrl` for HeyGen calls, but `portraitUrl` stays in config for OmniHuman fallback
- `downloadFile()` utility (from `pipeline/downloader.js`) works with any URL — provider-agnostic

**Missing file note:** `worker/pipeline/downloader.ts` source is not in the local repo (only on VPS compiled). This is a pre-existing condition, not a migration concern.

---

## Scope Clarification

**VPS Worker only** — All changes are in `worker/` on the VPS (`72.62.254.27:3100`, PM2 `a47-video-worker`). The Next.js frontend is untouched.

**Stitching pipeline unaffected** — The I2V swap only changes step 4 (how on-cam clips are generated). Steps 5-9 (B-roll, audio replacement, normalize, concat) and the stitching layer (`server.ts` Phase 3) are unchanged. Normalize handles both 960x960 and 1080x1920 input → 720x1280 output.

**Rollback plan** — Set `PRESENTER_PROVIDER=omnihuman` → `pm2 restart a47-video-worker`. Takes ~10 seconds, no code revert needed.

---

## Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| HeyGen rejects WAV audio | Low | **Critical** | Test with real Supabase WAV URL in Phase 1. Add FFmpeg WAV→MP3 conversion if rejected (~2s). |
| Supabase audio URL not accessible from HeyGen | Low | **Critical** | URLs already public (OmniHuman uses them). Verify in incognito browser. |
| Regenerated portraits don't work well with HeyGen | Medium | **High** | Test each portrait in Phase 1 before proceeding to code. Iterate on prompt if needed. |
| HeyGen API key expires/invalidated | Low | **High** | OmniHuman fallback catches this. Alert on 3+ consecutive HeyGen failures. |
| HeyGen double-bills on timeout+fallback | Medium | Medium | Monitor costs first week. HeyGen likely bills on completion, not submit. |
| PM2 restart mid-poll orphans HeyGen video | Medium | Low | Unlike OmniHuman, orphaned HeyGen tasks don't block future requests. Minor cost leak (~$0.10-1.00). |
| Talking photo ID deleted on HeyGen's side | Very Low | Medium | Fallback catches this. Re-upload portrait if needed. |
| `replaceAudio` masks HeyGen audio quality issues | Low | Low | Kept as safety net. Remove later after A/B comparison. |
| Concurrent frontend + worker HeyGen exhaust rate limit | Low | Medium | Same API key. Monitor. Split keys later if contention observed. |
| VPS deployment breaks running jobs | Medium | Medium | Deploy during low-traffic. Use `pm2 restart --kill-timeout 120000` for graceful drain. |

---

## Future Considerations (NOT in this PR)

- **Remove OmniHuman**: Once HeyGen is stable for 2+ weeks, delete `omnihuman.ts`, `byteplus-signer.ts`, and remove `BYTEPLUS_AK`/`BYTEPLUS_SK` env vars
- **1080p output**: Upgrade normalize target from 720x1280 to 1080x1920 (requires Remotion + B-roll changes)
- **Skip `replaceAudio`**: After verifying HeyGen audio quality matches input TTS
- **Separate API keys**: Worker vs frontend HeyGen keys to isolate rate limits
- **HeyGen webhook**: If HeyGen supports webhooks, replace polling (like BytePlus Seedance)

---

## References

- [HeyGen API Docs](https://docs.heygen.com/reference)
- [HeyGen Engine IV pricing](https://docs.heygen.com/reference/limits): $0.10/sec
- Comparison results: `worker/scripts/compare-heygen-omnihuman.ts`
- Existing HeyGen client: `worker/scripts/heygen-client.ts`
- Known gotchas: `docs/solutions/integration-issues/heygen-omnihuman-presenter-avatar-api-comparison.md`
- HeyGen polling timeout fix: `docs/solutions/ui-bugs/heygen-polling-false-timeout-error.md`
- HeyGen FormData bug: `docs/solutions/logic-errors/heygen-formdata-empty-strings-silent-failure.md`
- HeyGen background type bug: `docs/solutions/integration-issues/heygen-background-type-color-sent-as-video-url.md`
