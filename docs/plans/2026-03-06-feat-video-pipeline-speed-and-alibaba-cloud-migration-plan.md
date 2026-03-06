---
title: Video Pipeline Speed Optimization & Alibaba Cloud Migration
type: feat
status: active
date: 2026-03-06
brainstorm: docs/brainstorms/2026-03-02-video-pipeline-speed-and-alibaba-cloud-migration-brainstorm.md
---

# Video Pipeline Speed Optimization & Alibaba Cloud Migration

## Overview

Cut video generation time from **6-8 min → 2.5-4 min** through code optimizations and parallel processing, then migrate the worker from Hostinger VPS to Alibaba Cloud ECS Singapore for lower DashScope latency and future scalability.

Three phases, each deployable independently:
- **Phase 1**: Code quick wins (~3 hr, saves 35-70s)
- **Phase 2**: Parallel scene processing (~3 hr, saves 60-120s)
- **Phase 3**: Alibaba Cloud ECS migration (~4-6 hr, saves 5-15s latency + future-proofs)

## Problem Statement

Current pipeline takes 6-8 minutes for a 45-second, 6-scene presenter video on a 2-core Hostinger VPS. Breakdown:
- **55%** (~4 min): DashScope API wait (TTS, T2I)
- **20%** (~1-2 min): BytePlus OmniHuman wait
- **15%** (~1-2 min): FFmpeg encoding (12-18 passes)
- **10%** (~45s): Remotion webpack bundle + Chromium render

The 25% CPU-bound work (FFmpeg + Remotion) has significant waste: bundle() is called per render (15-30s each), intermediate encodes use production-quality presets, and scenes are processed sequentially even though API calls are I/O-bound.

## Technical Approach

### Architecture

Current pipeline (sequential):
```
Scene 1: TTS → I2V → B-roll → FFmpeg → Remotion
Scene 2: TTS → I2V → B-roll → FFmpeg → Remotion  (waits for Scene 1)
Scene 3: TTS → I2V → B-roll → FFmpeg → Remotion  (waits for Scene 2)
...
Final: xfadeConcat → Upload
```

After Phase 2 (parallel scenes):
```
Scene 1: TTS → I2V ──────→ B-roll → FFmpeg ─┐
Scene 2: TTS → I2V(wait) → B-roll → FFmpeg ─┤ (TTS+B-roll overlap)
Scene 3: TTS → I2V(wait) → B-roll → FFmpeg ─┤
...                                          │
Final: ←─── Remotion(mutex) ← xfadeConcat ←─┘
```

OmniHuman (I2V) stays serialized (1 concurrent API limit per account). But TTS, B-roll downloads, T2I, and FFmpeg encode steps overlap across scenes.

### Implementation Phases

---

## Phase 1: Code Quick Wins

**Goal**: Eliminate wasted CPU cycles. **Target**: 6-8 min → 4.5-5.5 min.

### 1.1 Cache Remotion Bundle at Startup (saves 15-30s per render)

**Problem**: `bundle()` is called inside every render function. Remotion docs explicitly state this is an anti-pattern: "call `bundle()` once in a Node.js context and reuse it for the lifetime of the server."

**Key discovery from SpecFlow analysis**: `bundle()` bakes `publicDir` contents at bundle-time. Current code copies per-render video files into `.public-tmp` BEFORE calling `bundle()`. With a cached bundle, we need to copy assets into the bundle's output directory AFTER bundling, not before.

**Solution**: Create `worker/remotion/bundle-cache.ts`:

