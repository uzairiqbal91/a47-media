---
title: "Seedream 5.0 Image API — Size Keyword & Ratio Parameter Format"
date: 2026-03-26
category: integration-issues
tags: [seedream, image-generation, byteplus, modelark, api-parameters, 400-error, invalid-parameter]
symptoms:
  - "400 InvalidParameter error from Seedream 5.0 API on all image generation requests"
  - "Size parameter sent as pixel dimensions (720x1440, 1440x720, 2048x2048) instead of API keyword"
  - "Aspect ratio parameter named 'aspect_ratio' — BytePlus ModelArk expects 'ratio'"
  - "Images not generating; requests rejected before reaching generation pipeline"
root_cause: "Seedream 5.0 requires size as a resolution keyword ('2K'/'3K'), not pixel dimensions, plus a separate 'ratio' field for aspect ratio — not 'aspect_ratio'"
solution_summary: "Map all UI size values to '2K' keyword via IMAGE_SIZE_API_MAP and add IMAGE_SIZE_RATIO_MAP for the separate ratio param (16:9, 9:16, 1:1)"
affected_files:
  - "src/lib/ai/ai-image-models.ts"
  - "src/app/api/ai-images/route.ts"
related_docs:
  - "docs/solutions/integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md"
  - "docs/solutions/integration-issues/seedance-reference-image-undocumented-api-behavior.md"
  - "docs/solutions/integration-issues/byteplus-key-rotation-multi-account-scaling.md"
---

# Seedream 5.0 Image API — Size Keyword & Ratio Parameter Format

## Problem

The AI Images page was returning **400 InvalidParameter** on every generation attempt. The legacy `/api/generate-image` route with Seedream 4.5 worked fine — only the new `/api/ai-images` route with Seedream 5.0 failed.

Error visible in UI:
```
Seedream API error 400: {"error":{"code":"InvalidParameter","message":"..."}}
```

Server log (after adding debug logging):
```
[AI Images] Seedream error 400 (attempt 1): {"error":{"code":"InvalidParameter",...}}
[AI Images] Request params: size=720x1440, ratio=undefined, model=seedream-5-0-260128
```

## Root Cause

Two problems compounded:

### 1. Size param format changed in Seedream 5.0

The old Seedream 4.5 route sent:
```json
{ "size": "2K" }
```

The new route sent **pixel dimensions** directly from the UI type:
```json
{ "size": "720x1440" }  // ❌ InvalidParameter
{ "size": "1024x1024" } // ❌ InvalidParameter
{ "size": "2048x2048" } // ❌ InvalidParameter
```

Seedream 5.0 only accepts `"2K"` or `"3K"` as size values — not pixel dimensions.

### 2. Aspect ratio param name wrong

When `aspect_ratio` was added to differentiate Square/Landscape/Portrait:
```json
{ "aspect_ratio": "16:9" }  // ❌ Unknown param — silently ignored
```

BytePlus ModelArk APIs (both Seedance 1.5 video and Seedream 5.0 image) use `ratio`, not `aspect_ratio`:
```json
{ "ratio": "16:9" }  // ✅ Correct
```

## Solution

### `src/lib/ai/ai-image-models.ts`

Added two mapping constants:

```typescript
/** Maps UI size values to Seedream API size keyword (resolution scale) */
export const IMAGE_SIZE_API_MAP: Record<ImageSize, string> = {
  '1024x1024': '2K',
  '1440x720':  '2K',
  '720x1440':  '2K',
  '2K':        '2K',
}

/** Maps UI size values to Seedream API ratio param */
export const IMAGE_SIZE_RATIO_MAP: Record<ImageSize, string> = {
  '1024x1024': '1:1',
  '1440x720':  '16:9',
  '720x1440':  '9:16',
  '2K':        '1:1',
}
```

### `src/app/api/ai-images/route.ts`

Updated `generateSingleImage()`:

