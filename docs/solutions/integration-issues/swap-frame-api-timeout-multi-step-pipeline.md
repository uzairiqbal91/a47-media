---
title: "Swap-Frame API Timeout — Seedream 5.0 img2img Pipeline Exceeded Bail-Out"
date: 2026-03-27
category: integration-issues
tags:
  - swap-frame
  - seedream-5-0
  - timeout
  - img2img
  - vercel-serverless
  - byteplus
severity: high
component: src/app/api/ai-videos/swap-frame/route.ts
symptoms:
  - "Step indicator showed 'Image generation failed'"
  - "Error message: 'Request is taking too long. Please try again.'"
  - "45-second bail-out timeout hit before Seedream 5.0 completed frame generation"
root_cause_summary: >
  Timeout values were too tight for the swap-frame pipeline which involves
  client-side frame capture, upload to Supabase, Seedream 5.0 img2img generation
  (slower than text-only), download, and re-upload. Original 45s bail-out and
  20s per-attempt fetch timeout could not accommodate the full multi-step process.
status: fixed
---

# Swap-Frame API Timeout — Multi-Step img2img Pipeline

## Problem

The swap-frame feature generates a corrected first frame for AI video regeneration. After adding reference image support (passing the original video's first frame to Seedream 5.0 for scene-preserving img2img), the API consistently timed out with:

> "Request is taking too long. Please try again."

The UI step indicator showed "Image generation failed" despite the implementation being correct.

## Root Cause

Three timeout layers were too tight for the full pipeline:

| Step | Time (typical) | Time (worst case) |
|------|---------------|-------------------|
| Client frame capture + upload | 2-3s | 5s |
| Seedream 5.0 img2img generation | 15-20s | 30s |
| Retry backoff (3 attempts, 429/5xx) | 0s | 7s |
| Download + re-upload to Supabase | 5-10s | 15s |
| **Total** | **22-33s** | **57s** |

The old timeouts couldn't handle worst-case scenarios:
- `maxDuration = 60` (Vercel platform kill)
- Bail-out at 45s (graceful abort)
- Per-attempt fetch at 20s (too short for img2img)

## Fix

**File**: `src/app/api/ai-videos/swap-frame/route.ts`

### 1. Vercel function timeout: 60s → 120s

```typescript
// Before
export const maxDuration = 60
// After
export const maxDuration = 120
```

### 2. Graceful bail-out: 45s → 90s

```typescript
// Before
if (Date.now() - startTime > 45_000) {
// After
if (Date.now() - startTime > 90_000) {
```

Leaves a 30s margin before the 120s platform limit for proper error response.

### 3. Per-attempt fetch timeout: 20s → 30s

```typescript
// Before
const fetchTimeout = setTimeout(() => fetchController.abort(), 20_000)
// After
const fetchTimeout = setTimeout(() => fetchController.abort(), 30_000)
```

Accommodates Seedream's slower img2img processing with reference images.

## Why It Works

The three timeouts form a layered architecture:
- **30s per fetch**: Sufficient for Seedream img2img without excessive waiting
- **90s bail-out**: Accommodates uploads, retries, and processing with margin
- **120s platform limit**: Absolute upper bound enforced by Vercel

Worst case (30s generation + 7s retries + 15s uploads + 5s overhead = 57s) is well within the 90s bail-out.

## Prevention

- **Timeout budgeting**: When building multi-hop pipelines, calculate worst-case total across all steps before setting timeouts. Leave 20-30% margin.
- **Environment-driven timeouts**: Consider exporting `SEEDREAM_TIMEOUT`, `UPLOAD_TIMEOUT` as env vars for tuning without code changes.
- **Step-level logging**: Log `{ step, duration, timeRemaining }` at each hop to detect tightening margins before users hit failures.

## Related Documentation

- [analyze-video-client-side-frame-capture.md](../integration-issues/analyze-video-client-side-frame-capture.md) — Client-side frame capture via HTML5 video+canvas
- [swap-frame-img2img-dual-prompt-ux-polish.md](../ui-bugs/swap-frame-img2img-dual-prompt-ux-polish.md) — Swap frame UX, dual prompts, inline edit
- [seedream-5-0-size-keyword-ratio-parameter-format.md](../integration-issues/seedream-5-0-size-keyword-ratio-parameter-format.md) — Seedream 5.0 only accepts `size: "2K"`
- [byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md](../integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md) — SSRF allowlist, response paths
- [2026-03-27-feat-swap-frame-reference-image-prompt-guardrails-plan.md](../../plans/2026-03-27-feat-swap-frame-reference-image-prompt-guardrails-plan.md) — Plan for swap-frame reference image support
