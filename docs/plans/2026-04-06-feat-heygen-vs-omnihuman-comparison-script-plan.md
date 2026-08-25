---
title: HeyGen vs OmniHuman Comparison Script
type: feat
status: completed
date: 2026-04-06
---

# HeyGen vs OmniHuman Comparison Script

## Overview

Build a standalone Node.js script that sends the same photo + audio to both HeyGen Photo Avatar (Engine III + IV) and OmniHuman (BytePlus CV API), producing side-by-side video outputs with structured timing metrics. Goal: decide whether HeyGen can replace OmniHuman for presenter video quality (lip sync, realism, speed).

## Brainstorm Reference

`docs/brainstorms/2026-04-06-heygen-vs-omnihuman-comparison-brainstorm.md`

## Technical Approach

### Architecture

Sequential execution model (simplest, safest given OmniHuman's 1-concurrent-max constraint):

```
Preflight checks → Upload assets → HeyGen runs (6) → OmniHuman runs (3) → Summary report
```

All 9 runs execute sequentially. Total estimated time: 30-90 minutes.

### Key Design Decisions

1. **Sequential, not parallel** — OmniHuman allows only 1 concurrent task. Running HeyGen first (6 runs), then OmniHuman (3 runs) avoids any contention.
2. **Single `talking_photo_id`** — Upload photo to HeyGen once, reuse across all 6 HeyGen runs.
3. **Public Supabase URLs** — Upload test assets to the existing `ai_videos` public bucket. URLs don't expire.
4. **Fail-forward** — If a run fails, log the error and continue to the next run. Averages computed from successful runs only.
5. **15-minute poll timeout** — HeyGen: 200 attempts × 5s = ~16 min. OmniHuman: 200 attempts × 5s = ~16 min. Both well above observed maximums.

## Implementation Phases

### Phase 1: Script Scaffolding

**File:** `worker/scripts/compare-heygen-omnihuman.ts`

```
Usage: npx tsx worker/scripts/compare-heygen-omnihuman.ts

Env vars required:
  HEYGEN_API_KEY        - HeyGen API key
  BYTEPLUS_AK           - BytePlus access key (for OmniHuman)
  BYTEPLUS_SK           - BytePlus secret key (for OmniHuman)
  TEST_IMAGE_URL        - Public URL of presenter photo (or local path)
  TEST_AUDIO_URL        - Public URL of TTS audio (or local path)

Optional:
  SUPABASE_URL          - For uploading local files (uses existing bucket)
  SUPABASE_SERVICE_ROLE_KEY
```

**Tasks:**
- [x] Create `worker/scripts/compare-heygen-omnihuman.ts` mirroring `test-omnihuman.ts` structure
- [x] Add preflight validation: check all env vars, verify HeyGen API key (GET account), ping OmniHuman VPS
- [x] Create `comparison-results/` output directory (auto-create if missing)
- [x] Define timing interface:

```typescript
// worker/scripts/compare-heygen-omnihuman.ts
interface RunResult {
  runId: string;           // e.g., "heygen-engine4-run2"
  provider: 'heygen' | 'omnihuman';
  engine?: 'III' | 'IV';
  style?: 'expressive' | 'stable';
  submitMs: number;        // Time to submit job
  pollMs: number;          // Time polling until completion
  downloadMs: number;      // Time to download video
  totalMs: number;         // End-to-end wall clock
  success: boolean;
  errorMessage?: string;
  videoPath?: string;      // Local path to downloaded video
  videoSizeBytes?: number;
  resolution?: string;     // e.g., "1080x1920"
  duration?: number;       // Video duration in seconds
  fps?: number;
}
```

### Phase 2: HeyGen Integration

**New file:** `worker/scripts/heygen-client.ts` (standalone, no codebase deps)

**Tasks:**
- [x] Implement `createTalkingPhoto(apiKey, photoUrl)` → returns `talking_photo_id`
  - `POST https://api.heygen.com/v2/photo_avatar/talking_photo`
  - Header: `x-api-key: <key>`
- [x] Implement `generateHeyGenVideo(apiKey, talkingPhotoId, audioUrl, options)` → returns `video_id`
  - `POST https://api.heygen.com/v2/video/generate`
  - Request body per brainstorm (talking_photo type, audio voice, `use_avatar_iv_model` flag)
  - Options: `engine` (III/IV via `use_avatar_iv_model`), `talkingStyle` (stable/expressive), `dimensions`
- [x] Implement `pollHeyGenStatus(apiKey, videoId, maxWaitMs)` → returns `{ status, videoUrl, thumbnailUrl }`
  - `GET https://api.heygen.com/v1/video_status.get?video_id=<id>`
  - Poll every 5 seconds, max 15 minutes
  - Handle statuses: `pending`, `processing`, `completed`, `failed`
  - Log elapsed time every 30 seconds
- [x] Implement `downloadVideo(url, outputPath)` → downloads and saves

**HeyGen request body reference:**

```typescript
// Engine III (use_avatar_iv_model: false)
{
  video_inputs: [{
    character: {
      type: 'talking_photo',
      talking_photo_id: '<id>',
      talking_style: 'expressive',
      use_avatar_iv_model: false,
    },
    voice: {
      type: 'audio',
      audio_url: '<public_url>',
    },
    background: { type: 'color', value: '#FFFFFF' },
  }],
  dimension: { width: 1080, height: 1920 },
}

// Engine IV (use_avatar_iv_model: true, super_resolution: true)
{
  video_inputs: [{
    character: {
      type: 'talking_photo',
      talking_photo_id: '<id>',
      talking_style: 'expressive',
      use_avatar_iv_model: true,
      super_resolution: true,
    },
    voice: {
      type: 'audio',
      audio_url: '<public_url>',
    },
    background: { type: 'color', value: '#FFFFFF' },
  }],
  dimension: { width: 1080, height: 1920 },
}
```

### Phase 3: OmniHuman Integration

Reuse existing `generateOmniHuman()` from `worker/pipeline/omnihuman.ts`.

**Tasks:**
- [x] Import and wrap `generateOmniHuman()` with timing instrumentation
- [x] Run 3 sequential iterations with same photo + audio
- [x] Download each result video to `comparison-results/`

### Phase 4: Test Matrix & Orchestration

**Test configs (9 total runs):**

| # | Provider | Engine | Style | Run |
|---|----------|--------|-------|-----|
| 1-3 | HeyGen | III | expressive | 1-3 |
| 4-6 | HeyGen | IV | expressive | 1-3 |
| 7-9 | OmniHuman | — | default | 1-3 |

**Tasks:**
- [x] Implement main loop that iterates configs sequentially
- [x] For each run: submit → poll → download → ffprobe → log `RunResult`
- [x] Use ffprobe (existing pattern from `test-omnihuman.ts`) for resolution, fps, duration
- [x] Handle failures gracefully: log error, mark `success: false`, continue to next run
- [x] Add 10-second delay between HeyGen submissions (avoid rate limits)

### Phase 5: Output & Reporting

**Tasks:**
- [x] Save videos with naming convention: `{provider}-{engine}-run{n}.mp4`
  - Example: `heygen-engine4-run2.mp4`, `omnihuman-run3.mp4`
- [x] Write `comparison-results/timing-summary.json` with all `RunResult[]`
- [x] Print formatted console summary:

```
=== Comparison Summary ===

HeyGen Engine III (3 runs):
  Avg total:    182.3s
  Avg poll:     170.1s
  Success:      3/3
  Cost/min:     $1.00

HeyGen Engine IV (3 runs):
  Avg total:    245.7s
  Avg poll:     231.4s
  Success:      3/3
  Cost/min:     $6.00

OmniHuman (3 runs):
  Avg total:    95.2s
  Avg poll:     82.0s
  Success:      3/3
  Cost/min:     ~$0.12 (VPS flat rate)

Videos saved to: comparison-results/
Review videos side-by-side to evaluate lip sync and realism.
```

- [x] Include per-run breakdown in JSON for detailed analysis

## Acceptance Criteria

- [x] Script runs end-to-end with `npx tsx worker/scripts/compare-heygen-omnihuman.ts`
- [x] Preflight validates all env vars and API connectivity before starting
- [x] All videos downloaded to `comparison-results/` with correct naming (tested with 1 run per config)
- [x] `timing-summary.json` contains structured metrics for all runs
- [x] Console output shows aggregated comparison table
- [x] Failed runs don't abort the script — logged and skipped (verified: talking_photo_id bug failed gracefully)
- [x] No changes to existing codebase files (standalone script + new heygen-client + logger shim)

## Results (Apr 6, 2026)

**Decision: HeyGen Engine IV selected.** 17% cheaper ($6/min vs $7.20/min), 3.5x faster (72s vs 251s), higher resolution (1080x1920 vs 960x960), no concurrency limit. See `docs/solutions/integration-issues/heygen-omnihuman-presenter-avatar-api-comparison.md`.

## File Manifest

| File | Action | Purpose |
|------|--------|---------|
| `worker/scripts/compare-heygen-omnihuman.ts` | Create | Main comparison script |
| `worker/scripts/heygen-client.ts` | Create | Standalone HeyGen API client |
| `comparison-results/` | Auto-created | Output directory (gitignored) |

## Dependencies & Risks

**Dependencies:**
- HeyGen API key with credits ($20 budget for test runs)
- OmniHuman VPS running at `72.62.254.27`
- Test photo (clear frontal face, JPEG/PNG) and TTS audio (WAV, 30-60s)
- `ffprobe` installed on the machine running the script

**Risks:**
- HeyGen Engine IV may require specific subscription tier → fallback to Engine III only
- OmniHuman VPS may be busy/down → retry or skip OmniHuman runs
- HeyGen rate limits on rapid sequential submissions → 10s delay between runs

## Learnings Applied

From existing solution docs:
- **Polling timeout**: 200 attempts × 5s = ~16 min (learned from `heygen-polling-false-timeout-error.md`)
- **Background type**: Use discriminated union for HeyGen payloads (learned from `heygen-background-type-color-sent-as-video-url.md`)
- **SSRF not needed**: Standalone script downloads directly, no browser/CSP concerns
- **OmniHuman auth**: Uses HMAC-signed BytePlus requests via `byteplus-signer.ts` (BYTEPLUS_AK + BYTEPLUS_SK)

## Cost Estimate

| Config | Runs | Duration | Unit Cost | Total |
|--------|------|----------|-----------|-------|
| HeyGen Engine III | 3 | 30s each | $0.0167/s | $1.50 |
| HeyGen Engine IV | 3 | 30s each | $0.10/s | $9.00 |
| OmniHuman | 3 | 30s each | $0.12/s | $10.80 |
| **Total** | | | | **~$21.30** |

## References

- Brainstorm: `docs/brainstorms/2026-04-06-heygen-vs-omnihuman-comparison-brainstorm.md`
- Existing template: `worker/scripts/test-omnihuman.ts`
- OmniHuman client: `worker/pipeline/omnihuman.ts`
- HeyGen API docs: https://docs.heygen.com/reference/create-an-avatar-video-v2
- HeyGen status endpoint: https://docs.heygen.com/reference/video-status
- HeyGen Avatar IV guide: https://help.heygen.com/en/articles/11269603-heygen-avatar-iv-complete-guide
- Solution: `docs/solutions/ui-bugs/heygen-polling-false-timeout-error.md`
- Solution: `docs/solutions/integration-issues/heygen-background-type-color-sent-as-video-url.md`