```typescript
// worker/remotion/bundle-cache.ts
import path from 'path';
import { mkdirSync, existsSync } from 'fs';
import { bundle } from '@remotion/bundler';

let cachedBundleLocation: string | null = null;
let bundlePromise: Promise<string> | null = null;

// Stable public dir persists between renders
const STABLE_PUBLIC_DIR = path.resolve(
  decodeURIComponent(path.dirname(new URL(import.meta.url).pathname)),
  '.public-stable',
);

export function getPublicDir(): string {
  if (!existsSync(STABLE_PUBLIC_DIR)) {
    mkdirSync(STABLE_PUBLIC_DIR, { recursive: true });
  }
  return STABLE_PUBLIC_DIR;
}

export async function getCachedBundle(): Promise<string> {
  if (cachedBundleLocation) return cachedBundleLocation;
  if (bundlePromise) return bundlePromise;  // Prevent concurrent bundle() calls

  bundlePromise = (async () => {
    const entryPoint = path.resolve(
      decodeURIComponent(path.dirname(new URL(import.meta.url).pathname)),
      'index.tsx',
    );
    if (!existsSync(STABLE_PUBLIC_DIR)) mkdirSync(STABLE_PUBLIC_DIR, { recursive: true });

    const start = Date.now();
    const loc = await bundle({
      entryPoint,
      publicDir: STABLE_PUBLIC_DIR,
      enableCaching: true,
      webpackOverride: (config) => ({
        ...config,
        resolve: {
          ...config.resolve,
          extensionAlias: {
            '.js': ['.tsx', '.ts', '.jsx', '.js'],
            '.mjs': ['.mts', '.mjs'],
            ...config.resolve?.extensionAlias,
          },
        },
      }),
    });
    logger.info({ elapsed: `${((Date.now() - start) / 1000).toFixed(1)}s` }, 'Remotion bundle cached');
    return loc;
  })();

  cachedBundleLocation = await bundlePromise;
  bundlePromise = null;
  return cachedBundleLocation;
}

export async function warmupBundle(): Promise<void> {
  await getCachedBundle();
}
```

**Changes to `worker/remotion/render.ts`**:
- Remove all `bundle()` calls from `renderOverlays()`, `renderTextCards()`, `renderMasterOverlays()`
- Replace with `const bundleLocation = await getCachedBundle()`
- Copy per-render video files into `getPublicDir()` BEFORE `selectComposition()`
- Clean up per-render files from public dir AFTER render completes
- Use unique filenames with `crypto.randomUUID()` suffix to prevent collision

**Changes to `worker/server.ts`**:
- Call `warmupBundle()` at server startup (pre-warm, non-blocking)

**Feature flag**: `ENABLE_BUNDLE_CACHE=true` (env var, default true)

### 1.2 Ultrafast Preset for Intermediate Encodes (saves 10-20s)

**Which encodes are intermediate** (get re-encoded downstream):
- `normalizeVideo()` in `video.ts` — consumed by `concatCopy()`
- `normalizeOnly()` in `clip-acquirer.ts` — consumed by `concatCopy()`
- `trimToExactDuration()` in `video.ts` — consumed by `replaceAudio()` or `concatCopy()`
- `darkenVideo()` in `video.ts` — consumed by Remotion

**Which encodes are FINAL** (user-facing, keep quality):
- `renderMedia()` in Remotion — keep `crf: 18` (Remotion controls preset)
- `xfadeConcat()` in `video.ts` — keep `crf: 18, preset: fast` (final output)
- `kenBurns()` in `video.ts` — keep current settings (output goes directly into final)

**Changes to `worker/pipeline/video.ts`**:

```typescript
// Add at top of file
const INTERMEDIATE_PRESET = process.env.USE_ULTRAFAST_PRESET !== 'false' ? 'ultrafast' : 'fast';
const INTERMEDIATE_CRF = process.env.USE_ULTRAFAST_PRESET !== 'false' ? '23' : '18';

// In normalizeVideo():
'-preset', INTERMEDIATE_PRESET, '-crf', INTERMEDIATE_CRF,

// In trimToExactDuration():
'-preset', INTERMEDIATE_PRESET, '-crf', INTERMEDIATE_CRF,

// In darkenVideo():
'-preset', INTERMEDIATE_PRESET, '-crf', INTERMEDIATE_CRF,
```