```typescript
// Before — sent pixel dimensions directly
body: JSON.stringify({
  model: SEEDREAM_MODEL,
  prompt: prompt.trim(),
  size,                         // ❌ e.g. "720x1440"
  aspect_ratio: someRatio,      // ❌ wrong param name
  ...
})

// After — map to API-compliant values
const apiSize = IMAGE_SIZE_API_MAP[size as keyof typeof IMAGE_SIZE_API_MAP] ?? '2K'
const ratio = IMAGE_SIZE_RATIO_MAP[size as keyof typeof IMAGE_SIZE_RATIO_MAP]

body: JSON.stringify({
  model: SEEDREAM_MODEL,
  prompt: prompt.trim(),
  size: apiSize,                          // ✅ always "2K"
  ...(ratio ? { ratio } : {}),            // ✅ "16:9", "9:16", "1:1"
  ...
})
```

## Key Insight: BytePlus ModelArk API Conventions

BytePlus ModelArk separates **resolution** from **aspect ratio** with specific param names:

| Parameter | Seedance 1.5 (video) | Seedream 5.0 (image) |
|-----------|---------------------|----------------------|
| Resolution | `duration` + `resolution` | `size: "2K"\|"3K"` |
| Aspect ratio | `ratio: "16:9"` | `ratio: "16:9"` |

Both APIs use `ratio` — not `aspect_ratio`, `aspectRatio`, or `aspect`. If adding future BytePlus model integrations, default to `ratio` for aspect ratio.

## Update (2026-07-19, #346 infographic probe — supersedes the above for `seedream-5-0-260128`)

A live probe (`scripts/probe-seedream-infographic.ts`) against `seedream-5-0-260128` found the size/ratio contract is **more permissive than documented above**, and the `ratio` field is effectively a no-op for this model:

- **Exact pixel `size` strings ARE accepted and honored EXACTLY** — `"2160x3840"`, `"2160x2160"`, `"2160x2880"`, `"2880x2160"`, `"3840x2160"` each returned an image at precisely those dimensions (verified for all five wizard ratios). The infographic renderer (`src/lib/content/infographic-image.ts`) relies on this to get exact per-ratio canvases.
- **The `ratio` field is SILENTLY IGNORED** by this model — every `size: "2K"` + `ratio: <x>` call returned the 2048×2048 default regardless of `ratio`. So `ratio` does NOT drive orientation here; the pixel `size` string does.
- `aspect_ratio` is still ignored (BytePlus drops unknown fields with HTTP 200), consistent with the original finding.
- `image: [urls]` reference conditioning IS consumed (visual A/B proven).

**Takeaway:** for `seedream-5-0-260128`, drive dimensions with an exact `"WxH"` pixel `size` string (not the `"2K"` keyword + `ratio`) when you need a specific orientation. The `"2K"` + `ratio` form still works for the AI-Images path because that path only needs the three standard ratios and tolerates the default; but do not assume `ratio` steers orientation on this model. Probe before trusting either form on a new Seedream version.

## Debugging Added

Error logging was added to surface the full API error + request params on failures:

```typescript
if (!res.ok) {
  const errText = await res.text().catch(() => 'Unknown error')
  console.error(`[AI Images] Seedream error ${res.status} (attempt ${attempt + 1}): ${errText.slice(0, 500)}`)
  console.error(`[AI Images] Request params: size=${apiSize}, ratio=${ratio}, model=${SEEDREAM_MODEL}`)
  ...
}
```

This makes future parameter errors immediately diagnosable from server logs.

## Prevention

### For BytePlus ModelArk integrations
- Never pass pixel dimensions as `size` — always use keyword strings (`"2K"`, `"3K"`)
- Always use `ratio` for aspect ratio, not `aspect_ratio`
- Test with each model separately — Seedream 4.5 and 5.0 have different accepted values
- Log full request payload on errors (the debug logging added above is the pattern)

### When adding new size/format options to any BytePlus model
1. Check the API docs for that specific model version
2. Add the mapping in `ai-image-models.ts` (or equivalent models file)
3. Never pass UI display values directly to the API body

## Testing Checklist

- [ ] Square (1:1) generates successfully at 2K
- [ ] Landscape (16:9) generates wide image, not portrait
- [ ] Portrait (9:16) generates tall image
- [ ] 2K option generates 1:1 at 2K resolution
- [ ] Server logs show `size=2K, ratio=1:1` (or appropriate ratio) on each request
- [ ] No 400 errors in server logs
