---
title: "Remotion Bundle Cache Public Dir Mismatch — staticFile() Resolves to Wrong Directory"
category: integration-issues
component: worker/remotion
symptoms:
  - "404 error: The requested path (/tmp/remotion-webpack-bundle-XXXX/public/seg_*.mp4) could not be found"
  - "Video generation fails at Remotion render stage when bundle cache is enabled"
  - "Asset files copied to .public-stable/render-{uuid}/ are not found by Remotion's staticFile()"
root_cause: "Bundle cache creates webpack bundle at /tmp/remotion-webpack-bundle-XXXX/ at startup. Per-render video assets were copied to the original publicDir (.public-stable/), but Remotion's staticFile() resolves relative to {bundleLocation}/public/, not the original publicDir."
severity: high
date_solved: 2026-03-06
tags: [remotion, bundle-cache, staticFile, video-worker, webpack, asset-resolution]
related_files:
  - worker/remotion/render.ts
  - worker/remotion/bundle-cache.ts
related_docs:
  - docs/solutions/build-errors/remotion-deployment-stale-source-overwrite.md
  - docs/solutions/runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md
  - docs/plans/2026-03-06-feat-video-pipeline-speed-and-alibaba-cloud-migration-plan.md
---

# Remotion Bundle Cache Public Dir Mismatch

## Problem

After implementing Remotion bundle caching (Phase 1.1 of video pipeline speed optimization), video generation failed at the Remotion render stage:

```
Received a status code of 404 while downloading file
http://localhost:3000/public/seg_e50d9213_0_s1_hook_oncam_norm.mp4.

The response body was:
{"statusCode":404,"message":"The requested path
(/tmp/remotion-webpack-bundle-uTWgDG/public/seg_e50d9213_0_s1_hook_oncam_norm.mp4)
could not be found"}
```

All scene processing (TTS, OmniHuman I2V, B-roll acquisition, FFmpeg) completed successfully. The failure occurred only when Remotion tried to render the final video with overlays.

## Root Cause

**Mismatch between where files are copied and where Remotion looks for them.**

When Remotion's `bundle()` is called, it:
1. Takes a `publicDir` parameter (e.g., `.public-stable/`)
2. Copies the contents of `publicDir` into `{bundleLocation}/public/` at bundle-time
3. Serves all `staticFile()` calls from `{bundleLocation}/public/`

The bundle cache optimization called `bundle()` once at startup and cached the `bundleLocation`. But per-render video files were still being copied to the original `publicDir` (`.public-stable/render-{uuid}/`), which is **outside** the cached bundle's `public/` directory.

```
Timeline:
1. Startup: bundle({ publicDir: '.public-stable/' }) → /tmp/remotion-webpack-bundle-XXXX/
   Remotion copies .public-stable/* → /tmp/.../public/

2. Render: copyFileSync(video, '.public-stable/render-abc/video.mp4')
   ← File goes HERE (wrong!)

3. staticFile('render-abc/video.mp4')
   → Looks in /tmp/.../public/render-abc/video.mp4
   ← File is NOT here → 404!
```

## Solution

### Step 1: Expose Bundle's Public Directory

Added `getBundlePublicDir()` to `bundle-cache.ts`:

```typescript
export async function getBundlePublicDir(): Promise<string> {
  const bundleLoc = await getCachedBundle();
  return path.join(bundleLoc, 'public');
}
```

### Step 2: Route Files Into Bundle's Public Directory

Updated all 3 render functions in `render.ts` to copy files into the bundle's own `public/` dir:

```typescript
// Before (broken):
const publicDir = BUNDLE_CACHE_ENABLED
  ? path.join(getStablePublicDir(), `render-${renderId}`)
  : path.resolve(..., '.public-tmp');

// After (fixed):
const basePublicDir = BUNDLE_CACHE_ENABLED
  ? await getBundlePublicDir()
  : path.resolve(..., '.public-tmp');
const publicDir = BUNDLE_CACHE_ENABLED
  ? path.join(basePublicDir, `render-${renderId}`)
  : basePublicDir;
```

### Step 3: Update staticFile() References

For `renderMasterOverlays` (segment clips), prefix filenames with the subdirectory:

```typescript
const staticPrefix = BUNDLE_CACHE_ENABLED ? `render-${renderId}/` : '';
return { ...seg, clipPath: `${staticPrefix}${filename}` };
```

For `renderOverlays` and `renderTextCards` (single video):

```typescript
const videoFile = `source-video-${renderId}.mp4`;
copyFileSync(config.videoSrc, path.join(publicDir, videoFile));
const videoFilename = BUNDLE_CACHE_ENABLED ? `render-${renderId}/${videoFile}` : videoFile;
```

## Key Insight

Remotion's `publicDir` parameter to `bundle()` is a **build-time input**, not a runtime asset directory. After bundling, the original `publicDir` is irrelevant — all runtime file operations must target `{bundleLocation}/public/`. This distinction only matters when caching bundles; without caching, each render gets its own fresh bundle where `publicDir` and `{bundleLocation}/public/` are effectively the same.

## Key Invariants

1. **After `bundle()` completes, Remotion owns the public directory.** Files MUST be written to `{bundleLocation}/public/`, NOT the original source publicDir.
2. **`staticFile(path)` resolves to `{bundleLocation}/public/{path}`.** If you want `staticFile()` to find your file, it must be at that exact location.
3. **Per-render UUID subdirectories** prevent file collisions between parallel renders in the shared bundle public dir.

## Prevention

- When implementing caching for any build tool (Remotion, webpack, Vite), always verify where the **runtime** asset directory is vs the **build-time** source directory
- Add logging that shows the actual path where files are copied: `logger.info({ publicDir, bundleLocation }, 'Copying assets')`
- The `ENABLE_BUNDLE_CACHE=false` feature flag disables caching entirely, reverting to per-render bundling (original behavior) as a quick rollback