**Changes to `worker/pipeline/clip-acquirer.ts`**:
```typescript
// In normalizeOnly():
'-preset', process.env.USE_ULTRAFAST_PRESET !== 'false' ? 'ultrafast' : 'fast',
```

**Feature flag**: `USE_ULTRAFAST_PRESET=true` (env var, default true)

### 1.3 Conditional Normalization (saves 10-20s)

**Problem**: `normalizeVideo()` runs on every clip, even if already 720x1280 30fps libx264.

**Key insight from SpecFlow**: Must check resolution AND fps AND codec AND pixel format, not just resolution. `concatCopy` uses `-c copy` which requires identical parameters.

**Changes to `worker/pipeline/video.ts`** — add `isAlreadyNormalized()`:

```typescript
async function isAlreadyNormalized(filePath: string): Promise<boolean> {
  const info = await probe(filePath);
  const video = info.streams?.find(s => s.codec_type === 'video');
  const audio = info.streams?.find(s => s.codec_type === 'audio');
  if (!video) return false;

  return (
    video.width === 720 &&
    video.height === 1280 &&
    video.codec_name === 'h264' &&
    video.pix_fmt === 'yuv420p' &&
    Math.abs(parseFloat(video.r_frame_rate?.split('/').reduce((a, b) => a / b) || '0') - 30) < 1 &&
    audio?.codec_name === 'aac' &&
    parseInt(audio?.sample_rate || '0') === 44100
  );
}

export async function normalizeVideo(input: string, output: string): Promise<string> {
  if (process.env.SKIP_REDUNDANT_NORMALIZE !== 'false' && await isAlreadyNormalized(input)) {
    await copyFile(input, output);
    return output;
  }
  // ... existing normalization logic
}
```

**Feature flag**: `SKIP_REDUNDANT_NORMALIZE=true` (env var, default true)

### 1.4 Smart Trim with Stream Copy (saves 5-15s)

**Key insight from SpecFlow**: Stream copy trims to nearest keyframe, which can introduce drift. Only safe when drift is very small AND the output feeds into a re-encode step (not `concatCopy`).

**Approach**: Use stream copy ONLY for `trimToExactDuration()` calls where output goes to `replaceAudio()` (which re-encodes). NOT for trims feeding `concatCopy()`.

**Changes to `worker/pipeline/video.ts`**:

```typescript
export async function trimToExactDuration(
  input: string, output: string, targetDuration: number,
  options?: { allowStreamCopy?: boolean }
): Promise<string> {
  const info = await probe(input);
  const actualDuration = parseFloat(info.format?.duration || '0');
  const drift = actualDuration - targetDuration;

  if (drift <= 0.1) {
    await copyFile(input, output);  // Close enough, skip trim
    return output;
  }

  const useStreamCopy = options?.allowStreamCopy && drift < 0.5;

  const args = ['-i', input, '-t', String(targetDuration)];
  if (useStreamCopy) {
    args.push('-c', 'copy');
  } else {
    args.push('-c:v', 'libx264', '-preset', INTERMEDIATE_PRESET, '-crf', INTERMEDIATE_CRF,
              '-c:a', 'aac', '-b:a', '192k');
  }
  args.push('-y', output);
  await execFFmpeg(args);
  return output;
}
```

Call sites:
- `scene-processor.ts:382` (I2V trim before replaceAudio): `{ allowStreamCopy: true }`
- `scene-processor.ts:411` (B-roll trim before replaceAudio): `{ allowStreamCopy: true }`
- Any trim before `concatCopy()`: `{ allowStreamCopy: false }` (or omit option)

**Feature flag**: `ENABLE_SMART_TRIM=true` (env var, default true)

### 1.5 Remove Double Normalization (saves 2-4s)

**The duplication**: `normalizeOnly()` runs in `clip-acquirer.ts` during B-roll acquisition, then `normalizeVideo()` runs again in `scene-processor.ts` on the same clips.

