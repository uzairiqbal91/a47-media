---
title: "VPS Deployment: Stale remotion/ Directory Overwrites Compiled Exports"
problem_type: deployment
component: video-worker
symptom: "Worker crashes with 'SyntaxError: The requested module ./remotion/render.js does not provide an export named renderMasterOverlays' after deployment to VPS"
tags: [vps, remotion, build-system, module-exports, deployment-gotcha]
related_services: [video-worker, remotion, tsc, pm2]
severity: critical
solved_date: "2026-03-01"
---

# VPS Deployment: Stale remotion/ Directory Overwrites Compiled Exports

## Symptom

After deploying to VPS with the standard command:

```bash
npm run build && cp -r remotion dist/ && pm2 restart a47-video-worker
```

The worker crashes immediately on startup with:

```
SyntaxError: The requested module './remotion/render.js' does not provide an export named 'renderMasterOverlays'
    at ModuleJob._instantiate (node:internal/modules/esm/module_job:213:21)
    at ModuleJob.run (node:internal/modules/esm/module_job:320:5)
    at ModuleLoader.import (node:internal/modules/esm/loader:606:24)
```

PM2 shows the process as `online` but it cannot handle any jobs.

## Step-by-Step Investigation

**1. Check dist/remotion/render.js exports:**

```bash
grep -n "export" /opt/a47-video-worker/dist/remotion/render.js
# Expected: 3 exports (renderOverlays, renderTextCards, renderMasterOverlays)
# Found: 1 export (renderOverlays only)
wc -l /opt/a47-video-worker/dist/remotion/render.js
# Expected: ~198 lines
# Found: 63 lines
```

**2. Verify source has all 3 functions:**

```bash
grep "export.*function" /opt/a47-video-worker/worker/remotion/render.ts
# ✅ renderOverlays, renderTextCards, renderMasterOverlays — all present (297 lines)
```

**3. Rebuild without copy step and check:**

```bash
cd /opt/a47-video-worker && npm run build
grep -n "export" dist/remotion/render.js
# ✅ All 3 exports present (198 lines) — tsc compiled correctly
```

**4. Identify the culprit — `cp -r remotion dist/`:**

```bash
ls /opt/a47-video-worker/remotion/
# Found: OverlayComposition.tsx, TextOverlay.tsx, render.ts — OLD code!
# This is a STALE root-level directory from the OverlayComposition era
```

The VPS had TWO `remotion/` directories:
- `/opt/a47-video-worker/remotion/` — **STALE**, old OverlayComposition code (only `renderOverlays`)
- `/opt/a47-video-worker/worker/remotion/` — **CURRENT**, MasterComposition code (all 3 render functions)
- `/opt/a47-video-worker/dist/remotion/` — `tsc` output (correct after build, overwritten by copy)

## Root Cause

**Category:** Build/deployment path collision from stale directory.

The deploy command `cp -r remotion dist/` copied from the stale root-level `remotion/` directory (which contained old code with only `renderOverlays`), overwriting the correctly compiled `dist/remotion/render.js` that had all 3 exports.

The root `remotion/` directory was a leftover from an earlier iteration of the overlay system (OverlayComposition) before the MasterComposition rewrite. It was never cleaned up.

**Timeline:**
1. `npm run build` (tsc) → correctly compiles `worker/remotion/render.ts` → `dist/remotion/render.js` with 3 exports
2. `cp -r remotion dist/` → copies stale root `remotion/render.js` (1 export) over the correct `dist/remotion/render.js`
3. `pm2 restart` → worker tries to import `renderMasterOverlays` from the overwritten file → crash

## Working Solution

**Replace the deploy command:**

```bash
# BEFORE (broken — copies stale root-level remotion/)
npm run build && cp -r remotion dist/ && pm2 restart a47-video-worker

# AFTER (correct — only copy .tsx sources Remotion needs for bundling)
npm run build \
  && cp worker/remotion/components/*.tsx dist/remotion/components/ \
  && cp worker/remotion/*.tsx dist/remotion/ \
  && pm2 restart a47-video-worker
```