**Fix**: In `scene-processor.ts`, skip `normalizeVideo()` for B-roll clips that already passed through `normalizeOnly()`. Add a flag to the returned clip object:

```typescript
// In clip-acquirer.ts — mark clips as pre-normalized
interface AcquiredClip {
  // ... existing fields
  preNormalized?: boolean;  // true if normalizeOnly() was applied
}
```

```typescript
// In scene-processor.ts — skip normalization for pre-normalized clips
if (!clip.preNormalized) {
  await normalizeVideo(clip.path, normalizedPath);
} else {
  await copyFile(clip.path, normalizedPath);
}
```

### Phase 1 Verification Gate

Before proceeding to Phase 2:
1. Generate a test video (same article/presenter as before)
2. Record total generation time in Google Sheets logger
3. Verify A/V sync visually (spot check captions on 3 scenes)
4. Compare output file size (should be similar — intermediates are lower quality but final is unchanged)
5. **Target**: ≤ 5.5 min for 6-scene presenter video

---

## Phase 2: Parallel Scene Processing

**Goal**: Overlap I/O-bound API calls across scenes. **Target**: 4.5-5.5 min → 2.5-4 min.

### 2.1 Install Dependencies

```bash
npm install p-queue async-mutex
```

Both are ESM-only — compatible with the existing worker (uses `import.meta.url`).

### 2.2 Create Concurrency Module

```typescript
// worker/concurrency.ts
import PQueue from 'p-queue';
import { Mutex } from 'async-mutex';

// Scene processing: 2 concurrent (TTS + B-roll are I/O-bound)
// Kept at 2 to stay within VPS RAM limits (each scene ~600-1000MB peak)
export const sceneQueue = new PQueue({
  concurrency: parseInt(process.env.SCENE_CONCURRENCY || '2'),
});

// Remotion rendering: 1 at a time (CPU-bound, Chromium headless ~500-1500MB)
export const renderMutex = new Mutex();

// DashScope rate limiter: 4 concurrent (TTS + T2I combined)
export const dashscopeQueue = new PQueue({
  concurrency: parseInt(process.env.DASHSCOPE_CONCURRENCY || '4'),
});

// Log concurrency config at startup
export function logConcurrencyConfig(): void {
  logger.info({
    sceneConcurrency: sceneQueue.concurrency,
    dashscopeConcurrency: dashscopeQueue.concurrency,
    renderMutex: 'exclusive (1)',
    omnihumanMutex: 'exclusive (1)',
  }, 'Concurrency configuration');
}
```

### 2.3 Fix Per-Render Public Directory (from scale.md)

**Critical prerequisite**: The Remotion `.public-tmp` directory is shared. Even with a mutex serializing `renderMedia()`, the `copyFileSync` → `bundle()` → `renderMedia()` → `rmSync` sequence has a race window.

**Fix**: Use per-render UUID directories:

```typescript
// In render.ts — each render gets its own public subdir
import { randomUUID } from 'crypto';

async function withPerRenderPublicDir(
  fn: (publicDir: string) => Promise<string>
): Promise<string> {
  const renderDir = path.join(getPublicDir(), `render-${randomUUID()}`);
  mkdirSync(renderDir, { recursive: true });
  try {
    return await fn(renderDir);
  } finally {
    rmSync(renderDir, { recursive: true, force: true });
  }
}
```

### 2.4 Parallelize Scene Processing in server.ts

**Changes to `worker/server.ts`** — replace the sequential for-loop:

```typescript
// BEFORE (sequential):
for (let i = 0; i < scenes.length; i++) {
  const result = await processScene(scenes[i], { usedClipIds, usedCategories, ... });
  sceneResults.push(result);
}

// AFTER (parallel with ordered results):
import PQueue from 'p-queue';

const sceneQueue = new PQueue({
  concurrency: parseInt(process.env.SCENE_CONCURRENCY || '2'),
});

// Pre-allocate results array to preserve scene order
const sceneResults: ProcessedScene[] = new Array(scenes.length);

// B-roll dedup lock (shared mutable state)
const clipDedup = {
  usedClipIds: new Set<string>(),
  usedCategories: [] as VisualCategory[],
};

// Completion counter for monotonic progress
let completedScenes = 0;

await Promise.all(
  scenes.map((scene, i) =>
    sceneQueue.add(async () => {
      progressReporter.update(`Scene ${i + 1}/${scenes.length}: ${scene.id}`, {
        progress: 10 + Math.round(completedScenes * progressPerScene),
      });

      const result = await processScene(scene, {
        usedClipIds: clipDedup.usedClipIds,
        usedCategories: clipDedup.usedCategories,
        // ... other params
      });

      // Assign by index to preserve order
      sceneResults[i] = result;
      completedScenes++;

      progressReporter.update(`Scene ${i + 1}/${scenes.length} complete`, {
        progress: 10 + Math.round(completedScenes * progressPerScene),
      });
    })
  )
);
```

**B-roll dedup note**: With concurrency 2, there's a small race window where two scenes read `usedClipIds` before either writes. This is acceptable — worst case is one duplicate B-roll clip across adjacent scenes. A mutex around dedup would serialize the clip-acquisition step, defeating parallelism. The trade-off (occasional duplicate vs. full parallelism) favors parallelism.

### 2.5 Wrap Remotion Renders with Mutex

**Changes to `worker/remotion/render.ts`**:

```typescript
import { renderMutex } from '../concurrency.js';

export async function renderMasterOverlays(config, outputPath, onProgress) {
  return renderMutex.runExclusive(async () => {
    // ... existing render logic with per-render public dir
  });
}

// Same for renderOverlays() and renderTextCards()
```

### 2.6 Progress Reporting Fix

**Problem**: With parallel scenes, progress % could jump backward.

**Solution**: Use completion counter (shown in 2.4 above). Progress only increases when `completedScenes` increments. Scenes running in parallel don't report individual sub-progress — only completion.

### Phase 2 Verification Gate

Before proceeding to Phase 3:
1. Generate 3 test videos (presenter, voiceover, kinetic modes)
2. **A/V sync check**: Run whisper.cpp on output, compare word timestamps to TTS timestamps
3. **Scene order check**: Verify scenes appear in correct sequence (watch the video)
4. **Dedup check**: Verify B-roll clips across scenes are not identical (check run-log.json)
5. **Progress check**: Monitor frontend progress bar — should never decrease
6. **Target**: ≤ 4 min for 6-scene presenter video

---

## Phase 3: Alibaba Cloud ECS Migration

**Goal**: Lower DashScope latency, better CPU, future scalability. **Target**: Same generation time on better infra + ready to scale.

### 3.1 Provision ECS Instance

**Spec**: `ecs.c7.xlarge` (4 vCPU, 8GB), ESSD PL1 80GB, Ubuntu 22.04, Singapore `ap-southeast-1`