**Why .tsx files are needed in dist/:** Remotion's `bundle()` function reads `.tsx` source files at render time (it runs webpack internally). The compiled `.js` files are used by Node.js for the server and pipeline logic, while `.tsx` files are used by Remotion's bundler for the React overlay compositions.

**Also: delete the stale directory:**

```bash
rm -rf /opt/a47-video-worker/remotion
```

## Bonus: DataCard Dim Overlay Enhancement

During this deployment, we also added a soft black background overlay to the `DataCard` component (`worker/remotion/components/DataCard.tsx`) for better text readability against varying video backgrounds.

```typescript
const DIM_LEAD_FRAMES = 6;   // Dim starts before card content
const DIM_FADE_DURATION = 10; // Smooth fade in/out
const DIM_OPACITY = 0.45;     // Dark enough for contrast, light enough to see video

const dimStart = startFrame - DIM_LEAD_FRAMES;

const dimOpacity = interpolate(
  frame,
  [dimStart, dimStart + DIM_FADE_DURATION, endFrame - DIM_FADE_DURATION, endFrame],
  [0, DIM_OPACITY, DIM_OPACITY, 0],
  { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
);

return (
  <>
    <AbsoluteFill style={{ backgroundColor: `rgba(0, 0, 0, ${dimOpacity})` }} />
    <AbsoluteFill style={{ opacity: envelope }}>
      {/* card content */}
    </AbsoluteFill>
  </>
);
```

Visual sequence: dim fades in 6 frames before number appears → number counts up with bouncy spring → label slides in → both dim and card fade out together.

## Prevention Strategies

### Immediate (Applied)
- Deleted stale `/opt/a47-video-worker/remotion/` directory
- Fixed deploy command to explicitly copy from `worker/remotion/`

### Post-Deploy Smoke Test
After every deploy, verify the compiled exports:

```bash
# Quick check after build + restart
grep -c "export" /opt/a47-video-worker/dist/remotion/render.js
# Expected: 3 (renderOverlays, renderTextCards, renderMasterOverlays)

# Verify no stale root remotion directory
[ -d /opt/a47-video-worker/remotion ] && echo "WARNING: stale remotion/ exists" || echo "OK"
```

### Never Do This
- Do not use `cp -r remotion dist/` without specifying the full source path
- Do not assume relative paths are unambiguous on VPS — always use `worker/remotion/` explicitly
- Do not skip post-deploy verification when modifying Remotion components

## Monitoring Suggestions

- **PM2 error logs after restart**: Check `pm2 logs a47-video-worker --lines 10 --nostream` for `SyntaxError` or `does not provide an export` within 5 seconds of restart
- **Export count check**: Automated post-deploy script should verify `grep -c "export" dist/remotion/render.js` equals expected count
- **Stale directory detection**: Alert if `/opt/a47-video-worker/remotion/` directory reappears

## Key Lesson

When a project has both source `.ts/.tsx` files and compiled `.js` output in overlapping directory structures, any `cp -r` command that targets the output directory can silently overwrite compiled files with stale source or old compiled versions. Always use explicit, fully-qualified paths and validate the output after copy operations.

The pattern of needing BOTH compiled `.js` (for Node.js runtime) AND source `.tsx` (for Remotion bundling) in the same `dist/` directory is inherently fragile. The `tsc` build produces the `.js` files correctly, but the manual copy step for `.tsx` sources must be carefully scoped to avoid overwriting.

## Related Documentation

- [FFmpeg -shortest flag unreliable](../runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md) — another silent failure in the video pipeline
- [A/V sync drift fix](../integration-issues/av-sync-drift-ffmpeg-whisper-timing.md) — timing orchestrator and MasterComposition caption system
- [Horizontal B-Roll blur background in Remotion](../architecture-decisions/broll-horizontal-clips-blur-background-segments.md) — MasterComposition segments architecture
- [BytePlus OmniHuman 429 timeout mismatch](../integration-issues/byteplus-omnihuman-429-client-timeout-mismatch.md) — another VPS video worker issue