**Via Alibaba Cloud Console** (recommended for first-time setup):
1. Log into [Alibaba Cloud Console](https://ecs.console.aliyun.com/)
2. Region: **Singapore (ap-southeast-1)**
3. Create VPC: `a47-video-vpc`, CIDR `172.16.0.0/16`
4. Create vSwitch: `a47-video-vswitch`, CIDR `172.16.0.0/24`, Zone `ap-southeast-1a`
5. Create Security Group: `a47-video-sg` (in the VPC)
6. Create Instance:
   - Instance Type: `ecs.c7.xlarge`
   - Image: Ubuntu 22.04 LTS
   - System Disk: ESSD PL1, 80GB
   - Network: Select VPC + vSwitch
   - Public IP: **None** (we'll use EIP)
   - Security Group: `a47-video-sg`
   - Billing: Pay-As-You-Go (switch to subscription after stable)
   - SSH Key: Create `a47-keypair`, download `.pem`

7. Allocate Elastic IP (EIP):
   - Bandwidth: Pay-By-Traffic
   - Bind to the ECS instance

### 3.2 Security Group Rules

| Rule | Protocol | Port | Source | Description |
|------|----------|------|--------|-------------|
| SSH | TCP | 22 | `YOUR_HOME_IP/32` | SSH access |
| Worker API | TCP | 3100 | `0.0.0.0/0` | Worker API (Bearer token auth) |
| ICMP | ICMP | All | `YOUR_HOME_IP/32` | Ping diagnostics |

**Why open 3100 to 0.0.0.0/0**: Vercel uses dynamic edge IPs. IP-based restriction breaks when Vercel rotates IPs. Defense-in-depth via `VIDEO_WORKER_SECRET` Bearer token (already implemented in worker).

### 3.3 SSH Setup

```bash
# On your Mac:
chmod 400 ~/.ssh/a47-ecs.pem

# Add to ~/.ssh/config:
Host a47-ecs
  HostName <EIP_ADDRESS>
  User root
  IdentityFile ~/.ssh/a47-ecs.pem
  ServerAliveInterval 60

# Connect:
ssh a47-ecs
```

### 3.4 Install Software Stack

```bash
# Update system
apt update && apt upgrade -y

# Node.js 20 LTS
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs

# FFmpeg 6+
add-apt-repository ppa:ubuntuhandbook1/ffmpeg6 -y
apt update && apt install -y ffmpeg

# PM2
npm install -g pm2
pm2 startup  # Run the output command

# whisper.cpp
apt install -y build-essential cmake git
cd /opt
git clone https://github.com/ggml-org/whisper.cpp.git
cd whisper.cpp
make -j$(nproc)
bash models/download-ggml-model.sh base.en
# Verify: ./main --help

# yt-dlp (fallback, primary is GCP proxy)
curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp
chmod a+rx /usr/local/bin/yt-dlp

# Utilities
apt install -y htop curl wget unzip jq
```

### 3.5 Deploy Worker

```bash
# Create app directory
mkdir -p /opt/a47-video-worker
cd /opt/a47-video-worker

# SCP from your Mac:
# scp -r . a47-ecs:/opt/a47-video-worker/

# Install dependencies
npm install

# Build
npm run build

# Copy Remotion components (NEVER cp -r remotion dist/)
cp worker/remotion/components/*.tsx dist/remotion/components/
cp worker/remotion/*.tsx dist/remotion/

# Create .env from Hostinger's .env
# Required vars:
# - DASHSCOPE_API_KEY
# - BYTEPLUS_AK, BYTEPLUS_SK
# - SUPABASE_URL, SUPABASE_SERVICE_KEY
# - OPENROUTER_API_KEY
# - PEXELS_API_KEY
# - GCP_PROXY_URL (http://136.113.202.246:3200)
# - GCP_PROXY_SECRET
# - VIDEO_WORKER_SECRET
# - PORT=3100
# - All ENABLE_* feature flags

# Copy cookies.txt for yt-dlp
# scp a47-ecs:/opt/a47-video-worker/cookies.txt from Hostinger

# Start with PM2
pm2 start dist/server.js --name a47-video-worker
pm2 save

# Setup log rotation
pm2 install pm2-logrotate
pm2 set pm2-logrotate:max_size 50M
pm2 set pm2-logrotate:retain 7
```

### 3.6 Update External References

| What | Where | Old Value | New Value |
|------|-------|-----------|-----------|
| `VIDEO_WORKER_URL` | Vercel env vars | `http://72.62.254.27:3100` | `http://<EIP>:3100` |
| GCP proxy firewall | GCP Console → VPC → Firewall | Source: `72.62.254.27/32` | Source: `72.62.254.27/32,<EIP>/32` |
| n8n webhook config | n8n workflows (if any) | Old IP | New IP |

**What stays unchanged:**
- `FIGMA_API_URL` → stays `http://72.62.254.27:8200` (Figma backend stays on Hostinger)
- Supabase credentials → same
- GCP proxy address → same (`136.113.202.246:3200`)

### 3.7 Cutover Procedure

1. **Drain Hostinger**: Wait for any active jobs to complete
2. **Verify no active OmniHuman tasks**: Check BytePlus dashboard or wait 10 min after last job
3. **Update Vercel env var**: `VIDEO_WORKER_URL` → new EIP
4. **Update GCP proxy firewall**: Add new EIP to allowlist
5. **Redeploy Vercel** to pick up new env vars
6. **Test**: Generate a video from the frontend
7. **Monitor**: Watch PM2 logs on ECS for 24 hours
8. **Keep Hostinger running** (idle) for 1 week as rollback

### 3.8 Rollback Plan

If issues arise after migration:
1. Update Vercel env var `VIDEO_WORKER_URL` back to `http://72.62.254.27:3100`
2. Redeploy Vercel
3. Video generation instantly reverts to Hostinger
4. Investigate ECS issues with no user impact

### 3.9 Cost Estimate

| Item | Monthly Cost |
|------|-------------|
| ECS c7.xlarge (Pay-As-You-Go) | ~$120-137/mo |
| ECS c7.xlarge (1-year subscription) | ~$75-95/mo |
| EIP (bound, pay-by-traffic) | ~$5-10/mo (at 1-5 videos/day) |
| ESSD PL1 80GB | Included in instance |
| **Total (subscription)** | **~$80-105/mo** |
| **vs Hostinger** | **~$15/mo** |

**Note**: Convert to 1-year subscription after 1 week of stable operation to reduce cost by ~30%.

### Phase 3 Verification Gate

1. Generate 3 test videos (same articles as Phase 2 tests)
2. Compare generation times with Hostinger baseline
3. Verify DashScope latency: `curl -o /dev/null -w '%{time_connect}' https://dashscope-intl.aliyuncs.com/` (should be <50ms vs ~200ms from Hostinger)
4. Verify GCP proxy connectivity: test B-roll acquisition
5. Monitor for 24 hours before decommissioning Hostinger

---

## Acceptance Criteria

### Functional Requirements

- [ ] Video generation completes successfully in all 3 modes (presenter, voiceover, kinetic)
- [ ] A/V sync drift ≤ 100ms across all scenes (verified via whisper.cpp timestamps)
- [ ] B-roll clips are not duplicated across adjacent scenes
- [ ] Progress bar on frontend never decreases during generation
- [ ] Scene order in final video matches storyboard order
- [ ] `/health` endpoint returns correct queue/job status

### Non-Functional Requirements

- [ ] Phase 1: Generation time ≤ 5.5 min for 6-scene presenter video
- [ ] Phase 2: Generation time ≤ 4 min for 6-scene presenter video
- [ ] Phase 3: DashScope API latency ≤ 50ms from ECS
- [ ] Peak RAM usage ≤ 6GB on ECS (4 vCPU, 8GB)
- [ ] No data loss during migration (all env vars, cookies, models copied)

### Quality Gates (per phase)

- [ ] TypeScript compiles with zero errors
- [ ] Feature flags allow individual optimization toggle
- [ ] Run-log.json captures timing data for benchmarking
- [ ] At least 3 test videos generated successfully before moving to next phase

## Dependencies & Prerequisites

| Dependency | Status | Phase |
|------------|--------|-------|
| Alibaba Cloud account | Ready (existing DashScope account) | Phase 3 |
| `p-queue` npm package (ESM) | Not installed | Phase 2 |
| `async-mutex` npm package | Not installed | Phase 2 |
| GCP proxy firewall access | Have access via `gcloud` CLI | Phase 3 |
| Vercel env var access | Have access via Vercel dashboard | Phase 3 |

## Risk Analysis & Mitigation

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| A/V sync regression from parallel scenes | Medium | High | Timing-orchestrator unchanged; verify with whisper.cpp after Phase 2 |
| Remotion file collision during parallel renders | High (if not fixed) | High | Per-render UUID public dirs (Phase 2 prerequisite) |
| ECS c7.xlarge cost higher than expected | Low | Medium | Start with Pay-As-You-Go, convert to subscription after stable |
| GCP proxy unreachable from new ECS IP | Low | Medium | Update firewall before cutover; test connectivity first |
| BytePlus OmniHuman orphaned task during migration | Medium | Medium | Drain queue + wait 10 min before switching DNS |
| Bundle cache becomes stale after hot deploy | Low | Low | PM2 restart clears cache; document as constraint |

## Monitoring & Observability

After all phases:
- **Google Sheets logger**: Already captures `elapsedMs` per scene — compare before/after
- **PM2 logs**: Watch for errors, track `Remotion bundle cached` message at startup
- **Health endpoint**: Add `bundleCached: boolean`, `concurrencyConfig`, `uptime` fields
- **Run-log.json**: Already tracks per-scene timing — use for benchmarking

## Feature Flags Summary

| Flag | Default | Phase | What it controls |
|------|---------|-------|-----------------|
| `ENABLE_BUNDLE_CACHE` | `true` | 1 | Remotion bundle caching at startup |
| `USE_ULTRAFAST_PRESET` | `true` | 1 | `-preset ultrafast -crf 23` for intermediates |
| `SKIP_REDUNDANT_NORMALIZE` | `true` | 1 | Skip normalization if already 720x1280/30fps/h264 |
| `ENABLE_SMART_TRIM` | `true` | 1 | Stream copy for small drift (<0.5s) |
| `SCENE_CONCURRENCY` | `2` | 2 | Max concurrent scenes |
| `DASHSCOPE_CONCURRENCY` | `4` | 2 | Max concurrent DashScope API calls |

## References & Research

### Internal References
- Brainstorm: `docs/brainstorms/2026-03-02-video-pipeline-speed-and-alibaba-cloud-migration-brainstorm.md`
- Scale roadmap: `worker/scale.md` (concurrent jobs architecture)
- A/V sync solution: `docs/solutions/integration-issues/av-sync-drift-ffmpeg-whisper-timing.md`
- OmniHuman timeout: `docs/solutions/integration-issues/byteplus-omnihuman-429-client-timeout-mismatch.md`
- Stale deploy: `docs/solutions/build-errors/remotion-deployment-stale-source-overwrite.md`
- FFmpeg duration: `docs/solutions/runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md`
- Memory files: `video-worker.md`, `video-pipeline-performance.md`

### Key File Paths
- `worker/remotion/render.ts` — Bundle caching, render functions
- `worker/pipeline/video.ts` — normalizeVideo, trimToExactDuration, xfadeConcat, kenBurns
- `worker/server.ts` — Scene processing loop (lines ~330-380)
- `worker/scene-processor.ts` — processScene, computeOnCamDuration
- `worker/pipeline/clip-acquirer.ts` — normalizeOnly, B-roll acquisition
- `worker/timing-orchestrator.ts` — A/V sync timeline builder
- `worker/pipeline/omnihuman.ts` — I2V mutex, timeout config

### External References
- [Remotion SSR docs: bundle() once and reuse](https://www.remotion.dev/docs/ssr-node)
- [Remotion bundle() API](https://www.remotion.dev/docs/bundle)
- [p-queue GitHub](https://github.com/sindresorhus/p-queue)
- [async-mutex GitHub](https://github.com/DirtyHairy/async-mutex)
- [Alibaba Cloud ECS c7 family](https://www.alibabacloud.com/help/en/ecs/user-guide/compute-optimized-instance-families)
- [Alibaba Cloud ECS CLI provisioning](https://www.alibabacloud.com/help/en/ecs/developer-reference/create-and-manage-an-ecs-instance-by-using-cli-commands/)
- [FFmpeg x264 preset benchmarks](https://write.corbpie.com/ffmpeg-preset-comparison-x264-2019-encode-speed-and-file-size/)
